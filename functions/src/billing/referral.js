const admin = require("firebase-admin");
const crypto = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { withAppCheck } = require("../shared/appCheck");
const { checkRateLimit } = require("../shared/rateLimit");
const { assertVerifiedEmail } = require("../shared/validation");
const { eligibleAtFor, grantDueReferral } = require("./referralRewards");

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

    // Parrainages enregistrés avant le correctif (identifiant aléatoire).
    const legacyUse = await db
      .collection("referrals")
      .where("filleulUid", "==", filleulUid)
      .limit(1)
      .get();
    if (!legacyUse.empty) {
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
      const parrainPromosRef = db.doc(`user_promos/${parrainUid}`);
      const used = await tx.get(referralRef);
      const filleulPromos = await tx.get(filleulPromosRef);
      const parrainPromos = await tx.get(parrainPromosRef);
      if (used.exists || filleulPromos.data()?.referredBy) {
        throw new HttpsError("already-exists", "Vous avez deja utilise un code parrainage.");
      }
      const referralCount = Number(parrainPromos.data()?.referralCount) || 0;
      const now = admin.firestore.Timestamp.fromMillis(nowMs);

      tx.create(referralRef, {
        parrainUid,
        filleulUid,
        referralCode,
        createdAt: now,
        status: "pending",
        eligibleAt: admin.firestore.Timestamp.fromMillis(eligibleMs),
      });
      tx.set(parrainPromosRef, { referralCount: referralCount + 1 }, { merge: true });
      tx.set(filleulPromosRef, { referredBy: parrainUid, referredAt: now }, { merge: true });
    });

    // Compte déjà âgé de 24 h : versement immédiat (dans la limite du jour).
    // En cas d'échec, le parrainage reste en attente pour la tâche horaire.
    let result = { status: "pending", reason: "waiting", plannedAtMs: eligibleMs };
    if (eligibleMs <= nowMs) {
      try {
        result = await grantDueReferral(db, filleulUid, nowMs);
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
    return {
      success: true,
      status: "pending",
      filleulRewarded: false,
      expiresAt: null,
      plannedAt: Number.isFinite(result.plannedAtMs) ? new Date(result.plannedAtMs).toISOString() : null,
      message: "Code accepté : votre mois Premium est prévu prochainement.",
    };
  }
);

module.exports = {
  ensureReferralCode,
  validateReferralCode,
};
