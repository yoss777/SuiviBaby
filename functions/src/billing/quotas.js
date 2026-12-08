const admin = require("firebase-admin");
const { HttpsError } = require("firebase-functions/v2/https");
const { getSubscriptionState, hasUnlimitedFeature } = require("./subscription");

const FREE_DAILY_VOICE_LIMIT = 3;
// Premium is not unlimited: each command costs AssemblyAI + Anthropic, and an
// honest « jusqu'à 50 commandes vocales par jour » beats a hidden fair-use cap
// (decision 2026-11-11, ~3x real usage, still profitable on the annual plan).
const PREMIUM_DAILY_VOICE_LIMIT = 50;
const FREE_TOTAL_PDF_EXPORTS = 1;
// Rapport pour le pédiatre (cadrage v2, D3) : 1 gratuit par enfant, 2 au plus par
// compte. Compteur distinct de l'ancien export PDF : l'essai consommé sur
// l'ancien document partiel est ainsi rendu automatiquement.
const FREE_PEDIATRIC_REPORTS_PER_ACCOUNT = 2;
// Identifiants de requête gardés pour l'idempotence (un nouvel essai après un
// échec d'impression ne consomme rien).
const MAX_PEDIATRIC_REPORT_REQUESTS = 20;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
// Un nouvel essai avec le même requestId (impression échouée, partage
// interrompu) est accepté 7 jours et 3 fois au plus : le parent ne perd pas son
// rapport offert, sans pour autant ouvrir des rapports gratuits sans fin.
const PEDIATRIC_REPORT_REPLAY_MS = 7 * 24 * 60 * 60 * 1000;
// Rapport offert recréable 3 fois en 7 jours (décision de Yoss du 07/12/2026) :
// feuille de partage fermée, période ou note à corriger, sans rapports gratuits
// sans fin. Le compteur est renvoyé à l'app pour être affiché.
const PEDIATRIC_REPORT_MAX_REPLAYS = 3;
// Même identifiant revenu dans les 2 minutes de son dernier usage : renvoi réseau
// (réponse perdue), pas une nouvelle création. Il ne consomme rien (revue du 08/12).
const PEDIATRIC_REPORT_RETRY_MS = 2 * 60 * 1000;
const MAX_REQUEST_ALIASES = 5;

/** La demande connue sous cet identifiant (identifiant d'origine ou alias). */
function findRequest(requests, requestId) {
  return requests.find(
    (r) => r.id === requestId || (Array.isArray(r.aliases) && r.aliases.includes(requestId)),
  );
}

/** Renvoi du même identifiant peu après son dernier usage (pas une création). */
function isNetworkRetry(entry, requestId, nowMs = Date.now()) {
  return entry.lastUseId === requestId && typeof entry.lastUseAt === "number" && nowMs - entry.lastUseAt < PEDIATRIC_REPORT_RETRY_MS;
}

// Daily counters reset at midnight in France, not at midnight UTC.
const QUOTA_TIME_ZONE = "Europe/Paris";
function quotaDayKey(date = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: QUOTA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dailyVoiceLimit(subscriptionState) {
  return hasUnlimitedFeature(subscriptionState, "voice")
    ? PREMIUM_DAILY_VOICE_LIMIT
    : FREE_DAILY_VOICE_LIMIT;
}

function voiceLimitMessage(limit) {
  return limit === PREMIUM_DAILY_VOICE_LIMIT
    ? `Vous avez atteint vos ${limit} commandes vocales du jour. Le compteur repart à zéro à minuit ; la saisie manuelle reste disponible.`
    : `Limite quotidienne atteinte (${limit} commandes vocales par jour). Passez à Premium pour aller jusqu'à ${PREMIUM_DAILY_VOICE_LIMIT} commandes par jour.`;
}

async function getVoiceQuotaStatus(db, uid) {
  const subscriptionState = await getSubscriptionState(db, uid);
  const limit = dailyVoiceLimit(subscriptionState);

  const usageRef = db.doc(`usage_limits/${uid}`);
  const usageDoc = await usageRef.get();
  const usageData = usageDoc.exists ? usageDoc.data() : {};
  const today = quotaDayKey();
  const used =
    usageData.voiceCommandDate === today ? usageData.voiceCommandCount || 0 : 0;

  return {
    feature: "voice",
    allowed: used < limit,
    isUnlimited: false,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetDate: today,
  };
}

/**
 * Refund a previously-reserved voice quota slot. Called when the downstream
 * AssemblyAI pipeline fails after we have already incremented the counter.
 * Best-effort: a refund failure is logged but does not surface to the user —
 * the original error from AssemblyAI matters more than a lost quota slot.
 */
async function refundVoiceQuota(db, uid) {
  try {
    const usageRef = db.doc(`usage_limits/${uid}`);
    await db.runTransaction(async (tx) => {
      const usageDoc = await tx.get(usageRef);
      if (!usageDoc.exists) return;
      const usageData = usageDoc.data() ?? {};
      const today = quotaDayKey();
      // Only refund if the reservation is from today — older counters have
      // already been reset by the date check in reserveVoiceQuota.
      if (usageData.voiceCommandDate !== today) return;
      const current = usageData.voiceCommandCount || 0;
      if (current <= 0) return;
      tx.update(usageRef, {
        voiceCommandCount: current - 1,
        lastVoiceQuotaRefundAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
  } catch (err) {
    console.error(`refundVoiceQuota failed for uid=${uid}:`, err?.message ?? err);
  }
}

async function reserveVoiceQuota(db, uid) {
  const subscriptionState = await getSubscriptionState(db, uid);
  const limit = dailyVoiceLimit(subscriptionState);

  const usageRef = db.doc(`usage_limits/${uid}`);
  return await db.runTransaction(async (tx) => {
    const usageDoc = await tx.get(usageRef);
    const usageData = usageDoc.exists ? usageDoc.data() : {};
    const today = quotaDayKey();
    const used =
      usageData.voiceCommandDate === today ? usageData.voiceCommandCount || 0 : 0;

    if (used >= limit) {
      throw new HttpsError("resource-exhausted", voiceLimitMessage(limit), {
        reason: "voice-limit",
        limit,
      });
    }

    tx.set(
      usageRef,
      {
        voiceCommandDate: today,
        voiceCommandCount: used + 1,
        lastVoiceCommandAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      feature: "voice",
      allowed: true,
      isUnlimited: false,
      used: used + 1,
      limit,
      remaining: Math.max(0, limit - (used + 1)),
      resetDate: today,
    };
  });
}

async function getExportQuotaStatus(db, uid) {
  const subscriptionState = await getSubscriptionState(db, uid);

  if (hasUnlimitedFeature(subscriptionState, "export")) {
    return {
      feature: "export",
      allowed: true,
      isUnlimited: true,
      used: 0,
      limit: null,
      remaining: null,
      resetDate: null,
    };
  }

  const usageRef = db.doc(`usage_limits/${uid}`);
  const usageDoc = await usageRef.get();
  const usageData = usageDoc.exists ? usageDoc.data() : {};
  const used = usageData.pdfExportCount || 0;

  return {
    feature: "export",
    allowed: used < FREE_TOTAL_PDF_EXPORTS,
    isUnlimited: false,
    used,
    limit: FREE_TOTAL_PDF_EXPORTS,
    remaining: Math.max(0, FREE_TOTAL_PDF_EXPORTS - used),
    resetDate: null,
  };
}

function pediatricReportUsage(usageData) {
  const children = Array.isArray(usageData.pediatricReportChildren)
    ? usageData.pediatricReportChildren.filter((c) => typeof c === "string")
    : [];
  const requests = Array.isArray(usageData.pediatricReportRequests)
    ? usageData.pediatricReportRequests.filter((r) => r && typeof r.id === "string")
    : [];
  return { children, requests };
}

/**
 * Recréations restantes du rapport offert de cet enfant : celles de la dernière
 * demande comptée, tant qu'elle a moins de 7 jours. Sinon 0.
 */
function pediatricReportRecreations(requests, childId, nowMs = Date.now()) {
  const forChild = requests
    .filter((r) => r.childId === childId && typeof r.at === "number")
    .sort((a, b) => b.at - a.at)[0];
  if (!forChild) return { recreationsLeft: 0, recreateUntil: null };
  const until = forChild.at + PEDIATRIC_REPORT_REPLAY_MS;
  const replays = typeof forChild.replays === "number" ? forChild.replays : 0;
  if (nowMs >= until) return { recreationsLeft: 0, recreateUntil: null };
  return { recreationsLeft: Math.max(0, PEDIATRIC_REPORT_MAX_REPLAYS - replays), recreateUntil: until };
}

function pediatricReportStatus(children, childId, requests = []) {
  const usedForChild = children.includes(childId);
  const remainingAccount = Math.max(0, FREE_PEDIATRIC_REPORTS_PER_ACCOUNT - children.length);
  return {
    ...pediatricReportRecreations(requests, childId),
    feature: "pediatricReport",
    allowed: !usedForChild && remainingAccount > 0,
    isUnlimited: false,
    used: children.length,
    limit: FREE_PEDIATRIC_REPORTS_PER_ACCOUNT,
    remaining: usedForChild ? 0 : remainingAccount,
    usedForChild,
    resetDate: null,
  };
}

const UNLIMITED_REPORT = {
  feature: "pediatricReport",
  allowed: true,
  isUnlimited: true,
  used: 0,
  limit: null,
  remaining: null,
  usedForChild: false,
  resetDate: null,
};

/** Statut du rapport gratuit pour cet enfant (lecture seule). */
async function getPediatricReportStatus(db, uid, childId) {
  const subscriptionState = await getSubscriptionState(db, uid);
  if (hasUnlimitedFeature(subscriptionState, "export")) return UNLIMITED_REPORT;
  const usageDoc = await db.doc(`usage_limits/${uid}`).get();
  const { children, requests } = pediatricReportUsage(usageDoc.exists ? usageDoc.data() : {});
  return pediatricReportStatus(children, childId, requests);
}

/**
 * Consomme le rapport gratuit de cet enfant AVANT l'impression, dans une
 * transaction. Idempotent par requestId : un nouvel essai avec le même
 * identifiant (ou un alias) dans les 2 minutes qui suivent son dernier usage
 * (réponse réseau perdue) ne consomme rien ; au-delà, c'est une recréation
 * (3 en 7 jours) du rapport déjà compté.
 */
async function consumePediatricReport(db, uid, childId, requestId) {
  if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId)) {
    throw new HttpsError("invalid-argument", "requestId invalide.");
  }
  const subscriptionState = await getSubscriptionState(db, uid);
  if (hasUnlimitedFeature(subscriptionState, "export")) return UNLIMITED_REPORT;

  const usageRef = db.doc(`usage_limits/${uid}`);
  return await db.runTransaction(async (tx) => {
    const usageDoc = await tx.get(usageRef);
    const usageData = usageDoc.exists ? usageDoc.data() : {};
    const { children, requests } = pediatricReportUsage(usageData);

    const known = findRequest(requests, requestId);
    if (known) {
      if (known.childId !== childId) {
        throw new HttpsError("invalid-argument", "requestId déjà utilisé pour un autre enfant.");
      }
      if (isNetworkRetry(known, requestId)) {
        return { ...pediatricReportStatus(children, childId, requests), allowed: true, replay: true };
      }
      const replays = typeof known.replays === "number" ? known.replays : 0;
      const fresh = typeof known.at === "number" && Date.now() - known.at < PEDIATRIC_REPORT_REPLAY_MS;
      if (!fresh || replays >= PEDIATRIC_REPORT_MAX_REPLAYS) {
        // Raison explicite : l'app explique que le rapport a déjà été créé.
        throw new HttpsError(
          "resource-exhausted",
          "Le rapport offert de cet enfant a déjà été créé.",
          { reason: "replay-expired" },
        );
      }
      const nowMs = Date.now();
      const nextRequests = requests.map((r) =>
        (r === known ? { ...r, replays: replays + 1, lastUseId: requestId, lastUseAt: nowMs } : r));
      tx.set(usageRef, { pediatricReportRequests: nextRequests }, { merge: true });
      return { ...pediatricReportStatus(children, childId, nextRequests), allowed: true, replay: true };
    }

    // Rapport déjà compté pour cet enfant, demande inconnue (autre téléphone,
    // app réinstallée, identifiant local perdu) : c'est une recréation de la
    // dernière demande de cet enfant, tant qu'il en reste (3 en 7 jours).
    if (children.includes(childId)) {
      const { recreationsLeft } = pediatricReportRecreations(requests, childId);
      const last = requests
        .filter((r) => r.childId === childId && typeof r.at === "number")
        .sort((a, b) => b.at - a.at)[0];
      if (last && recreationsLeft > 0) {
        const replays = typeof last.replays === "number" ? last.replays : 0;
        const nowMs = Date.now();
        // L'identifiant inconnu devient un alias : un renvoi passe par la voie connue.
        const aliases = [...(Array.isArray(last.aliases) ? last.aliases : []), requestId].slice(-MAX_REQUEST_ALIASES);
        const nextRequests = requests.map((r) =>
          (r === last ? { ...r, replays: replays + 1, aliases, lastUseId: requestId, lastUseAt: nowMs } : r));
        tx.set(usageRef, { pediatricReportRequests: nextRequests }, { merge: true });
        return { ...pediatricReportStatus(children, childId, nextRequests), allowed: true, replay: true };
      }
    }

    const status = pediatricReportStatus(children, childId, requests);
    if (!status.allowed) {
      throw new HttpsError(
        "resource-exhausted",
        status.usedForChild
          ? "Le rapport offert pour cet enfant a déjà été utilisé."
          : "Les rapports offerts de ce compte ont déjà été utilisés.",
        // Même motif que la relance d'une demande connue : l'app explique avant le paywall.
        ...(status.usedForChild ? [{ reason: "replay-expired" }] : []),
      );
    }

    const nextChildren = [...children, childId];
    const createdAt = Date.now();
    const nextRequests = [
      ...requests,
      { id: requestId, childId, at: createdAt, lastUseId: requestId, lastUseAt: createdAt },
    ].slice(-MAX_PEDIATRIC_REPORT_REQUESTS);
    tx.set(
      usageRef,
      {
        pediatricReportChildren: nextChildren,
        pediatricReportRequests: nextRequests,
        // Mesure O3 : date du premier rapport offert du compte, jamais réécrite.
        ...(typeof usageData.firstPediatricReportAt !== "number" && { firstPediatricReportAt: createdAt }),
        lastPediatricReportAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { ...pediatricReportStatus(nextChildren, childId, nextRequests), allowed: true, replay: false };
  });
}

// Sharing is unlimited for every plan (decision 2026-11-11): each invited
// caregiver is a new user, and limiting it penalised the core co-parent loop.
// Kept as a function so older apps asking for the "sharing" quota still get
// a valid answer.
async function getSharingQuotaStatus() {
  return {
    feature: "sharing",
    allowed: true,
    isUnlimited: true,
    used: 0,
    limit: null,
    remaining: null,
    resetDate: null,
  };
}

module.exports = {
  FREE_DAILY_VOICE_LIMIT,
  FREE_PEDIATRIC_REPORTS_PER_ACCOUNT,
  FREE_TOTAL_PDF_EXPORTS,
  consumePediatricReport,
  getPediatricReportStatus,
  PREMIUM_DAILY_VOICE_LIMIT,
  quotaDayKey,
  getExportQuotaStatus,
  getSharingQuotaStatus,
  getVoiceQuotaStatus,
  refundVoiceQuota,
  reserveVoiceQuota,
};
