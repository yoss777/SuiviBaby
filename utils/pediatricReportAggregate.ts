// utils/pediatricReportAggregate.ts
//
// Rapport pour le pédiatre (R5, cadrage v2 : docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md).
// Agrégation PURE des événements d'une période en un modèle de rapport, sans
// React ni Firestore : la collecte (J2) fournit des événements déjà lus.
//
// Lignes rouges : aucune interprétation clinique. On restitue ce qui a été saisi
// (valeurs, dates, plages de percentiles OMS), jamais « normal », « anormal »,
// « alerte ». Jours découpés en jours LOCAUX du calendrier (jamais des tranches
// de 24 h en millisecondes : faux au changement d'heure). La couverture est
// mesurée PAR DOMAINE (alimentation, couches, sommeil) : un jour où seule une
// température a été saisie n'est pas un jour à « 0 tétée ».

import {
  OMS_MAX_DAY,
  OMS_PERCENTILES,
  type OMSMetric,
  type OMSSex,
} from "@/constants/omsPercentiles";
import { sanitizeAllergies } from "@/utils/childAllergies";

// ---------------------------------------------------------------------------
// Types d'entrée
// ---------------------------------------------------------------------------

type DateLike = Date | { toDate: () => Date } | string | number;

/** Événement tel que lu dans Firestore (champs utiles au rapport seulement). */
export interface ReportEvent {
  type: string;
  date: DateLike;
  userId?: string;
  [field: string]: unknown;
}

export type CaregiverRole = "parent" | "proche" | "nounou";

export interface ReportChild {
  name: string;
  birthDate: DateLike;
  /** Sexe de la fiche ; toute autre valeur que male/female = pas de repères OMS. */
  sex?: string | null;
  allergies?: unknown;
  /** Terme de naissance en semaines d'aménorrhée, s'il est renseigné. */
  termWeeks?: number | null;
}

export interface PediatricReportInput {
  child: ReportChild;
  /** Événements de la période (tous types). */
  events: ReportEvent[];
  /** Mesures de croissance depuis la naissance (pour les courbes et le tableau). */
  growthEvents: ReportEvent[];
  /** Bornes ramenées aux jours locaux entiers (début du premier, fin du dernier). */
  period: { from: Date; to: Date };
  generatedAt: Date;
  /** Rôle de chaque auteur (uid → rôle) ; seuls les rôles apparaissent, jamais les noms. */
  authorRoles?: Record<string, CaregiverRole>;
  /** Saisies encore en file d'attente sur ce téléphone, non incluses. */
  pendingCount?: number;
  /** Notes du parent pour le médecin (texte libre). */
  parentNotes?: string;
}

// ---------------------------------------------------------------------------
// Types de sortie
// ---------------------------------------------------------------------------

export interface GrowthRow {
  date: Date;
  ageDays: number;
  ageLabel: string;
  isBirth: boolean;
  poidsKg?: number;
  tailleCm?: number;
  teteCm?: number;
  bands: Partial<Record<OMSMetric, string>>;
}

export interface GrowthPoint {
  ageDays: number;
  value: number;
}

/** Une journée ; `null` = domaine non saisi ce jour-là (jamais 0). */
export interface DailyRow {
  dayKey: string;
  date: Date;
  feeding: {
    tetees: number;
    laitInfantileMl: number;
    laitMaternelBiberonMl: number;
    biberonNonPreciseMl: number;
    autresBiberonsMl: number;
    solides: number;
  } | null;
  diapers: { mictions: number; selles: number; nonPrecisees: number } | null;
  sleep: { totalMin: number; nightMin: number; napMin: number; unspecifiedMin: number } | null;
}

export interface WeeklyAverages {
  label: string;
  feedingDays: number;
  diaperDays: number;
  sleepDays: number;
  teteesPerDay: number | null;
  laitInfantileMlPerDay: number | null;
  laitMaternelBiberonMlPerDay: number | null;
  biberonNonPreciseMlPerDay: number | null;
  solidesPerDay: number | null;
  mictionsPerDay: number | null;
  sellesPerDay: number | null;
  couchesNonPreciseesPerDay: number | null;
  autresBiberonsMlPerDay: number | null;
  sleepMinutesPerDay: number | null;
  nightMinutesPerDay: number | null;
  napMinutesPerDay: number | null;
  unspecifiedSleepMinutesPerDay: number | null;
}

export interface PediatricReportModel {
  header: {
    name: string;
    birthDate: Date;
    ageLabel: string;
    sex: OMSSex | null;
    termWeeks: number | null;
    period: { from: Date; to: Date };
    authorRoles: CaregiverRole[];
    generatedAt: Date;
  };
  quality: {
    daysInPeriod: number;
    daysWithEntries: number;
    daysWithoutEntries: number;
    feedingDays: number;
    diaperDays: number;
    sleepDays: number;
    incompleteSleeps: number;
    excludedEntries: number;
    pendingCount: number;
  };
  /** Lignes chiffrées, sans commentaire. */
  summary: { label: string; value: string }[];
  growth: {
    rows: GrowthRow[];
    points: Record<OMSMetric, GrowthPoint[]>;
    beyondOmsRange: boolean;
  };
  allergies: string[];
  temperatures: { date: Date; valeur: number; modePrise?: string }[];
  symptoms: { date: Date; symptomes: string[]; intensite?: string }[];
  medications: { date: Date; nom: string; dosage?: string; voie?: string }[];
  immunizations: { date: Date; kind: "vaccin" | "vitamine"; nom: string; dosage?: string }[];
  daily: DailyRow[];
  weekly: WeeklyAverages[];
  last7Days: DailyRow[];
  newFoods: { date: Date; nom: string; reaction?: string; allergenes: string[] }[];
  stoolColors: { couleur: string; count: number }[];
  cododoCount: number;
  parentNotes: string;
}

export const MAX_PARENT_NOTES_CHARS = 2000;
/** Terme en dessous duquel une naissance est prématurée (semaines d'aménorrhée). */
export const PRETERM_WEEKS = 37;

// ---------------------------------------------------------------------------
// Dates et jours locaux
// ---------------------------------------------------------------------------

const validDate = (d: Date): Date | null => (Number.isNaN(d.getTime()) ? null : d);

export function toDate(value: DateLike | undefined | null): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return validDate(value);
  if (typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const d = (value as { toDate: () => Date }).toDate();
    return d instanceof Date ? validDate(d) : null;
  }
  return validDate(new Date(value as string | number));
}

/** Clé du jour LOCAL (AAAA-MM-JJ), insensible au changement d'heure. */
export function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const startOfLocalDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const endOfLocalDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

/** Jours locaux de la période, du jour de `from` au jour de `to` inclus. */
export function localDaysBetween(from: Date, to: Date): Date[] {
  const days: Date[] = [];
  const cursor = startOfLocalDay(from);
  const last = startOfLocalDay(to);
  while (cursor.getTime() <= last.getTime()) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1); // jour calendaire, pas 24 h
  }
  return days;
}

/** Âge en jours calendaires locaux entre la naissance et une date. */
export function ageInDays(birth: Date, at: Date): number {
  const a = Date.UTC(birth.getFullYear(), birth.getMonth(), birth.getDate());
  const b = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
  return Math.round((b - a) / 86_400_000);
}

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** Même jour du mois que la naissance, borné à la fin du mois (né le 31 → 28/29/30). */
function monthAnniversary(birth: Date, months: number): Date {
  const target = new Date(birth.getFullYear(), birth.getMonth() + months, 1);
  const day = Math.min(birth.getDate(), daysInMonth(target.getFullYear(), target.getMonth()));
  return new Date(target.getFullYear(), target.getMonth(), day);
}

/** « 3 mois et 12 jours », « 1 an et 2 mois », « 9 jours ». */
export function formatAge(birth: Date, at: Date): string {
  if (ageInDays(birth, at) < 0) return "0 jour";
  let months = (at.getFullYear() - birth.getFullYear()) * 12 + (at.getMonth() - birth.getMonth());
  if (startOfLocalDay(monthAnniversary(birth, months)) > startOfLocalDay(at)) months -= 1;
  months = Math.max(0, months);
  const days = Math.max(0, ageInDays(monthAnniversary(birth, months), at));
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  if (months === 0) return plural(days, "jour", "jours");
  if (months < 24) {
    return days > 0 ? `${months} mois et ${plural(days, "jour", "jours")}` : `${months} mois`;
  }
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest > 0 ? `${plural(years, "an", "ans")} et ${rest} mois` : plural(years, "an", "ans");
}

// ---------------------------------------------------------------------------
// Percentiles OMS : plage seulement (D8), jamais un percentile calculé
// ---------------------------------------------------------------------------

export function normalizeSex(value: unknown): OMSSex | null {
  return value === "male" || value === "female" ? value : null;
}

export function omsBand(
  sex: OMSSex | null | undefined,
  metric: OMSMetric,
  ageDays: number,
  value: number | undefined,
): string | undefined {
  const s = normalizeSex(sex);
  if (!s || value == null || !Number.isFinite(value) || !Number.isFinite(ageDays)) return undefined;
  const day = Math.round(ageDays);
  if (day < 0 || day > OMS_MAX_DAY) return undefined;
  const t = OMS_PERCENTILES[s][metric];
  if (value < t.p3[day]) return "inférieur à P3";
  if (value < t.p15[day]) return "entre P3 et P15";
  if (value <= t.p85[day]) return "entre P15 et P85";
  if (value <= t.p97[day]) return "entre P85 et P97";
  return "supérieur à P97";
}

// ---------------------------------------------------------------------------
// Agrégation
// ---------------------------------------------------------------------------

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** Durée d'un sommeil en minutes ; null s'il est en cours ou incomplet. */
function sleepMinutes(e: ReportEvent): number | null {
  const duree = num(e.duree);
  if (duree != null && duree > 0) return duree;
  const start = toDate(e.heureDebut as DateLike);
  const end = toDate(e.heureFin as DateLike);
  if (start && end && end > start) return Math.round((end.getTime() - start.getTime()) / 60_000);
  return null;
}

const FEEDING = new Set(["tetee", "biberon", "solide"]);
const DIAPERS = new Set(["miction", "selle", "couche"]);

const avg = (total: number, days: number) => (days > 0 ? total / days : null);

export function buildPediatricReport(input: PediatricReportInput): PediatricReportModel {
  const { child, generatedAt } = input;
  const period = { from: startOfLocalDay(input.period.from), to: endOfLocalDay(input.period.to) };
  const birth = toDate(child.birthDate) ?? period.from;
  const sex = normalizeSex(child.sex);
  let excludedEntries = 0;

  const inPeriod = input.events
    .map((e) => ({ e, d: toDate(e.date) }))
    .filter((x): x is { e: ReportEvent; d: Date } => !!x.d && x.d >= period.from && x.d <= period.to)
    .sort((a, b) => a.d.getTime() - b.d.getTime());

  // --- Jours
  const days = localDaysBetween(period.from, period.to);
  const byDay = new Map<string, { e: ReportEvent; d: Date }[]>();
  for (const day of days) byDay.set(localDayKey(day), []);
  for (const x of inPeriod) byDay.get(localDayKey(x.d))?.push(x);
  const daysWithEntries = [...byDay.values()].filter((list) => list.length > 0).length;

  // --- Rôles des auteurs (jamais les noms)
  const roles = new Set<CaregiverRole>();
  for (const { e } of inPeriod) {
    const role = e.userId ? input.authorRoles?.[e.userId] : undefined;
    if (role === "parent" || role === "proche" || role === "nounou") roles.add(role);
  }

  // --- Par jour, par domaine
  let incompleteSleeps = 0;
  const daily: DailyRow[] = days.map((date) => {
    const list = byDay.get(localDayKey(date)) ?? [];
    const row: DailyRow = { dayKey: localDayKey(date), date, feeding: null, diapers: null, sleep: null };
    for (const { e } of list) {
      if (FEEDING.has(e.type)) {
        row.feeding ??= {
          tetees: 0, laitInfantileMl: 0, laitMaternelBiberonMl: 0,
          biberonNonPreciseMl: 0, autresBiberonsMl: 0, solides: 0,
        };
        const f = row.feeding;
        if (e.type === "tetee") f.tetees += 1;
        else if (e.type === "solide") f.solides += 1;
        else {
          const ml = num(e.quantite);
          if (ml == null || ml <= 0) {
            excludedEntries += 1; // biberon sans quantité : jamais compté 0 ml
            continue;
          }
          if (e.typeBiberon === "lait_infantile") f.laitInfantileMl += ml;
          else if (e.typeBiberon === "lait_maternel") f.laitMaternelBiberonMl += ml;
          else if (e.typeBiberon == null || e.typeBiberon === "") f.biberonNonPreciseMl += ml;
          else f.autresBiberonsMl += ml;
        }
      } else if (DIAPERS.has(e.type)) {
        row.diapers ??= { mictions: 0, selles: 0, nonPrecisees: 0 };
        if (e.type === "selle") row.diapers.selles += 1;
        else if (e.type === "miction") row.diapers.mictions += 1;
        else {
          // Ancien type « couche » : indicateurs pipi / popo s'ils existent, sinon à part.
          if (e.pipi === true) row.diapers.mictions += 1;
          if (e.popo === true) row.diapers.selles += 1;
          if (e.pipi !== true && e.popo !== true) row.diapers.nonPrecisees += 1;
        }
      } else if (e.type === "sommeil") {
        const min = sleepMinutes(e);
        if (min == null) {
          incompleteSleeps += 1;
          continue;
        }
        row.sleep ??= { totalMin: 0, nightMin: 0, napMin: 0, unspecifiedMin: 0 };
        row.sleep.totalMin += min; // rattaché au jour de début
        if (e.isNap === true) row.sleep.napMin += min;
        else if (e.isNap === false) row.sleep.nightMin += min;
        else row.sleep.unspecifiedMin += min;
      }
    }
    return row;
  });

  // --- Moyennes par semaine, chaque domaine sur SES jours saisis
  const weeklyOf = (chunk: DailyRow[], label: string): WeeklyAverages => {
    const fd = chunk.filter((d) => d.feeding);
    const dd = chunk.filter((d) => d.diapers);
    const sd = chunk.filter((d) => d.sleep);
    const sf = (k: keyof NonNullable<DailyRow["feeding"]>) => fd.reduce((s, d) => s + d.feeding![k], 0);
    const sdia = (k: keyof NonNullable<DailyRow["diapers"]>) => dd.reduce((s, d) => s + d.diapers![k], 0);
    const ss = (k: keyof NonNullable<DailyRow["sleep"]>) => sd.reduce((s, d) => s + d.sleep![k], 0);
    return {
      label,
      feedingDays: fd.length,
      diaperDays: dd.length,
      sleepDays: sd.length,
      teteesPerDay: avg(sf("tetees"), fd.length),
      laitInfantileMlPerDay: avg(sf("laitInfantileMl"), fd.length),
      laitMaternelBiberonMlPerDay: avg(sf("laitMaternelBiberonMl"), fd.length),
      biberonNonPreciseMlPerDay: avg(sf("biberonNonPreciseMl"), fd.length),
      solidesPerDay: avg(sf("solides"), fd.length),
      mictionsPerDay: avg(sdia("mictions"), dd.length),
      sellesPerDay: avg(sdia("selles"), dd.length),
      couchesNonPreciseesPerDay: avg(sdia("nonPrecisees"), dd.length),
      autresBiberonsMlPerDay: avg(sf("autresBiberonsMl"), fd.length),
      sleepMinutesPerDay: avg(ss("totalMin"), sd.length),
      nightMinutesPerDay: avg(ss("nightMin"), sd.length),
      napMinutesPerDay: avg(ss("napMin"), sd.length),
      unspecifiedSleepMinutesPerDay: avg(ss("unspecifiedMin"), sd.length),
    };
  };
  const multiYear = period.from.getFullYear() !== period.to.getFullYear();
  const weekly: WeeklyAverages[] = [];
  for (let i = 0; i < daily.length; i += 7) {
    const chunk = daily.slice(i, i + 7);
    const first = chunk[0].date;
    const last = chunk[chunk.length - 1].date;
    const fmt = (d: Date) => formatShortDate(d) + (multiYear ? ` ${d.getFullYear()}` : "");
    weekly.push(weeklyOf(chunk, `${fmt(first)} – ${fmt(last)}`));
  }
  const whole = weeklyOf(daily, "période");

  // --- Croissance (depuis la naissance)
  const growthRows: GrowthRow[] = input.growthEvents
    .map((e) => ({ e, d: toDate(e.date) }))
    .filter((x): x is { e: ReportEvent; d: Date } => !!x.d && x.d <= period.to)
    .sort((a, b) => a.d.getTime() - b.d.getTime())
    .map(({ e, d }) => {
      const ageDays = ageInDays(birth, d);
      const poidsKg = num(e.poidsKg);
      const tailleCm = num(e.tailleCm);
      const teteCm = num(e.teteCm);
      const bands: Partial<Record<OMSMetric, string>> = {};
      const bp = omsBand(sex, "poids", ageDays, poidsKg);
      const bt = omsBand(sex, "taille", ageDays, tailleCm);
      const bh = omsBand(sex, "tete", ageDays, teteCm);
      if (bp) bands.poids = bp;
      if (bt) bands.taille = bt;
      if (bh) bands.tete = bh;
      return {
        date: d, ageDays, ageLabel: formatAge(birth, d), isBirth: ageDays === 0,
        poidsKg, tailleCm, teteCm, bands,
      };
    })
    .filter((r) => {
      const usable = (r.poidsKg != null || r.tailleCm != null || r.teteCm != null) && r.ageDays >= 0;
      if (!usable) excludedEntries += 1; // mesure vide ou datée avant la naissance
      return usable;
    });

  const pointsOf = (k: "poidsKg" | "tailleCm" | "teteCm") =>
    growthRows
      .filter((r) => r[k] != null && r.ageDays >= 0 && r.ageDays <= OMS_MAX_DAY)
      .map((r) => ({ ageDays: r.ageDays, value: r[k] as number }));

  // --- Santé (les saisies inexploitables sont comptées, jamais cachées)
  const temperatures: PediatricReportModel["temperatures"] = [];
  const symptoms: PediatricReportModel["symptoms"] = [];
  const medications: PediatricReportModel["medications"] = [];
  const immunizations: PediatricReportModel["immunizations"] = [];
  const newFoods: PediatricReportModel["newFoods"] = [];
  const colors = new Map<string, number>();
  let cododoCount = 0;

  for (const { e, d } of inPeriod) {
    switch (e.type) {
      case "temperature": {
        const valeur = num(e.valeur);
        if (valeur == null) excludedEntries += 1;
        else temperatures.push({ date: d, valeur, modePrise: str(e.modePrise) });
        break;
      }
      case "symptome": {
        const list = Array.isArray(e.symptomes) ? (e.symptomes as unknown[]).map(String).filter(Boolean) : [];
        if (list.length === 0) excludedEntries += 1;
        else symptoms.push({ date: d, symptomes: list, intensite: str(e.intensite) });
        break;
      }
      case "medicament": {
        const nom = str(e.nomMedicament);
        if (!nom) excludedEntries += 1;
        else medications.push({ date: d, nom, dosage: str(e.dosage), voie: str(e.voie) });
        break;
      }
      case "vaccin":
      case "vitamine": {
        const nom = e.type === "vaccin" ? str(e.nomVaccin) : str(e.nomVitamine);
        if (!nom) excludedEntries += 1;
        else immunizations.push({ date: d, kind: e.type, nom, dosage: str(e.dosage) });
        break;
      }
      case "solide":
        if (e.nouveauAliment === true) {
          newFoods.push({
            date: d,
            nom: str(e.nomNouvelAliment) ?? str(e.ingredients) ?? "non précisé",
            reaction: str(e.reaction),
            allergenes: Array.isArray(e.allergenes) ? (e.allergenes as unknown[]).map(String).filter(Boolean) : [],
          });
        }
        break;
      case "selle": {
        const c = str(e.couleur); // telle que saisie (D9), sans commentaire
        if (c) colors.set(c, (colors.get(c) ?? 0) + 1);
        break;
      }
      case "sommeil":
        if (e.location === "cododo") cododoCount += 1;
        break;
    }
  }

  // --- Synthèse chiffrée (période entière, chaque domaine sur ses jours saisis)
  const perDay = (v: number | null, unit: string, decimals = 1) =>
    v == null ? "non renseigné" : `${formatNumber(v, decimals)}${unit ? ` ${unit}` : ""} par jour`;
  const lastWeight = [...growthRows].reverse().find((r) => r.poidsKg != null);
  const summary = [
    {
      label: "Dernier poids saisi",
      value: lastWeight
        ? `${formatNumber(lastWeight.poidsKg as number, 3)} kg le ${formatLongDate(lastWeight.date)}`
        : "non renseigné",
    },
    { label: "Tétées", value: perDay(whole.teteesPerDay, "") },
    { label: "Lait infantile au biberon", value: perDay(whole.laitInfantileMlPerDay, "ml", 0) },
    { label: "Lait maternel au biberon", value: perDay(whole.laitMaternelBiberonMlPerDay, "ml", 0) },
    { label: "Couches mouillées", value: perDay(whole.mictionsPerDay, "") },
    { label: "Selles", value: perDay(whole.sellesPerDay, "") },
    {
      label: "Sommeil total",
      value: whole.sleepMinutesPerDay == null ? "non renseigné" : `${formatDuration(whole.sleepMinutesPerDay)} par jour`,
    },
  ];
  const extras: { label: string; value: string }[] = [];
  if ((whole.biberonNonPreciseMlPerDay ?? 0) > 0) {
    extras.push({ label: "Biberon, type non précisé", value: perDay(whole.biberonNonPreciseMlPerDay, "ml", 0) });
  }
  if ((whole.autresBiberonsMlPerDay ?? 0) > 0) {
    extras.push({ label: "Autres biberons (eau, jus, autre)", value: perDay(whole.autresBiberonsMlPerDay, "ml", 0) });
  }
  summary.splice(4, 0, ...extras);
  if ((whole.couchesNonPreciseesPerDay ?? 0) > 0) {
    summary.splice(4 + extras.length + 2, 0, {
      label: "Couches sans détail (pipi ou selle)",
      value: perDay(whole.couchesNonPreciseesPerDay, ""),
    });
  }

  return {
    header: {
      name: child.name,
      birthDate: birth,
      ageLabel: formatAge(birth, period.to),
      sex,
      termWeeks: num(child.termWeeks) ?? null,
      period,
      authorRoles: [...roles].sort(),
      generatedAt,
    },
    quality: {
      daysInPeriod: days.length,
      daysWithEntries,
      daysWithoutEntries: days.length - daysWithEntries,
      feedingDays: whole.feedingDays,
      diaperDays: whole.diaperDays,
      sleepDays: whole.sleepDays,
      incompleteSleeps,
      excludedEntries,
      pendingCount: input.pendingCount ?? 0,
    },
    summary,
    growth: {
      rows: growthRows,
      points: { poids: pointsOf("poidsKg"), taille: pointsOf("tailleCm"), tete: pointsOf("teteCm") },
      beyondOmsRange: growthRows.some((r) => r.ageDays > OMS_MAX_DAY),
    },
    allergies: sanitizeAllergies(child.allergies),
    temperatures,
    symptoms,
    medications,
    immunizations,
    daily,
    weekly,
    last7Days: daily.slice(-7),
    newFoods,
    stoolColors: [...colors.entries()]
      .map(([couleur, count]) => ({ couleur, count }))
      .sort((a, b) => b.count - a.count || a.couleur.localeCompare(b.couleur)),
    cododoCount,
    parentNotes: (input.parentNotes ?? "").slice(0, MAX_PARENT_NOTES_CHARS),
  };
}

// ---------------------------------------------------------------------------
// Formats français (virgule décimale, sans Intl : Hermes peut ne pas l'avoir)
// ---------------------------------------------------------------------------

export function formatNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return "non renseigné";
  let out = (Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value).toFixed(decimals);
  // Zéros inutiles retirés APRÈS la virgule seulement (10 reste 10, 4,200 → 4,2).
  if (out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
  return out.replace(".", ",");
}

export function formatDuration(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return h > 0 ? `${h} h ${String(rest).padStart(2, "0")}` : `${rest} min`;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MONTHS_LONG = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

export function formatShortDate(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function formatLongDate(d: Date): string {
  const day = d.getDate() === 1 ? "1er" : String(d.getDate());
  return `${day} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
}

/** « UTC+1 », « UTC+5:30 » : fuseau du téléphone au moment de la date. */
export function formatUtcOffset(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "−";
  const abs = Math.abs(offset);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

export function formatDateTime(d: Date): string {
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${hh}:${mm}`;
}

// ---------------------------------------------------------------------------
// Période par défaut (cadrage v2, D4)
// ---------------------------------------------------------------------------

export const MIN_REPORT_DAYS = 30;
export const MAX_REPORT_DAYS = 365;

export type ReportPeriodChoice = "lastExam" | "lastMeasure" | "last30" | "custom";

/** Minimum de la période « depuis le dernier examen » (examens des 1re et 2e semaines). */
export const MIN_SINCE_EXAM_DAYS = 7;

/**
 * « Depuis le dernier examen » (calendrier des examens, décision E3) : du jour de
 * l'examen à aujourd'hui, 7 jours au moins, 12 mois au plus.
 */
export function periodSinceExam(examDate: Date, now: Date): { from: Date; to: Date } {
  const to = endOfLocalDay(now);
  const today = startOfLocalDay(now);
  const minFrom = new Date(today);
  minFrom.setDate(minFrom.getDate() - (MIN_SINCE_EXAM_DAYS - 1));
  const maxFrom = new Date(today);
  maxFrom.setDate(maxFrom.getDate() - (MAX_REPORT_DAYS - 1));
  let from = startOfLocalDay(examDate);
  if (from > minFrom) from = minFrom;
  if (from < maxFrom) from = maxFrom;
  return { from, to };
}

/**
 * « Depuis la dernière mesure de croissance », 30 jours au minimum et 12 mois
 * au plus ; sans mesure, les 30 derniers jours. Jours locaux entiers.
 */
export function defaultReportPeriod(
  growthDates: Date[],
  now: Date,
): { from: Date; to: Date; lastMeasure: Date | null } {
  const to = endOfLocalDay(now);
  const today = startOfLocalDay(now);
  const minFrom = new Date(today);
  minFrom.setDate(minFrom.getDate() - (MIN_REPORT_DAYS - 1));
  const maxFrom = new Date(today);
  maxFrom.setDate(maxFrom.getDate() - (MAX_REPORT_DAYS - 1));
  const past = growthDates.filter((d) => d.getTime() <= to.getTime()).sort((a, b) => b.getTime() - a.getTime());
  const lastMeasure = past[0] ? startOfLocalDay(past[0]) : null;
  let from = lastMeasure && lastMeasure < minFrom ? lastMeasure : minFrom;
  if (from < maxFrom) from = maxFrom;
  return { from, to, lastMeasure };
}

/** Période « personnalisée » bornée : début ≤ fin, 12 mois au plus, pas dans le futur. */
export function clampReportPeriod(from: Date, to: Date, now: Date): { from: Date; to: Date } {
  const end = endOfLocalDay(to > now ? now : to);
  let start = startOfLocalDay(from > end ? end : from);
  const maxFrom = startOfLocalDay(end);
  maxFrom.setDate(maxFrom.getDate() - (MAX_REPORT_DAYS - 1));
  if (start < maxFrom) start = maxFrom;
  return { from: start, to: end };
}
