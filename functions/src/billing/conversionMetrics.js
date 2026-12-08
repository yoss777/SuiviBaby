const admin = require("firebase-admin");
const { onSchedule } = require("firebase-functions/v2/scheduler");

// ============================================
// MESURE O3 (Scheduled) — docs/strategie/MESURE_O3.md
// ============================================
// « Rapport gratuit utilisé → essai démarré » et nombre d'aidants par enfant
// (tous rôles : parents, proches, nounou).
// Calculé côté serveur à partir de données déjà traitées (quota du rapport,
// abonnement RevenueCat, accès aux enfants) : aucun SDK d'analyse dans l'app,
// aucun identifiant dans le résultat, seulement des totaux par semaine.

const DAY_MS = 24 * 60 * 60 * 1000;
// Fenêtre d'attribution : essai démarré dans les 14 jours qui suivent le
// premier rapport offert (un rapport mûr a au moins 14 jours).
const TRIAL_WINDOW_MS = 14 * DAY_MS;
const GET_ALL_CHUNK = 300;
const PAGE_SIZE = 500;
// Sous cet effectif, taux et délai médian décriraient une ou deux personnes :
// seuls les totaux sont donnés (minimisation).
const MIN_COHORT = 5;

/** Date du premier rapport offert d'un compte (champ dédié, sinon les demandes). */
function firstReportAt(usage) {
  if (typeof usage.firstPediatricReportAt === "number") return usage.firstPediatricReportAt;
  const ats = (Array.isArray(usage.pediatricReportRequests) ? usage.pediatricReportRequests : [])
    .map((r) => r && r.at)
    .filter((at) => typeof at === "number");
  return ats.length > 0 ? Math.min(...ats) : null;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round1 = (x) => Math.round(x * 10) / 10;

/**
 * Agrégat O3, cumulé depuis le début. rows : [{ reportAt, trialAt, paidAt }]
 * (millisecondes ou null), un par compte ayant utilisé un rapport offert.
 * Dénominateur du taux : comptes dont le rapport a au moins 14 jours et qui
 * n'avaient pas déjà essayé Premium avant (ceux-là ne peuvent pas convertir).
 */
function summarizeO3(rows, nowMs) {
  const trialBefore = (r) => typeof r.trialAt === "number" && r.trialAt < r.reportAt;
  const trialAfter = (r) => typeof r.trialAt === "number" && r.trialAt >= r.reportAt;
  const inWindow = (r) => trialAfter(r) && r.trialAt - r.reportAt <= TRIAL_WINDOW_MS;
  const eligible = rows.filter((r) => nowMs - r.reportAt >= TRIAL_WINDOW_MS && !trialBefore(r));
  const converted = eligible.filter(inWindow);
  // Délai mesuré sur les seuls convertis mûrs : pas de biais vers les plus rapides.
  const delays = converted.map((r) => (r.trialAt - r.reportAt) / DAY_MS);
  const enough = eligible.length >= MIN_COHORT;
  return {
    reportUsers: rows.length,
    maturedReportUsers: eligible.length,
    trialWithin14d: converted.length,
    rateWithin14d: enough ? round1((100 * converted.length) / eligible.length) : null,
    trialAfterReportAny: rows.filter(trialAfter).length,
    trialBeforeReport: rows.filter(trialBefore).length,
    paidAfterReport: rows.filter((r) => typeof r.paidAt === "number" && r.paidAt >= r.reportAt).length,
    medianDaysToTrial: enough && delays.length > 0 ? round1(median(delays)) : null,
  };
}

/** Répartition du nombre d'aidants (membres ayant accès) par enfant. */
function summarizeCaregivers(countsPerChild) {
  const distribution = { "1": 0, "2": 0, "3": 0, "4+": 0 };
  for (const n of countsPerChild) {
    if (n <= 1) distribution["1"] += 1;
    else if (n === 2) distribution["2"] += 1;
    else if (n === 3) distribution["3"] += 1;
    else distribution["4+"] += 1;
  }
  const total = countsPerChild.reduce((a, b) => a + b, 0);
  return {
    children: countsPerChild.length,
    distribution,
    meanCaregivers: countsPerChild.length > 0 ? round1(total / countsPerChild.length) : null,
  };
}

/** Identifiant ISO de la semaine (ex. 2026-W50), en UTC. */
function isoWeekId(nowMs) {
  const d = new Date(nowMs);
  const day = d.getUTCDay() || 7;
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day);
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.ceil(((thursday - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Parcours paginé par identifiant de document (mémoire bornée). */
async function forEachPage(query, fn) {
  let last = null;
  for (;;) {
    let q = query.orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE_SIZE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) return;
    fn(snap.docs);
    last = snap.docs[snap.docs.length - 1];
    if (snap.docs.length < PAGE_SIZE) return;
  }
}

async function readO3Rows(db) {
  const withReport = [];
  const usage = db
    .collection("usage_limits")
    .select("firstPediatricReportAt", "pediatricReportRequests", "pediatricReportChildren");
  await forEachPage(usage, (docs) => {
    for (const doc of docs) {
      const data = doc.data() || {};
      const used = Array.isArray(data.pediatricReportChildren) && data.pediatricReportChildren.length > 0;
      const reportAt = used ? firstReportAt(data) : null;
      if (reportAt !== null) withReport.push({ uid: doc.id, reportAt });
    }
  });
  const rows = [];
  for (let i = 0; i < withReport.length; i += GET_ALL_CHUNK) {
    const chunk = withReport.slice(i, i + GET_ALL_CHUNK);
    const subs = chunk.length > 0
      ? await db.getAll(...chunk.map((r) => db.doc(`subscriptions/${r.uid}`)))
      : [];
    chunk.forEach((r, j) => {
      const sub = subs[j] && subs[j].exists ? subs[j].data() : {};
      const num = (v) => (typeof v === "number" ? v : null);
      rows.push({
        reportAt: r.reportAt,
        trialAt: num(sub.firstTrialStartedAt),
        paidAt: num(sub.firstPaidAt),
        sandboxTrialAt: num(sub.sandboxFirstTrialStartedAt),
        sandboxPaidAt: num(sub.sandboxFirstPaidAt),
      });
    });
  }
  return rows;
}

async function readCaregiverCounts(db) {
  const perChild = new Map();
  await forEachPage(db.collectionGroup("access").select(), (docs) => {
    for (const doc of docs) {
      const child = doc.ref.parent.parent;
      if (!child || child.parent.id !== "children") continue;
      perChild.set(child.id, (perChild.get(child.id) || 0) + 1);
    }
  });
  return [...perChild.values()];
}

/** Calcule et enregistre l'agrégat de la semaine (metrics_weekly/{semaine}). */
async function computeConversionMetrics(db, nowMs = Date.now()) {
  const [rows, counts] = await Promise.all([readO3Rows(db), readCaregiverCounts(db)]);
  const weekId = isoWeekId(nowMs);
  const result = {
    weekId,
    computedAt: nowMs,
    o3: summarizeO3(rows, nowMs),
    // Achats de test (TestFlight, testeurs) : mesure du lancement discret, à part.
    o3Sandbox: summarizeO3(rows.map((r) => ({ reportAt: r.reportAt, trialAt: r.sandboxTrialAt, paidAt: r.sandboxPaidAt })), nowMs),
    caregivers: summarizeCaregivers(counts),
  };
  await db.doc(`metrics_weekly/${weekId}`).set(result);
  return result;
}

/** Lundi 06:00 Europe/Paris. */
const computeConversionMetricsWeekly = onSchedule(
  {
    schedule: "0 6 * * 1",
    timeZone: "Europe/Paris",
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 300,
    // Échec transitoire : nouvel essai au lieu d'un trou d'une semaine.
    retryCount: 2,
  },
  async () => {
    const result = await computeConversionMetrics(admin.firestore());
    // Une ligne par semaine, lisible dans Cloud Logging (totaux seulement).
    console.log(JSON.stringify({ job: "computeConversionMetrics", ...result }));
  },
);

module.exports = {
  computeConversionMetricsWeekly,
  computeConversionMetrics,
  summarizeO3,
  summarizeCaregivers,
  firstReportAt,
  isoWeekId,
};
