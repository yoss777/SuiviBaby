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
 * saisie sans nouvelle version). Absent = tout est ouvert.
 * - acceptCodes: false → plus aucun nouveau code accepté ;
 * - payouts: false → aucun versement (incident) : les parrainages attendent.
 */
async function referralConfig(db) {
  const data = (await db.doc("app_config/referral").get()).data() || {};
  return { acceptCodes: data.acceptCodes !== false, payouts: data.payouts !== false };
}

/** Enfants indexés pour un compte (user_child_access, peut survivre à une révocation). */
async function indexedChildIds(db, uid) {
  const snap = await db.collection("user_child_access").where("userId", "==", uid).get();
  return snap.docs.map((d) => d.data()?.childId).filter((id) => typeof id === "string" && id.length > 0);
}

/**
 * Les deux comptes ont-ils accès au même enfant, quel que soit le rôle ?
 * L'index des deux comptes donne les enfants candidats ; le document d'accès
 * (source de vérité) doit exister des deux côtés.
 */
async function sharesAChild(db, aUid, bUid) {
  if (!aUid || !bUid || bUid === DELETED_USER_ID || aUid === bUid) return false;
  const childIds = new Set([...(await indexedChildIds(db, aUid)), ...(await indexedChildIds(db, bUid))]);
  for (const childId of childIds) {
    const [a, b] = await Promise.all([
      db.doc(`children/${childId}/access/${aUid}`).get(),
      db.doc(`children/${childId}/access/${bUid}`).get(),
    ]);
    if (a.exists && b.exists) return true;
  }
  return false;
}

/**
 * Le compte a-t-il accès au suivi d'un enfant non supprimé (créé par lui ou
 * partagé avec lui) ? Filtre les comptes jetables sans refuser la saisie.
 */
async function hasAChild(db, uid) {
  for (const childId of await indexedChildIds(db, uid)) {
    const access = await db.doc(`children/${childId}/access/${uid}`).get();
    if (!access.exists) continue;
    const child = await db.doc(`children/${childId}`).get();
    if (child.exists && !child.data()?.deletedAt) return true;
  }
  return false;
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
async function grantReferral(db, filleulUid, nowMs, { payParrain = true } = {}) {
  const Timestamp = admin.firestore.Timestamp;
  return db.runTransaction(async (tx) => {
    const referralRef = db.doc(`referrals/${filleulUid}`);
    const referral = await tx.get(referralRef);
    if (!referral.exists) return { status: "missing" };
    const data = referral.data() || {};
    // Parrainages d'avant le versement différé : récompensés à la saisie.
    if (data.status !== "pending") return { status: data.status || "rewarded" };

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

    if (filleulRewarded) tx.set(filleulSubRef, rewardDoc(nowMs, filleulEnd), { merge: true });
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
      tx.set(parrainDailyRef, { granted: parrainToday + 1, updatedAt: Timestamp.fromMillis(nowMs) }, { merge: true });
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

/**
 * Parrainage refusé avant versement (deux comptes du même foyer) : aucun
 * mois, le code reste consommé. Sort de la file.
 */
async function refuseReferral(db, filleulUid, nowMs, reason) {
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`referrals/${filleulUid}`);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return { status: snap.data()?.status || "missing" };
    tx.update(ref, {
      status: "refused",
      refusedReason: reason,
      refusedAt: admin.firestore.Timestamp.fromMillis(nowMs),
      eligibleAt: admin.firestore.FieldValue.delete(),
    });
    return { status: "refused", reason };
  });
}

/**
 * Filleul sans enfant à l'échéance : nouvel essai dans 24 h. Après
 * REFERRAL_CHILD_MAX_WAIT_MS d'attente, le parrainage expire sans mois.
 */
async function holdForChild(db, filleulUid, nowMs) {
  const Timestamp = admin.firestore.Timestamp;
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`referrals/${filleulUid}`);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return { status: snap.data()?.status || "missing" };
    const sinceMs = snap.data()?.waitingChildSince?.toMillis?.();
    const since = Number.isFinite(sinceMs) ? sinceMs : nowMs;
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
  const eligibleMs = referral.data()?.eligibleAt?.toMillis?.();
  if (Number.isFinite(eligibleMs) && eligibleMs > nowMs) {
    return { status: "pending", reason: "waiting", plannedAtMs: eligibleMs };
  }
  if (await sharesAChild(db, filleulUid, parrainUid)) {
    const refused = await refuseReferral(db, filleulUid, nowMs, "same-household");
    if (refused.status === "refused") console.log(`referralRewards: ${filleulUid} refused (same household)`);
    return refused;
  }
  if (!(await hasAChild(db, filleulUid))) return holdForChild(db, filleulUid, nowMs);
  const parrain = await accountState(db, parrainUid);
  return grantReferral(db, filleulUid, nowMs, { payParrain: parrain === "active" });
}

/** Une exécution de la tâche : verse les parrainages échus, dans l'ordre. */
async function runReferralRewards(db, nowMs) {
  const Timestamp = admin.firestore.Timestamp;
  const dueQuery = db.collection("referrals").where("eligibleAt", "<=", Timestamp.fromMillis(nowMs));
  const due = await dueQuery.orderBy("eligibleAt").limit(JOB_BATCH_LIMIT).get();

  const stats = { due: due.size, rewarded: 0, cancelled: 0, refused: 0, expired: 0, waitingChild: 0, skipped: 0, deferred: 0, failed: 0 };
  const config = await referralConfig(db);
  if (!config.payouts) {
    console.log("referralRewards: payouts paused (app_config/referral.payouts = false)", JSON.stringify({ due: due.size }));
    return { ...stats, paused: true, backlog: null };
  }
  for (const [index, referral] of due.docs.entries()) {
    const filleulUid = referral.id;
    try {
      const result = await grantDueReferral(db, filleulUid, nowMs, config);
      if (result.status === "rewarded" && result.paidNow) stats.rewarded += 1;
      else if (result.status === "cancelled") stats.cancelled += 1;
      else if (result.status === "refused") stats.refused += 1;
      else if (result.status === "expired") stats.expired += 1;
      else if (result.reason === "no-child") stats.waitingChild += 1;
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
  hasAChild,
  nextUtcDayStart,
  oneMonthAfter,
  processReferralRewards,
  referralConfig,
  runReferralRewards,
  sharesAChild,
  utcDay,
};
