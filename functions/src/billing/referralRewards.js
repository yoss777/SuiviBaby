// Versement différé des récompenses de parrainage.
//
// validateReferralCode consomme le code tout de suite (referrals/{filleulUid}
// en « pending », eligibleAt = création du compte Firebase Auth + 24 h). Le
// mois est versé ici, quand le compte a 24 h :
// - grantReferral : passage atomique pending → rewarded, dans une transaction
//   qui relit tout (sûr face aux exécutions concurrentes et aux rejeux) ;
// - processReferralRewards : tâche horaire qui verse les parrainages échus ;
// - plafond global : REFERRAL_DAILY_CAP parrainages récompensés par jour UTC,
//   au-delà le document reste en attente et passe le jour suivant ;
// - alerte e-mail à 80 % du plafond, une fois par jour (marqueur alertSentAt) ;
// - règles du board du 20/12 (docs/strategie/board-parrainage/board.md),
//   vérifiées au versement car les accès changent après la saisie :
//   * deux comptes ayant accès au même enfant : aucun mois (refusé) ;
//   * le filleul doit avoir accès au suivi d'au moins un enfant ; sinon le
//     mois attend, puis expire après REFERRAL_CHILD_MAX_WAIT_MS ;
//   * au plus REFERRAL_PARRAIN_DAILY_CAP parrainages versés par code et par
//     jour UTC, les suivants passent le jour suivant ;
// - interrupteur app_config/referral : acceptCodes (saisie), payouts (versement).
const admin = require("firebase-admin");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { hasUnlimitedFeature, subscriptionStateFrom } = require("./subscription");
const { newResend } = require("../shared/runtime");
const { DELETED_USER_ID } = require("../../lib/userPurge");

// Récompenses versées à un même parrain (le filleul reçoit toujours la sienne).
const REFERRAL_REWARD_CAP = 10;
// Parrainages récompensés par jour UTC (≤ 60 mois offerts : filleul + parrain).
const REFERRAL_DAILY_CAP = 30;
// Alerte à 80 % du plafond du jour.
const REFERRAL_DAILY_ALERT_AT = 24;
// Parrainages versés par parrain et par jour UTC : un seul compte ne vide pas
// le plafond global.
const REFERRAL_PARRAIN_DAILY_CAP = 3;
// Attente d'un premier enfant après l'échéance ; au-delà, le parrainage expire.
const REFERRAL_CHILD_MAX_WAIT_MS = 90 * 24 * 60 * 60 * 1000;
// Durée de vie des compteurs par parrain (referral_daily/{jour}/parrains,
// uid pseudonyme) : effacés par TTL, inutiles une fois le jour passé.
const PARRAIN_COUNTER_TTL_MS = 2 * 24 * 60 * 60 * 1000;
// Nouvel essai quand le filleul n'a pas encore d'enfant.
const CHILD_RETRY_MS = 24 * 60 * 60 * 1000;
// Âge minimal du compte filleul avant le versement.
const REFERRAL_WAIT_MS = 24 * 60 * 60 * 1000;
// Parrainages traités par exécution de la tâche horaire.
const JOB_BATCH_LIMIT = 100;
// Période de la tâche (schedule "every 60 minutes").
const JOB_PERIOD_MS = 60 * 60 * 1000;

const ALERT_FROM = "Suivi Baby <noreply@suivibaby.com>";
const ALERT_TO = "contact@suivibaby.com";

/** Jour UTC « AAAA-MM-JJ » : clé du compteur du plafond global. */
function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Début du jour UTC suivant (reprise après un plafond atteint). */
function nextUtcDayStart(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * Un mois après `ms` (UTC), calculé au moment du versement : même jour du
 * mois suivant, ramené à son dernier jour s'il n'existe pas (31 janvier →
 * 28 ou 29 février, pas 3 mars). L'heure est conservée.
 */
function oneMonthAfter(ms) {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(
    year, month, Math.min(d.getUTCDate(), lastDay),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds(),
  );
}

/**
 * Date à partir de laquelle le mois peut être versé : création du compte
 * Firebase Auth + 24 h. Date illisible : 24 h à partir de maintenant.
 */
function eligibleAtFor(creationTime, nowMs) {
  const created = Date.parse(creationTime);
  return Number.isFinite(created) ? created + REFERRAL_WAIT_MS : nowMs + REFERRAL_WAIT_MS;
}

/**
 * Le document décrit-il encore un mois de parrainage, et rien d'autre ? Le
 * webhook RevenueCat écrit en merge sans toucher à `source` : après un achat,
 * `source` peut rester "referral_reward". Le mois offert garde donc sa propre
 * fin (referralRewardEnd) ; un achat change expiresAt (ou tier) et le
 * document n'est plus traité comme un simple mois offert.
 */
function isPureReferralMonth(data, state) {
  return data.source === "referral_reward"
    && state.status === "active"
    && state.tier === "premium"
    && !state.grandfathered
    && typeof data.referralRewardEnd === "string"
    && data.referralRewardEnd === data.expiresAt;
}

/**
 * Nouvelle fin du droit pour un compte, ou null s'il ne reçoit rien :
 * - accès illimité payant (abonnement, essai, à vie, grandfathered) : jamais
 *   écrasé ;
 * - mois de parrainage encore en cours : prolongé d'un mois ;
 * - sinon : un mois à partir de maintenant.
 */
function rewardEndFor(subSnap, nowMs) {
  const data = subSnap.exists ? subSnap.data() || {} : {};
  const state = subscriptionStateFrom(subSnap);
  if (isPureReferralMonth(data, state)) {
    const currentEnd = Date.parse(state.expiresAt);
    return oneMonthAfter(Number.isFinite(currentEnd) && currentEnd > nowMs ? currentEnd : nowMs);
  }
  if (hasUnlimitedFeature(state, "voice")) return null;
  return oneMonthAfter(nowMs);
}

/**
 * Interrupteur app_config/referral, lisible par l'app (masquer la carte ou la
 * saisie sans nouvelle version). FERMÉ par défaut (décision du 20/12,
 * comme l'app) : seul true ouvre ; document ou champ absent = fermé.
 * - acceptCodes: true → nouveaux codes acceptés ;
 * - payouts: true → versements ; sinon les parrainages attendent.
 * Une valeur qui n'est pas un booléen (faute de frappe en console : "true",
 * 1) ferme aussi, et le signale.
 */
async function referralConfig(db) {
  const data = (await db.doc("app_config/referral").get()).data() || {};
  const flag = (name) => {
    const value = data[name];
    if (value === true) return true;
    if (value === false || value === undefined) return false;
    console.error(`referralRewards: app_config/referral.${name} is not a boolean (${JSON.stringify(value)}), treated as false`);
    return false;
  };
  return { acceptCodes: flag("acceptCodes"), payouts: flag("payouts") };
}

// Au-delà, le contrôle du foyer n'est pas fait à moitié : le dossier est
// mis de côté (erreur, nouvel essai dans 6 h, visible dans les journaux).
const MAX_CHILDREN_CHECKED = 100;

/**
 * Enfants suivis par un compte, d'après les documents d'accès eux-mêmes
 * (children/{id}/access/{uid}, écrits par le serveur ou au bootstrap du
 * créateur, jamais supprimables par l'intéressé) et non d'après l'index
 * user_child_access, que l'utilisateur peut effacer.
 * → [{ childId, role }] ; lève au-delà de MAX_CHILDREN_CHECKED.
 */
async function followedChildren(db, uid) {
  const snap = await db.collectionGroup("access").where("userId", "==", uid).limit(MAX_CHILDREN_CHECKED + 1).get();
  const children = snap.docs
    .map((d) => ({ parts: d.ref.path.split("/"), role: d.data()?.role ?? null }))
    .filter(({ parts }) => parts.length === 4 && parts[0] === "children" && parts[3] === uid)
    .map(({ parts, role }) => ({ childId: parts[1], role }));
  if (children.length > MAX_CHILDREN_CHECKED) {
    throw new Error(`referralRewards: ${uid} follows more than ${MAX_CHILDREN_CHECKED} children, household check skipped`);
  }
  return children;
}

/**
 * Le parrain a-t-il accès à l'un des enfants suivis par le filleul, quel que
 * soit le rôle ? Un enfant supprimé compte encore : il désigne le même foyer.
 * Une lecture groupée, bornée par MAX_CHILDREN_CHECKED.
 */
async function sharesAChild(db, filleulUid, parrainUid, filleulChildren = null) {
  if (!filleulUid || !parrainUid || parrainUid === DELETED_USER_ID || filleulUid === parrainUid) return false;
  const childIds = (filleulChildren || (await followedChildren(db, filleulUid))).map((c) => c.childId);
  if (childIds.length === 0) return false;
  const snaps = await db.getAll(...childIds.map((id) => db.doc(`children/${id}/access/${parrainUid}`)));
  return snaps.some((snap) => snap.exists);
}

// Rôles qui valent « enfant de son foyer » : créateur (owner) ou parent
// (admin, co-parent invité). Un proche ou une nounou (contributor) ne suffit
// pas : sinon un seul enfant inviterait des comptes jetables.
const PARENT_ROLES = new Set(["owner", "admin"]);

/**
 * Le filleul est-il parent d'un enfant non supprimé (créateur, ou co-parent
 * invité) ? Filtre les comptes jetables sans refuser la saisie.
 */
async function hasAChild(db, uid, followed = null) {
  const childIds = (followed || (await followedChildren(db, uid)))
    .filter((c) => PARENT_ROLES.has(c.role))
    .map((c) => c.childId);
  if (childIds.length === 0) return false;
  const snaps = await db.getAll(...childIds.map((id) => db.doc(`children/${id}`)));
  return snaps.some((snap) => snap.exists && !snap.data()?.deletedAt);
}

function rewardDoc(nowMs, endMs) {
  const end = new Date(endMs).toISOString();
  return {
    tier: "premium",
    status: "active",
    startDate: new Date(nowMs).toISOString(),
    expiresAt: end,
    // Fin propre au mois offert : voir isPureReferralMonth.
    referralRewardEnd: end,
    source: "referral_reward",
  };
}

/**
 * Verse la récompense d'un parrainage en attente, si elle est due.
 * Résultats :
 * - { status: "rewarded", filleulRewarded, parrainRewarded, expiresAt } ;
 * - { status: "pending", plannedAtMs, reason: "waiting" | "daily-cap" } ;
 * - { status: "missing" } ou { status: <statut déjà atteint> } : rien à faire.
 */
/**
 * Le dossier lu dans la transaction est-il celui que grantDueReferral a
 * vérifié ? Un refus « même foyer » suivi d'une nouvelle saisie remplace le
 * dossier (autre parrain) entre la lecture et la transaction : on ne paie ni
 * ne refuse alors sur la foi de la vérification faite avec l'ancien parrain.
 * expectedParrainUid undefined : pas de contrôle (appel direct, tests).
 */
function replacedSince(data, expectedParrainUid) {
  return expectedParrainUid !== undefined && (data?.parrainUid ?? null) !== expectedParrainUid;
}

/**
 * Contrôles revus DANS la transaction de versement ou de refus, car ils ont pu
 * changer depuis les lectures de grantDueReferral : dossier remplacé (autre
 * parrain) ou vérification de fraude posée entre-temps (champ hold).
 * Renvoie le résultat « en attente » à rendre, ou null si on peut continuer.
 */
function changedSinceCheck(data, expectedParrainUid) {
  if (data?.hold) return { status: "pending", reason: "fraud-review", plannedAtMs: null };
  if (replacedSince(data, expectedParrainUid)) return { status: "pending", reason: "replaced", plannedAtMs: null };
  return null;
}

async function grantReferral(db, filleulUid, nowMs, { payParrain = true, expectedParrainUid } = {}) {
  const Timestamp = admin.firestore.Timestamp;
  return db.runTransaction(async (tx) => {
    const referralRef = db.doc(`referrals/${filleulUid}`);
    const referral = await tx.get(referralRef);
    if (!referral.exists) return { status: "missing" };
    const data = referral.data() || {};
    // Parrainages d'avant le versement différé : récompensés à la saisie.
    if (data.status !== "pending") return { status: data.status || "rewarded" };
    const changed = changedSinceCheck(data, expectedParrainUid);
    if (changed) return changed;

    const eligibleMs = data.eligibleAt?.toMillis?.();
    if (!Number.isFinite(eligibleMs)) return { status: "pending", reason: "waiting", plannedAtMs: null };
    if (eligibleMs > nowMs) return { status: "pending", reason: "waiting", plannedAtMs: eligibleMs };

    const day = utcDay(nowMs);
    const dailyRef = db.doc(`referral_daily/${day}`);
    const daily = await tx.get(dailyRef);
    const grantedToday = Number(daily.data()?.granted) || 0;
    if (grantedToday >= REFERRAL_DAILY_CAP) {
      return { status: "pending", reason: "daily-cap", plannedAtMs: nextUtcDayStart(nowMs) };
    }

    // Limite par parrain : comptée sur le propriétaire du code, payé ou non.
    const codeOwner = typeof data.parrainUid === "string" && data.parrainUid !== DELETED_USER_ID
      ? data.parrainUid
      : null;
    let parrainDailyRef = null;
    let parrainToday = 0;
    if (codeOwner) {
      parrainDailyRef = db.doc(`referral_daily/${day}/parrains/${codeOwner}`);
      parrainToday = Number((await tx.get(parrainDailyRef)).data()?.granted) || 0;
      if (parrainToday >= REFERRAL_PARRAIN_DAILY_CAP) {
        const nextDay = nextUtcDayStart(nowMs);
        // Hors de la file jusqu'au jour suivant : ne bloque pas les autres.
        tx.update(referralRef, { eligibleAt: Timestamp.fromMillis(nextDay), lastSkipReason: "parrain-daily-cap" });
        return { status: "pending", reason: "parrain-daily-cap", plannedAtMs: nextDay };
      }
    }

    const parrainUid = payParrain ? codeOwner : null;
    const filleulSubRef = db.doc(`subscriptions/${filleulUid}`);
    const filleulSub = await tx.get(filleulSubRef);
    let parrainSubRef = null;
    let parrainSub = null;
    let parrainPromosRef = null;
    let parrainPromos = null;
    if (parrainUid) {
      parrainSubRef = db.doc(`subscriptions/${parrainUid}`);
      parrainPromosRef = db.doc(`user_promos/${parrainUid}`);
      parrainSub = await tx.get(parrainSubRef);
      parrainPromos = await tx.get(parrainPromosRef);
    }

    const filleulEnd = rewardEndFor(filleulSub, nowMs);
    const parrainGranted = Number(parrainPromos?.data()?.referralRewardsGranted) || 0;
    // Le plafond du parrain ne retient jamais le mois promis au filleul.
    const parrainEnd = parrainUid && parrainGranted < REFERRAL_REWARD_CAP
      ? rewardEndFor(parrainSub, nowMs)
      : null;
    const filleulRewarded = filleulEnd !== null;
    const parrainRewarded = parrainEnd !== null;

    if (filleulRewarded) {
      // firstReferralRewardAt : entrée de cohorte immuable pour la revue de
      // mai (conversion après le mois offert), jamais réécrite ensuite.
      const firstAt = filleulSub.exists ? filleulSub.data()?.firstReferralRewardAt : undefined;
      tx.set(filleulSubRef, {
        ...rewardDoc(nowMs, filleulEnd),
        ...(firstAt ? {} : { firstReferralRewardAt: new Date(nowMs).toISOString() }),
      }, { merge: true });
    }
    if (parrainRewarded) {
      tx.set(parrainSubRef, rewardDoc(nowMs, parrainEnd), { merge: true });
      // referralCount = mois réellement versés au parrain (lu par la carte,
      // y compris dans les anciennes versions) ; plus compté à la saisie.
      tx.set(parrainPromosRef, { referralRewardsGranted: parrainGranted + 1, referralCount: parrainGranted + 1 }, { merge: true });
    }
    // Le plafond compte les parrainages qui ont réellement versé un mois.
    const counted = filleulRewarded || parrainRewarded;
    if (counted) {
      tx.set(dailyRef, { granted: grantedToday + 1, updatedAt: Timestamp.fromMillis(nowMs) }, { merge: true });
    }
    if (parrainDailyRef) {
      // expireAt : TTL (firestore.indexes.json, groupe « parrains »).
      tx.set(parrainDailyRef, {
        granted: parrainToday + 1,
        updatedAt: Timestamp.fromMillis(nowMs),
        expireAt: Timestamp.fromMillis(nowMs + PARRAIN_COUNTER_TTL_MS),
      }, { merge: true });
    }
    const expiresAt = filleulRewarded ? new Date(filleulEnd).toISOString() : null;
    tx.update(referralRef, {
      status: "rewarded",
      rewardedAt: Timestamp.fromMillis(nowMs),
      filleulRewarded,
      parrainRewarded,
      expiresAt,
      // Hors de la requête de la tâche (where eligibleAt <= now).
      eligibleAt: admin.firestore.FieldValue.delete(),
    });
    return { status: "rewarded", paidNow: true, filleulRewarded, parrainRewarded, expiresAt, day, grantedToday: counted ? grantedToday + 1 : grantedToday };
  });
}

/** Filleul supprimé avant le versement : le parrainage en attente disparaît. */
async function cancelPendingReferral(db, filleulUid) {
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`referrals/${filleulUid}`);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return false;
    tx.delete(ref);
    return true;
  });
}

// Refus « même foyer » au versement qui libèrent le code (décision du
// 20/12) : au-delà, le refus est définitif (le compte a déjà essayé 3 codes).
const MAX_RETRYABLE_REFUSALS = 3;

/**
 * Parrainage refusé avant versement parce que les deux comptes suivent le
 * même enfant : aucun mois. Ce n'est ni une fraude ni une faute (le filleul a
 * pu simplement inviter son parrain) : le dossier passe en
 * « refused_retryable », gardé pour l'audit, et le code est libéré (referredBy
 * effacé) pour qu'un autre code puisse être saisi (validateReferralCode
 * archive alors ce dossier dans referral_history). Après
 * MAX_RETRYABLE_REFUSALS refus de ce type, le refus est définitif (« refused »).
 * Sort de la file dans les deux cas.
 */
async function refuseReferral(db, filleulUid, nowMs, reason, { expectedParrainUid } = {}) {
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`referrals/${filleulUid}`);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return { status: snap.data()?.status || "missing" };
    const changed = changedSinceCheck(snap.data(), expectedParrainUid);
    if (changed) return changed;
    const previousRefusals = Number(snap.data()?.retryableRefusals) || 0;
    const retryable = reason === "same-household" && previousRefusals + 1 < MAX_RETRYABLE_REFUSALS;
    tx.update(ref, {
      status: retryable ? "refused_retryable" : "refused",
      refusedReason: reason,
      refusedAt: admin.firestore.Timestamp.fromMillis(nowMs),
      eligibleAt: admin.firestore.FieldValue.delete(),
    });
    // referralRefusal : lu par l'app (le client ne peut pas lire referrals/)
    // pour expliquer un refus survenu après la saisie ; effacé à la saisie
    // suivante (validateReferralCode). Écrit par le serveur seulement (règles).
    const remaining = Math.max(0, MAX_RETRYABLE_REFUSALS - (previousRefusals + 1));
    tx.set(db.doc(`user_promos/${filleulUid}`), {
      referralRefusal: {
        reason,
        canRetry: retryable,
        remainingCodes: retryable ? remaining : 0,
        refusedAt: admin.firestore.Timestamp.fromMillis(nowMs),
      },
      ...(retryable ? {
        referredBy: admin.firestore.FieldValue.delete(),
        referredAt: admin.firestore.FieldValue.delete(),
      } : {}),
    }, { merge: true });
    return { status: retryable ? "refused_retryable" : "refused", reason };
  });
}

/**
 * Filleul sans enfant à l'échéance : nouvel essai dans 24 h. Le parrainage
 * expire sans mois REFERRAL_CHILD_MAX_WAIT_MS après la saisie du code
 * (createdAt, comme dans les CGU 9.8) ; à défaut (anciens dossiers), après
 * la première absence d'enfant constatée.
 */
async function holdForChild(db, filleulUid, nowMs) {
  const Timestamp = admin.firestore.Timestamp;
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`referrals/${filleulUid}`);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return { status: snap.data()?.status || "missing" };
    const enteredMs = snap.data()?.createdAt?.toMillis?.();
    const sinceMs = snap.data()?.waitingChildSince?.toMillis?.();
    const since = Number.isFinite(enteredMs) ? enteredMs : Number.isFinite(sinceMs) ? sinceMs : nowMs;
    if (nowMs - since >= REFERRAL_CHILD_MAX_WAIT_MS) {
      tx.update(ref, {
        status: "expired",
        expiredReason: "no-child",
        expiredAt: Timestamp.fromMillis(nowMs),
        eligibleAt: admin.firestore.FieldValue.delete(),
      });
      return { status: "expired", reason: "no-child" };
    }
    tx.update(ref, {
      eligibleAt: Timestamp.fromMillis(nowMs + CHILD_RETRY_MS),
      waitingChildSince: Timestamp.fromMillis(since),
      lastSkipReason: "no-child",
    });
    return { status: "pending", reason: "no-child", plannedAtMs: null };
  });
}

/**
 * État d'un compte pour le versement ; une autre erreur remonte.
 * - "missing" : supprimé de Firebase Auth ;
 * - "deleting" : suppression demandée (users/{uid}.pendingDeletion, période
 *   de grâce annulable) ou compte verrouillé par la purge (Auth disabled) ;
 * - "active" sinon.
 */
async function accountState(db, uid) {
  if (!uid || uid === DELETED_USER_ID) return "missing";
  let user;
  try {
    user = await admin.auth().getUser(uid);
  } catch (e) {
    if (e?.code === "auth/user-not-found") return "missing";
    throw e;
  }
  if (user?.disabled) return "deleting";
  const profile = await db.doc(`users/${uid}`).get();
  return profile.exists && profile.data()?.pendingDeletion ? "deleting" : "active";
}

// Niveaux d'alerte du plafond du jour : 80 % puis plafond atteint.
const ALERT_LEVELS = [
  { at: REFERRAL_DAILY_ALERT_AT, key: "alert80" },
  { at: REFERRAL_DAILY_CAP, key: "alertCap" },
];
// Une réservation d'envoi plus vieille que ça est considérée comme perdue.
const ALERT_CLAIM_TTL_MS = 30 * 60 * 1000;

/** Resend signale un refus (domaine, quota…) dans le résultat, sans lever. */
async function sendAlertEmail(subject, html) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY missing");
  const result = await newResend(apiKey).emails.send({ from: ALERT_FROM, to: ALERT_TO, subject, html });
  if (result?.error) {
    throw new Error(`Resend: ${result.error.name ?? "error"} ${result.error.message ?? ""}`.trim());
  }
}

/**
 * Alertes du plafond du jour (80 %, puis plafond atteint), une fois chacune
 * par jour. L'envoi est réservé dans une transaction ({key}ClaimedAt) pour
 * qu'une exécution concurrente n'envoie pas en double ; {key}SentAt n'est
 * posé qu'après un envoi réussi. Un échec libère la réservation : l'heure
 * suivante réessaie. Renvoie les niveaux envoyés.
 */
async function alertIfNearDailyCap(db, day, nowMs = Date.now(), backlog = null) {
  const Timestamp = admin.firestore.Timestamp;
  const ref = db.doc(`referral_daily/${day}`);
  const sent = [];
  for (const level of ALERT_LEVELS) {
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? snap.data() || {} : {};
      const count = Number(data.granted) || 0;
      if (count < level.at || data[`${level.key}SentAt`]) return null;
      const claimedMs = data[`${level.key}ClaimedAt`]?.toMillis?.();
      if (Number.isFinite(claimedMs) && nowMs - claimedMs < ALERT_CLAIM_TTL_MS) return null;
      tx.set(ref, { [`${level.key}ClaimedAt`]: Timestamp.fromMillis(nowMs) }, { merge: true });
      return count;
    });
    if (claimed === null) continue;

    const reached = level.key === "alertCap";
    const subject = reached
      ? `[Parrainage] Plafond atteint : ${claimed}/${REFERRAL_DAILY_CAP} récompenses le ${day}`
      : `[Parrainage] ${claimed}/${REFERRAL_DAILY_CAP} récompenses versées le ${day}`;
    const html = `
      <p>${reached ? "Le plafond quotidien des parrainages récompensés est atteint" : "Le plafond quotidien des parrainages récompensés approche"} :
      <strong>${claimed} sur ${REFERRAL_DAILY_CAP}</strong> le ${day} (jour UTC).</p>
      <p>Au-delà de ${REFERRAL_DAILY_CAP}, les parrainages restent en attente et sont versés le jour suivant.</p>
      ${Number.isFinite(backlog) ? `<p>Parrainages échus encore en attente : <strong>${backlog}</strong>.</p>` : ""}
      <p>À vérifier dans la console Firebase : collection <code>referrals</code> et <code>referral_daily/${day}</code>.
      Un pic venant d'un même parrain ou de comptes créés ensemble signale un abus.</p>
    `;
    try {
      await sendAlertEmail(subject, html);
      await ref.set({ [`${level.key}SentAt`]: Timestamp.fromMillis(nowMs) }, { merge: true });
      sent.push(level.key);
    } catch (error) {
      console.error(`referralRewards: ALERT ${level.key} ${claimed}/${REFERRAL_DAILY_CAP} on ${day} NOT SENT, retry next run`, error);
      await ref.set({ [`${level.key}ClaimedAt`]: admin.firestore.FieldValue.delete() }, { merge: true });
    }
  }
  return sent;
}

/**
 * Parrainage échu qu'on ne peut pas verser maintenant (compte verrouillé,
 * erreur) : repoussé de RETRY_DELAY_MS pour ne pas bloquer la tête de file.
 */
const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
async function deferReferral(db, filleulUid, nowMs, reason) {
  const ref = db.doc(`referrals/${filleulUid}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return;
    tx.update(ref, {
      eligibleAt: admin.firestore.Timestamp.fromMillis(nowMs + RETRY_DELAY_MS),
      attempts: (Number(snap.data()?.attempts) || 0) + 1,
      lastSkipReason: reason,
    });
  });
}

/**
 * Vérifie les comptes puis verse :
 * - versements suspendus (app_config/referral.payouts) → rien ;
 * - filleul supprimé → parrainage annulé ;
 * - filleul en cours de suppression (demande en période de grâce, ou purge)
 *   → repoussé de 6 h : s'il annule sa suppression, il reçoit son mois ;
 * - filleul et parrain ayant accès au même enfant → refusé, aucun mois ;
 * - filleul sans enfant → attend (holdForChild) ;
 * - parrain supprimé ou en cours de suppression → seul le filleul est payé.
 */
async function grantDueReferral(db, filleulUid, nowMs, config = null) {
  const { payouts } = config || (await referralConfig(db));
  if (!payouts) return { status: "pending", reason: "paused", plannedAtMs: null };
  const filleul = await accountState(db, filleulUid);
  if (filleul === "missing") {
    const cancelled = await cancelPendingReferral(db, filleulUid);
    if (cancelled) console.log(`referralRewards: ${filleulUid} cancelled (account deleted)`);
    return { status: cancelled ? "cancelled" : "missing" };
  }
  if (filleul === "deleting") {
    await deferReferral(db, filleulUid, nowMs, "filleul-deleting");
    return { status: "pending", reason: "filleul-deleting" };
  }
  const referral = await db.doc(`referrals/${filleulUid}`).get();
  if (!referral.exists || referral.data()?.status !== "pending") {
    return { status: referral.exists ? referral.data()?.status || "rewarded" : "missing" };
  }
  const parrainUid = referral.data()?.parrainUid ?? null;
  // Vérification de fraude en cours (champ posé à la main en console, CGU
  // 9.8 : 15 jours d'observations) : rien n'est versé tant qu'il est là.
  if (referral.data()?.hold === "fraud-review") {
    await deferReferral(db, filleulUid, nowMs, "fraud-review");
    return { status: "pending", reason: "fraud-review", plannedAtMs: null };
  }
  const eligibleMs = referral.data()?.eligibleAt?.toMillis?.();
  if (Number.isFinite(eligibleMs) && eligibleMs > nowMs) {
    return { status: "pending", reason: "waiting", plannedAtMs: eligibleMs };
  }
  const followed = await followedChildren(db, filleulUid);
  if (await sharesAChild(db, filleulUid, parrainUid, followed)) {
    const refused = await refuseReferral(db, filleulUid, nowMs, "same-household", { expectedParrainUid: parrainUid });
    if (refused.status === "refused" || refused.status === "refused_retryable") {
      console.warn(`referralRewards: REFUSED same household, filleul=${filleulUid} parrain=${parrainUid}`);
    }
    return refused;
  }
  if (!(await hasAChild(db, filleulUid, followed))) {
    const held = await holdForChild(db, filleulUid, nowMs);
    if (held.status === "expired") {
      console.warn(`referralRewards: EXPIRED without a child after ${REFERRAL_CHILD_MAX_WAIT_MS / 86400000} days, filleul=${filleulUid} parrain=${parrainUid}`);
    }
    return held;
  }
  const parrain = await accountState(db, parrainUid);
  return grantReferral(db, filleulUid, nowMs, { payParrain: parrain === "active", expectedParrainUid: parrainUid });
}

/** Une exécution de la tâche : verse les parrainages échus, dans l'ordre. */
async function runReferralRewards(db, nowMs) {
  const Timestamp = admin.firestore.Timestamp;
  const dueQuery = db.collection("referrals").where("eligibleAt", "<=", Timestamp.fromMillis(nowMs));
  const config = await referralConfig(db);
  if (!config.payouts) {
    // Chaque heure tant que la pause dure : WARNING visible dans les journaux.
    const backlog = (await dueQuery.count().get()).data().count;
    console.warn(`referralRewards: PAYOUTS PAUSED (app_config/referral.payouts), ${backlog} due referral(s) waiting`);
    return { due: 0, rewarded: 0, paused: true, backlog };
  }
  const due = await dueQuery.orderBy("eligibleAt").limit(JOB_BATCH_LIMIT).get();

  const stats = { due: due.size, rewarded: 0, cancelled: 0, refused: 0, expired: 0, waitingChild: 0, parrainCapped: 0, skipped: 0, deferred: 0, failed: 0 };
  for (const [index, referral] of due.docs.entries()) {
    const filleulUid = referral.id;
    try {
      const result = await grantDueReferral(db, filleulUid, nowMs, config);
      if (result.status === "rewarded" && result.paidNow) stats.rewarded += 1;
      else if (result.status === "cancelled") stats.cancelled += 1;
      else if (result.status === "refused" || result.status === "refused_retryable") stats.refused += 1;
      else if (result.status === "expired") stats.expired += 1;
      else if (result.reason === "no-child") stats.waitingChild += 1;
      else if (result.reason === "parrain-daily-cap") stats.parrainCapped += 1;
      else if (result.reason === "daily-cap") {
        // Les suivants attendent aussi le jour UTC suivant.
        stats.deferred = due.size - index;
        break;
      } else stats.skipped += 1;
    } catch (error) {
      stats.failed += 1;
      console.error(`referralRewards: ${filleulUid} failed, retry in ${RETRY_DELAY_MS / 3600000} h`, error);
      await deferReferral(db, filleulUid, nowMs, "error").catch((e) => console.error("referralRewards: defer failed", e));
    }
  }

  let backlog = null;
  if (stats.deferred > 0 || due.size === JOB_BATCH_LIMIT) {
    try {
      backlog = (await dueQuery.count().get()).data().count;
    } catch (error) {
      console.error("referralRewards: backlog count failed", error);
    }
  }
  // Aujourd'hui, et la veille juste après minuit : un versement immédiat
  // (validateReferralCode) après le dernier passage du jour est rattrapé.
  for (const day of new Set([utcDay(nowMs - JOB_PERIOD_MS), utcDay(nowMs)])) {
    try {
      await alertIfNearDailyCap(db, day, nowMs, backlog);
    } catch (error) {
      console.error(`referralRewards: daily cap alert check failed for ${day}`, error);
    }
  }
  console.log("referralRewards:", JSON.stringify({ ...stats, backlog }));
  // Panne générale (Auth, Firestore) : la tâche échoue, visible dans Cloud Scheduler.
  if (stats.due > 0 && stats.failed === stats.due) {
    throw new Error(`referralRewards: all ${stats.due} due referrals failed`);
  }
  return { ...stats, backlog };
}

const processReferralRewards = onSchedule(
  { schedule: "every 60 minutes", region: "europe-west1", timeoutSeconds: 300, secrets: ["RESEND_API_KEY"] },
  async () => {
    await runReferralRewards(admin.firestore(), Date.now());
  },
);

module.exports = {
  JOB_BATCH_LIMIT,
  MAX_RETRYABLE_REFUSALS,
  REFERRAL_DAILY_ALERT_AT,
  REFERRAL_CHILD_MAX_WAIT_MS,
  REFERRAL_DAILY_CAP,
  REFERRAL_PARRAIN_DAILY_CAP,
  REFERRAL_REWARD_CAP,
  REFERRAL_WAIT_MS,
  alertIfNearDailyCap,
  eligibleAtFor,
  grantDueReferral,
  grantReferral,
  followedChildren,
  hasAChild,
  nextUtcDayStart,
  oneMonthAfter,
  processReferralRewards,
  referralConfig,
  refuseReferral,
  runReferralRewards,
  sharesAChild,
  utcDay,
};
