/**
 * Indicateurs du lancement (plan du 20/12/2026), calculés côté serveur, en
 * LECTURE SEULE. Aucun identifiant n'est affiché : seulement des totaux et des
 * pourcentages (un pourcentage n'est donné qu'à partir de 5 comptes).
 *
 * - Activation : parmi les comptes inscrits depuis au moins 7 jours, ceux qui
 *   ont ENREGISTRÉ un événement pendant leurs 7 premiers jours.
 * - Actifs à J+7 : parmi les comptes inscrits depuis au moins 14 jours, ceux qui
 *   ont enregistré un événement entre le 7e et le 14e jour.
 * Le moment retenu est createdAt (posé par le serveur, non modifiable), pas la
 * date choisie par le parent : un biberon saisi à J+9 mais daté de J+5 compte
 * pour J+9.
 * - Enfants suivis par plusieurs personnes, et rapport → essai (O3) : lus dans
 *   le dernier agrégat metrics_weekly (fonction computeConversionMetrics).
 * - Essai → payant : comptes dont l'essai (hors sandbox) a commencé il y a plus
 *   de 15 jours ; payant si un premier paiement suit l'essai.
 * - Sessions sans plantage : pas ici, voir Sentry (Release Health).
 *
 * Limites : un événement est compté pour la personne qui l'a saisi (un parent
 * qui ne fait que consulter compte comme inactif) ; la date retenue est celle
 * de l'événement (`date`), choisie par l'utilisateur.
 *
 * Usage (identifiants Google par défaut, `gcloud auth application-default login`) :
 *   node scripts/launchMetrics.js --since=2027-02-02 [--until=2027-03-01]
 *        [--exclude-file=/chemin/hors-du-depot/uids.txt] [--project=samaye-53723]
 * --exclude-file : un uid par ligne (comptes de test, robots Play), lignes
 * vides et « # » ignorées. Le garder hors du dépôt.
 */

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_COHORT = 5;
const TRIAL_MATURITY_MS = 15 * DAY_MS;

function parseArgs(argv) {
  const get = (name) => (argv.find((a) => a.startsWith(`--${name}=`)) || "").split("=").slice(1).join("=") || null;
  const since = get("since");
  if (!since || Number.isNaN(Date.parse(since))) {
    throw new Error("--since=AAAA-MM-JJ obligatoire (début de la cohorte d'inscription).");
  }
  const until = get("until");
  if (until && Number.isNaN(Date.parse(until))) throw new Error("--until invalide (AAAA-MM-JJ).");
  return {
    sinceMs: Date.parse(since),
    untilMs: until ? Date.parse(until) : Date.now(),
    excludeFile: get("exclude-file"),
    project: get("project") || "samaye-53723",
  };
}

function readExcluded(file) {
  if (!file) return new Set();
  return new Set(
    fs.readFileSync(file, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#")),
  );
}

/** « 12 / 30 (40 %) », sans pourcentage sous MIN_COHORT. */
function ratio(n, total) {
  if (total === 0) return "0 / 0";
  if (total < MIN_COHORT) return `${n} / ${total} (effectif trop faible pour un pourcentage)`;
  return `${n} / ${total} (${Math.round((100 * n) / total)} %)`;
}

/** Comptes Auth créés dans [sinceMs, untilMs), hors exclusions. */
async function signupCohort(auth, sinceMs, untilMs, excluded) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const u of page.users) {
      const created = Date.parse(u.metadata.creationTime);
      if (created >= sinceMs && created < untilMs && !excluded.has(u.uid)) users.push({ uid: u.uid, created });
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

// Marge pour un événement daté un peu dans le futur (horloge du téléphone).
const FUTURE_DATE_MARGIN_MS = DAY_MS;

/**
 * L'uid a-t-il enregistré un événement (createdAt) dans [fromMs, toMs) ?
 * Un événement enregistré avant toMs a une date antérieure (on ne saisit pas
 * l'avenir) : la requête sur la date, avec l'index existant (userId ASC,
 * date DESC), contient donc tous les candidats ; createdAt tranche ensuite.
 * Sans createdAt (très anciens événements), la date sert de repli.
 */
async function recordedBetween(db, admin, uid, fromMs, toMs) {
  const Timestamp = admin.firestore.Timestamp;
  const snap = await db.collection("events")
    .where("userId", "==", uid)
    .where("date", "<", Timestamp.fromMillis(toMs + FUTURE_DATE_MARGIN_MS))
    .orderBy("date", "desc")
    .select("createdAt", "date")
    .get();
  return recordedInWindow(snap.docs.map((d) => d.data()), fromMs, toMs);
}

/** Pur, testable : un des événements a-t-il été enregistré dans [fromMs, toMs) ? */
function recordedInWindow(events, fromMs, toMs) {
  return events.some(({ createdAt, date }) => {
    const at = typeof createdAt?.toMillis === "function" ? createdAt.toMillis() : date?.toMillis?.();
    return Number.isFinite(at) && at >= fromMs && at < toMs;
  });
}

async function trialToPaid(db, nowMs, excluded) {
  const snap = await db.collection("subscriptions").where("firstTrialStartedAt", ">", 0).get();
  let matured = 0;
  let paid = 0;
  for (const doc of snap.docs) {
    if (excluded.has(doc.id)) continue;
    const { firstTrialStartedAt: trialAt, firstPaidAt: paidAt } = doc.data();
    if (nowMs - trialAt < TRIAL_MATURITY_MS) continue;
    matured += 1;
    if (typeof paidAt === "number" && paidAt >= trialAt) paid += 1;
  }
  return { matured, paid };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const requireFromFunctions = createRequire(path.join(path.dirname(module.filename), "../functions/package.json"));
  const admin = requireFromFunctions("firebase-admin");
  admin.initializeApp({ projectId: args.project });
  const db = admin.firestore();
  const nowMs = Date.now();
  const excluded = readExcluded(args.excludeFile);

  const cohort = await signupCohort(admin.auth(), args.sinceMs, args.untilMs, excluded);
  let activationCohort = 0;
  let activated = 0;
  let matured = 0;
  let activeD7 = 0;
  for (const u of cohort) {
    // Inscrits depuis moins de 7 jours : pas encore mesurables (biais à la baisse).
    if (nowMs - u.created >= 7 * DAY_MS) {
      activationCohort += 1;
      if (await recordedBetween(db, admin, u.uid, u.created, u.created + 7 * DAY_MS)) activated += 1;
    }
    if (nowMs - u.created >= 14 * DAY_MS) {
      matured += 1;
      if (await recordedBetween(db, admin, u.uid, u.created + 7 * DAY_MS, u.created + 14 * DAY_MS)) activeD7 += 1;
    }
  }

  // Une ligne par semaine (« 2026-W51 ») : le tri des identifiants suffit, sans index.
  const weeks = (await db.collection("metrics_weekly").get()).docs.sort((x, y) => (x.id < y.id ? 1 : -1));
  const latest = weeks.length === 0 ? null : { id: weeks[0].id, ...weeks[0].data() };
  const trials = await trialToPaid(db, nowMs, excluded);

  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  console.log(`Projet ${args.project} — inscriptions du ${day(args.sinceMs)} au ${day(args.untilMs)} (exclus : ${excluded.size})`);
  console.log(`Comptes inscrits                         : ${cohort.length}`);
  console.log(`Premier événement sous 7 jours (≥ 75 %)  : ${ratio(activated, activationCohort)} — inscrits depuis 7 j ou plus`);
  console.log(`Actifs entre J+7 et J+14 (≥ 35 %)        : ${ratio(activeD7, matured)} — inscrits depuis 14 j ou plus`);
  if (latest) {
    const c = latest.caregivers || {};
    const d = c.distribution || {};
    const several = (d["2"] || 0) + (d["3"] || 0) + (d["4+"] || 0);
    console.log(`Enfants suivis à plusieurs (≥ 25 %)      : ${ratio(several, c.children || 0)} — agrégat ${latest.id}, tous les enfants`);
    const o3 = latest.o3 || latest;
    if (typeof o3.maturedReportUsers === "number") {
      console.log(`Rapport → essai sous 14 j (≥ 8 %)        : ${ratio(o3.trialWithin14d || 0, o3.maturedReportUsers)} — agrégat ${latest.id}`);
    }
  } else {
    console.log("metrics_weekly : aucun agrégat (la tâche hebdomadaire n'a pas encore tourné).");
  }
  console.log(`Essai → payant (≥ 30 %)                  : ${ratio(trials.paid, trials.matured)} — essais commencés il y a plus de 15 j, hors sandbox`);
  console.log("Sessions sans plantage (≥ 99,5 %)        : Sentry → Releases (Release Health)");
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}

module.exports = { parseArgs, ratio, recordedInWindow };
