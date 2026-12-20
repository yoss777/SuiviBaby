const admin = require("firebase-admin");
const crypto = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { withAppCheck } = require("../shared/appCheck");
const { checkRateLimit } = require("../shared/rateLimit");
const { assertVerifiedEmail } = require("../shared/validation");
const { eligibleAtFor, grantDueReferral, hasAChild, referralConfig, sharesAChild } = require("./referralRewards");

// Referral codes are created by the server only (audit A2): the client can no
// longer write referralCode / referredBy / referralCount (firestore.rules), and
// referral_codes/{code} maps a code to its owner without a forgeable query.
const REFERRAL_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateServerReferralCode() {
  const bytes = crypto.randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i += 1) code += REFERRAL_CODE_ALPHABET[bytes[i] % REFERRAL_CODE_ALPHABET.length];
  return `SAM-${code.slice(0, 4)}-${code.slice(4)}`;
}

function normalizeReferralCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/**
 * ensureReferralCode — Renvoie le code parrainage de l'utilisateur, en le
 * créant côté serveur s'il n'existe pas. Un ancien code généré par l'app est
 * repris s'il n'appartient à personne d'autre.
 */
const ensureReferralCode = onCall(
  withAppCheck({ region: "europe-west1" }, "ensureReferralCode"),
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const uid = request.auth.uid;
    const db = admin.firestore();
    await checkRateLimit(db, uid, "referralCode", 10);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = await db.runTransaction(async (tx) => {
        const promosRef = db.doc(`user_promos/${uid}`);
        const promosSnap = await tx.get(promosRef);
        const stored = normalizeReferralCode(promosSnap.exists ? promosSnap.data()?.referralCode : "");
        // An old app-written code becomes a document id: reject odd values.
        const current = /^[A-Z0-9-]{4,20}$/.test(stored) ? stored : "";
        if (current) {
          const mappingRef = db.doc(`referral_codes/${current}`);
          const mapping = await tx.get(mappingRef);
          if (mapping.exists && mapping.data()?.uid === uid) return current;
          if (!mapping.exists) {
            tx.create(mappingRef, { uid, createdAt: admin.firestore.Timestamp.now(), legacy: true });
            return current;
          }
        }
        const candidate = generateServerReferralCode();
        const candidateRef = db.doc(`referral_codes/${candidate}`);
        const taken = await tx.get(candidateRef);
        if (taken.exists) return null;
        tx.create(candidateRef, { uid, createdAt: admin.firestore.Timestamp.now() });
        tx.set(promosRef, { referralCode: candidate }, { merge: true });
        return candidate;
      });
      if (code) return { referralCode: code };
    }
    throw new HttpsError("resource-exhausted", "Impossible de créer un code, réessayez.");
  }
);

/**
 * validateReferralCode — Valide un code parrainage. Le code est consommé
 * tout de suite (referrals/{filleulUid} en attente, un seul par compte) ; le
 * mois Premium du filleul, et du parrain dans la limite de son plafond, est
 * versé quand le compte filleul a 24 h (voir referralRewards.js).
 */
const validateReferralCode = onCall(
  withAppCheck({ region: "europe-west1" }, "validateReferralCode"),
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    // details.reason = "email-not-verified": the app shows its usual prompt.
    assertVerifiedEmail(request);

    const filleulUid = request.auth.uid;
    const db = admin.firestore();
    await checkRateLimit(db, filleulUid, "referral", 5);

    const config = await referralConfig(db);
    if (!config.acceptCodes) {
      throw new HttpsError("failed-precondition", "Le programme de parrainage n'accepte plus de nouveaux codes.", { reason: "program-closed" });
    }

    const referralCode = normalizeReferralCode(request.data?.referralCode);
    if (!/^[A-Z0-9-]{4,20}$/.test(referralCode)) {
      throw new HttpsError("invalid-argument", "Code parrainage invalide.");
    }

    // Parrain : table referral_codes (codes serveur), sinon ancien code stocké
    // dans user_promos (créé par l'app avant le correctif).
    let parrainUid = null;
    const mapping = await db.doc(`referral_codes/${referralCode}`).get();
    if (mapping.exists) {
      parrainUid = mapping.data()?.uid ?? null;
    } else {
      const legacy = await db
        .collection("user_promos")
        .where("referralCode", "==", referralCode)
        .limit(2)
        .get();
      // Two accounts with the same old code: one of them copied it, refuse.
      if (legacy.size === 1) parrainUid = legacy.docs[0].id;
    }
    if (!parrainUid) {
      throw new HttpsError("not-found", "Code parrainage introuvable.");
    }
    if (parrainUid === filleulUid) {
      throw new HttpsError("failed-precondition", "Vous ne pouvez pas utiliser votre propre code.", { reason: "own-code" });
    }
    // Même foyer déjà visible à la saisie : refusé sans consommer le code.
    // Revérifié au versement (les accès changent après la saisie).
    if (await sharesAChild(db, filleulUid, parrainUid)) {
      throw new HttpsError(
        "failed-precondition",
        "Ce code vient d'un compte qui suit déjà le même enfant que vous.",
        { reason: "same-household" },
      );
    }

    // Parrainages enregistrés avant le correctif (identifiant aléatoire) ;
    // le dossier referrals/{filleulUid} est jugé dans la transaction.
    const legacyUse = await db
      .collection("referrals")
      .where("filleulUid", "==", filleulUid)
      .limit(2)
      .get();
    if (legacyUse.docs.some((d) => d.id !== filleulUid)) {
      throw new HttpsError("already-exists", "Vous avez deja utilise un code parrainage.");
    }

    // Le compte filleul doit avoir 24 h (Firebase Auth, invérifiable depuis
    // l'app) : le code est consommé maintenant, le mois versé à l'échéance.
    const nowMs = Date.now();
    let creationTime = null;
    try {
      creationTime = (await admin.auth().getUser(filleulUid))?.metadata?.creationTime ?? null;
    } catch (error) {
      console.error(`validateReferralCode: creation time unavailable for ${filleulUid}, waiting 24 h from now`, error);
    }
    const eligibleMs = eligibleAtFor(creationTime, nowMs);

    await db.runTransaction(async (tx) => {
      const referralRef = db.doc(`referrals/${filleulUid}`);
      const filleulPromosRef = db.doc(`user_promos/${filleulUid}`);
      const used = await tx.get(referralRef);
      const filleulPromos = await tx.get(filleulPromosRef);
      // Seul un refus « même foyer » libère le code (refuseReferral) ; fraude
      // (y compris un dossier sous vérification, champ hold), expiration,
      // versement ou refus définitif le gardent consommé.
      const retry = used.exists && used.data()?.status === "refused_retryable" && !used.data()?.hold;
      if ((used.exists && !retry) || filleulPromos.data()?.referredBy) {
        throw new HttpsError("already-exists", "Vous avez deja utilise un code parrainage.");
      }
      // referralCount du parrain n'est plus compté ici : il suit les mois
      // réellement versés (referralRewards.js).
      const now = admin.firestore.Timestamp.fromMillis(nowMs);

      const fresh = {
        parrainUid,
        filleulUid,
        referralCode,
        createdAt: now,
        status: "pending",
        eligibleAt: admin.firestore.Timestamp.fromMillis(eligibleMs),
      };
      if (retry) {
        // Trace d'audit : l'ancien dossier est archivé tel quel, dans la même
        // transaction (aucune course avec la tâche horaire).
        tx.set(db.collection("referral_history").doc(), { ...used.data(), archivedAt: now });
        tx.set(referralRef, { ...fresh, retryableRefusals: (Number(used.data()?.retryableRefusals) || 0) + 1 });
      } else {
        tx.create(referralRef, fresh);
      }
      tx.set(filleulPromosRef, {
        referredBy: parrainUid,
        referredAt: now,
        // Le refus précédent (affiché par l'app) ne concerne plus ce code.
        referralRefusal: admin.firestore.FieldValue.delete(),
      }, { merge: true });
    });

    // Compte déjà âgé de 24 h : versement immédiat (dans la limite du jour).
    // En cas d'échec, le parrainage reste en attente pour la tâche horaire.
    let result = { status: "pending", reason: "waiting", plannedAtMs: eligibleMs };
    if (eligibleMs <= nowMs) {
      try {
        result = await grantDueReferral(db, filleulUid, nowMs, config);
      } catch (error) {
        console.error(`validateReferralCode: immediate grant failed for ${filleulUid}, left pending for the hourly job`, error);
        result = { status: "pending", reason: "waiting", plannedAtMs: nowMs + 60 * 60 * 1000 };
      }
    }
    console.log(`validateReferralCode: filleul=${filleulUid}, status=${result.status}, reason=${result.reason ?? "-"}`);

    // L'uid du parrain reste côté serveur.
    if (result.status === "rewarded") {
      return result.filleulRewarded
        ? { success: true, status: "rewarded", filleulRewarded: true, expiresAt: result.expiresAt, message: "1 mois Premium offert !" }
        : { success: true, status: "rewarded", filleulRewarded: false, expiresAt: null, message: "Code enregistré : votre abonnement actuel est conservé." };
    }
    // Refus (même foyer apparu entre-temps) : aucun mois ; le code est libéré
    // (retryable) sauf après plusieurs refus de ce type.
    if (result.status === "refused" || result.status === "refused_retryable") {
      const retryable = result.status === "refused_retryable";
      return {
        success: true,
        status: "refused",
        reason: result.reason,
        retryable,
        filleulRewarded: false,
        expiresAt: null,
        plannedAt: null,
        message: retryable
          ? "Pas de mois avec ce code : vous suivez le même enfant que la personne qui vous l'a envoyé. Vous pouvez saisir le code d'une autre famille."
          : "Pas de mois avec ce code : vous suivez le même enfant que la personne qui vous l'a envoyé.",
      };
    }
    // Pas encore d'enfant à la saisie : l'app le rappelle dès maintenant.
    let noChild = result.reason === "no-child";
    if (!noChild && result.status === "pending") {
      try {
        noChild = !(await hasAChild(db, filleulUid));
      } catch (error) {
        // Inconnu : message neutre (« prévu prochainement »), le versement revérifie.
        console.warn(`validateReferralCode: child check failed for ${filleulUid}`, error);
      }
    }
    return {
      success: true,
      status: "pending",
      // Seulement no-child ou waiting : les plafonds et l'interrupteur
      // restent internes (rien sur l'activité du parrain).
      reason: noChild ? "no-child" : "waiting",
      filleulRewarded: false,
      expiresAt: null,
      plannedAt: Number.isFinite(result.plannedAtMs) ? new Date(result.plannedAtMs).toISOString() : null,
      message: noChild
        ? "Code accepté : votre mois Premium sera versé une fois un enfant ajouté à votre compte, dans les 90 jours."
        : "Code accepté : votre mois Premium est prévu prochainement.",
    };
  }
);

module.exports = {
  ensureReferralCode,
  validateReferralCode,
};
