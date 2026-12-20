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
// - alerte e-mail à 80 % du plafond, une fois par jour (marqueur alertSentAt).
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
// Âge minimal du compte filleul avant le versement.
const REFERRAL_WAIT_MS = 24 * 60 * 60 * 1000;
// Parrainages traités par exécution de la tâche horaire.
const JOB_BATCH_LIMIT = 100;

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

/** Un mois après `ms`, calculé au moment du versement (l'attente n'ampute rien). */
function oneMonthAfter(ms) {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.getTime();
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
 * Nouvelle fin du droit pour un compte, ou null s'il ne reçoit rien :
 * - accès illimité payant (abonnement, essai, à vie, grandfathered) : jamais
 *   écrasé ;
 * - mois de parrainage encore en cours : prolongé d'un mois ;
 * - sinon : un mois à partir de maintenant.
 */
function rewardEndFor(subSnap, nowMs) {
  const data = subSnap.exists ? subSnap.data() || {} : {};
  const state = subscriptionStateFrom(subSnap);
  if (data.source === "referral_reward" && state.status === "active" && !state.grandfathered) {
    const currentEnd = Date.parse(state.expiresAt);
    return oneMonthAfter(Number.isFinite(currentEnd) && currentEnd > nowMs ? currentEnd : nowMs);
  }
  if (hasUnlimitedFeature(state, "voice")) return null;
  return oneMonthAfter(nowMs);
}

function rewardDoc(nowMs, endMs) {
  return {
    tier: "premium",
    status: "active",
    startDate: new Date(nowMs).toISOString(),
    expiresAt: new Date(endMs).toISOString(),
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
async function grantReferral(db, filleulUid, nowMs) {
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

    const parrainUid = typeof data.parrainUid === "string" && data.parrainUid !== DELETED_USER_ID
      ? data.parrainUid
      : null;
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
      tx.set(parrainPromosRef, { referralRewardsGranted: parrainGranted + 1 }, { merge: true });
    }
    // Le plafond compte les parrainages qui ont réellement versé un mois.
    const counted = filleulRewarded || parrainRewarded;
    if (counted) {
      tx.set(dailyRef, { granted: grantedToday + 1, updatedAt: Timestamp.fromMillis(nowMs) }, { merge: true });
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
    return { status: "rewarded", filleulRewarded, parrainRewarded, expiresAt, day, grantedToday: counted ? grantedToday + 1 : grantedToday };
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

/** "active" | "disabled" | "missing" ; une autre erreur remonte. */
async function filleulAccountState(uid) {
  try {
    const user = await admin.auth().getUser(uid);
    return user?.disabled ? "disabled" : "active";
  } catch (e) {
    if (e?.code === "auth/user-not-found") return "missing";
    throw e;
  }
}

/**
 * Alerte quand le plafond du jour atteint 80 %. Le marqueur alertSentAt est
 * posé dans une transaction avant l'envoi : une seule alerte par jour, même
 * si plusieurs exécutions se chevauchent.
 */
async function alertIfNearDailyCap(db, day) {
  const ref = db.doc(`referral_daily/${day}`);
  const granted = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() || {} : {};
    const count = Number(data.granted) || 0;
    if (count < REFERRAL_DAILY_ALERT_AT || data.alertSentAt) return null;
    tx.set(ref, { alertSentAt: admin.firestore.Timestamp.now() }, { merge: true });
    return count;
  });
  if (granted === null) return false;

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error(`referralRewards: ALERT ${granted}/${REFERRAL_DAILY_CAP} referrals rewarded on ${day} (no RESEND_API_KEY, e-mail not sent)`);
    return true;
  }
  try {
    await newResend(apiKey).emails.send({
      from: ALERT_FROM,
      to: ALERT_TO,
      subject: `[Parrainage] ${granted}/${REFERRAL_DAILY_CAP} récompenses versées le ${day}`,
      html: `
        <p>Le plafond quotidien des parrainages récompensés approche : <strong>${granted} sur ${REFERRAL_DAILY_CAP}</strong> le ${day} (jour UTC).</p>
        <p>Au-delà de ${REFERRAL_DAILY_CAP}, les parrainages restent en attente et sont versés le jour suivant.</p>
        <p>À vérifier dans la console Firebase : collection <code>referrals</code> (champ <code>rewardedAt</code>) et <code>referral_daily/${day}</code>.</p>
      `,
    });
  } catch (error) {
    console.error("referralRewards: alert e-mail failed", error?.message ?? error);
  }
  return true;
}

/** Une exécution de la tâche : verse les parrainages échus, dans l'ordre. */
async function runReferralRewards(db, nowMs) {
  const Timestamp = admin.firestore.Timestamp;
  const due = await db
    .collection("referrals")
    .where("eligibleAt", "<=", Timestamp.fromMillis(nowMs))
    .orderBy("eligibleAt")
    .limit(JOB_BATCH_LIMIT)
    .get();

  const stats = { due: due.size, rewarded: 0, cancelled: 0, skipped: 0, deferred: 0, failed: 0 };
  for (const [index, referral] of due.docs.entries()) {
    const filleulUid = referral.id;
    try {
      const account = await filleulAccountState(filleulUid);
      if (account === "missing") {
        if (await cancelPendingReferral(db, filleulUid)) stats.cancelled += 1;
        continue;
      }
      // Suppression en cours (compte verrouillé par purgeUserData) : rien.
      if (account === "disabled") {
        stats.skipped += 1;
        continue;
      }
      const result = await grantReferral(db, filleulUid, nowMs);
      if (result.status === "rewarded") stats.rewarded += 1;
      else if (result.reason === "daily-cap") {
        // Les suivants attendent aussi le jour UTC suivant.
        stats.deferred = due.size - index;
        break;
      } else stats.skipped += 1;
    } catch (error) {
      stats.failed += 1;
      console.error(`referralRewards: ${filleulUid} failed`, error?.message ?? error);
    }
  }
  await alertIfNearDailyCap(db, utcDay(nowMs));
  console.log("referralRewards:", JSON.stringify(stats));
  return stats;
}

const processReferralRewards = onSchedule(
  { schedule: "every 60 minutes", region: "europe-west1", secrets: ["RESEND_API_KEY"] },
  async () => {
    await runReferralRewards(admin.firestore(), Date.now());
  },
);

module.exports = {
  JOB_BATCH_LIMIT,
  REFERRAL_DAILY_ALERT_AT,
  REFERRAL_DAILY_CAP,
  REFERRAL_REWARD_CAP,
  REFERRAL_WAIT_MS,
  alertIfNearDailyCap,
  eligibleAtFor,
  grantReferral,
  nextUtcDayStart,
  processReferralRewards,
  runReferralRewards,
  utcDay,
};
