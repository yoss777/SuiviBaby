// utils/pediatricReportAggregate.ts
//
// Rapport pour le pédiatre (R5, cadrage v2 : docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md).
// Agrégation PURE des événements d'une période en un modèle de rapport, sans
// React ni Firestore : la collecte (J2) fournit des événements déjà lus.
//
// Lignes rouges : aucune interprétation clinique. On restitue ce qui a été saisi
// (valeurs, dates, plages de percentiles OMS), jamais « normal », « anormal »,
// « alerte ». Jours découpés en jours LOCAUX du calendrier (jamais des tranches
// de 24 h en millisecondes : faux au changement d'heure).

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
  sex?: OMSSex | null;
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
  poidsKg?: number;
  tailleCm?: number;
  teteCm?: number;
  bands: Partial<Record<OMSMetric, string>>;
}

export interface GrowthPoint {
  ageDays: number;
  value: number;
}

export interface DailyFeeding {
  dayKey: string;
  date: Date;
  /** false : aucune saisie ce jour-là (« non saisi », jamais 0). */
  hasEntries: boolean;
  tetees: number;
  laitInfantileMl: number;
  laitMaternelBiberonMl: number;
  solides: number;
}

export interface WeeklyAverages {
  label: string;
  daysWithEntries: number;
  teteesPerDay: number | null;
  laitInfantileMlPerDay: number | null;
  laitMaternelBiberonMlPerDay: number | null;
  solidesPerDay: number | null;
  mictionsPerDay: number | null;
  sellesPerDay: number | null;
  sleepMinutesPerDay: number | null;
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
    pendingCount: number;
  };
  /** 5 lignes chiffrées, sans commentaire. */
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
  feeding: {
    weekly: WeeklyAverages[];
    last7Days: DailyFeeding[];
    newFoods: { date: Date; nom: string; reaction?: string; allergenes: string[] }[];
  };
  diapers: { stoolColors: { couleur: string; count: number }[] };
  sleep: { cododoCount: number };
  parentNotes: string;
}

export const MAX_PARENT_NOTES_CHARS = 2000;

// ---------------------------------------------------------------------------
// Dates et jours locaux
// ---------------------------------------------------------------------------

export function toDate(value: DateLike | undefined | null): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate();
  }
  const d = new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Clé du jour LOCAL (AAAA-MM-JJ), insensible au changement d'heure. */
export function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Jours locaux de la période, du jour de `from` au jour de `to` inclus. */
export function localDaysBetween(from: Date, to: Date): Date[] {
  const days: Date[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate());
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

/** « 3 mois et 12 jours », « 1 an et 2 mois », « 9 jours ». */
export function formatAge(birth: Date, at: Date): string {
  let months = (at.getFullYear() - birth.getFullYear()) * 12 + (at.getMonth() - birth.getMonth());
  if (at.getDate() < birth.getDate()) months -= 1;
  if (months < 0) return "0 jour";
  const anchor = new Date(birth.getFullYear(), birth.getMonth() + months, birth.getDate());
  const days = Math.max(0, ageInDays(anchor, at));
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  if (months === 0) return plural(days, "jour", "jours");
  if (months < 24) {
    return days > 0
      ? `${plural(months, "mois", "mois")} et ${plural(days, "jour", "jours")}`
      : plural(months, "mois", "mois");
  }
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest > 0 ? `${plural(years, "an", "ans")} et ${plural(rest, "mois", "mois")}` : plural(years, "an", "ans");
}

// ---------------------------------------------------------------------------
// Percentiles OMS : plage seulement (D8), jamais un percentile calculé
// ---------------------------------------------------------------------------

export function omsBand(
  sex: OMSSex | null | undefined,
  metric: OMSMetric,
  ageDays: number,
  value: number | undefined,
): string | undefined {
  if (!sex || value == null || !Number.isFinite(value)) return undefined;
  const day = Math.round(ageDays);
  if (day < 0 || day > OMS_MAX_DAY) return undefined;
  const t = OMS_PERCENTILES[sex][metric];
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

function sleepMinutes(e: ReportEvent): number {
  const duree = num(e.duree);
  if (duree != null && duree > 0) return duree;
  const start = toDate(e.heureDebut as DateLike);
  const end = toDate(e.heureFin as DateLike);
  if (start && end && end > start) return Math.round((end.getTime() - start.getTime()) / 60_000);
  return 0; // en cours ou incomplet : non compté
}

const avg = (total: number, days: number) => (days > 0 ? total / days : null);

export function buildPediatricReport(input: PediatricReportInput): PediatricReportModel {
  const { child, period, generatedAt } = input;
  const birth = toDate(child.birthDate) ?? period.from;
  const sex = child.sex ?? null;

  const inPeriod = input.events
    .map((e) => ({ e, d: toDate(e.date) }))
    .filter((x): x is { e: ReportEvent; d: Date } => !!x.d && x.d >= period.from && x.d <= period.to)
    .sort((a, b) => a.d.getTime() - b.d.getTime());

  // --- Jours et qualité des données
  const days = localDaysBetween(period.from, period.to);
  const byDay = new Map<string, { e: ReportEvent; d: Date }[]>();
  for (const day of days) byDay.set(localDayKey(day), []);
  for (const x of inPeriod) byDay.get(localDayKey(x.d))?.push(x);
  const daysWithEntries = [...byDay.values()].filter((list) => list.length > 0).length;

  // --- Rôles des auteurs (jamais les noms)
  const roles = new Set<CaregiverRole>();
  for (const { e } of inPeriod) {
    const role = e.userId ? input.authorRoles?.[e.userId] : undefined;
    if (role) roles.add(role);
  }

  // --- Par jour : alimentation, couches, sommeil
  type Day = DailyFeeding & { mictions: number; selles: number; sleepMin: number; hasEntries: boolean };
  const daily: Day[] = days.map((date) => {
    const list = byDay.get(localDayKey(date)) ?? [];
    const row: Day = {
      dayKey: localDayKey(date),
      date,
      tetees: 0,
      laitInfantileMl: 0,
      laitMaternelBiberonMl: 0,
      solides: 0,
      mictions: 0,
      selles: 0,
      sleepMin: 0,
      hasEntries: list.length > 0,
    };
    for (const { e } of list) {
      switch (e.type) {
        case "tetee":
          row.tetees += 1;
          break;
        case "biberon": {
          const ml = num(e.quantite) ?? 0;
          if (e.typeBiberon === "lait_maternel") row.laitMaternelBiberonMl += ml;
          else if (e.typeBiberon === undefined || e.typeBiberon === "lait_infantile") row.laitInfantileMl += ml;
          break;
        }
        case "solide":
          row.solides += 1;
          break;
        case "miction":
          row.mictions += 1;
          break;
        case "selle":
          row.selles += 1;
          break;
        case "sommeil":
          row.sleepMin += sleepMinutes(e); // rattaché au jour de début
          break;
      }
    }
    return row;
  });

  // --- Moyennes par semaine (sur les jours saisis seulement)
  const weekly: WeeklyAverages[] = [];
  for (let i = 0; i < daily.length; i += 7) {
    const chunk = daily.slice(i, i + 7);
    const saisis = chunk.filter((d) => d.hasEntries);
    const n = saisis.length;
    const sum = (k: keyof Day) => saisis.reduce((s, d) => s + (d[k] as number), 0);
    const first = chunk[0].date;
    const last = chunk[chunk.length - 1].date;
    weekly.push({
      label: `${formatShortDate(first)} – ${formatShortDate(last)}`,
      daysWithEntries: n,
      teteesPerDay: avg(sum("tetees"), n),
      laitInfantileMlPerDay: avg(sum("laitInfantileMl"), n),
      laitMaternelBiberonMlPerDay: avg(sum("laitMaternelBiberonMl"), n),
      solidesPerDay: avg(sum("solides"), n),
      mictionsPerDay: avg(sum("mictions"), n),
      sellesPerDay: avg(sum("selles"), n),
      sleepMinutesPerDay: avg(sum("sleepMin"), n),
    });
  }

  const last7Days: DailyFeeding[] = daily.slice(-7).map((d) => ({
    dayKey: d.dayKey,
    date: d.date,
    hasEntries: d.hasEntries,
    tetees: d.tetees,
    laitInfantileMl: d.laitInfantileMl,
    laitMaternelBiberonMl: d.laitMaternelBiberonMl,
    solides: d.solides,
  }));

  // --- Synthèse chiffrée (période entière, jours saisis)
  const saisis = daily.filter((d) => d.hasEntries);
  const n = saisis.length;
  const total = (k: keyof Day) => saisis.reduce((s, d) => s + (d[k] as number), 0);
  const fmtAvg = (v: number | null, unit: string, decimals = 1) =>
    v == null ? "non renseigné" : `${formatNumber(v, decimals)}${unit ? ` ${unit}` : ""} par jour`;
  const summary = [
    { label: "Tétées", value: fmtAvg(avg(total("tetees"), n), "") },
    { label: "Lait infantile (biberon)", value: fmtAvg(avg(total("laitInfantileMl"), n), "ml", 0) },
    { label: "Couches mouillées", value: fmtAvg(avg(total("mictions"), n), "") },
    { label: "Selles", value: fmtAvg(avg(total("selles"), n), "") },
    {
      label: "Sommeil",
      value: n > 0 ? `${formatDuration(total("sleepMin") / n)} par jour` : "non renseigné",
    },
  ];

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
      return { date: d, ageDays, ageLabel: formatAge(birth, d), poidsKg, tailleCm, teteCm, bands };
    })
    .filter((r) => r.poidsKg != null || r.tailleCm != null || r.teteCm != null);

  const pointsOf = (k: "poidsKg" | "tailleCm" | "teteCm") =>
    growthRows
      .filter((r) => r[k] != null && r.ageDays >= 0 && r.ageDays <= OMS_MAX_DAY)
      .map((r) => ({ ageDays: r.ageDays, value: r[k] as number }));

  // --- Santé
  const temperatures = inPeriod
    .filter(({ e }) => e.type === "temperature" && num(e.valeur) != null)
    .map(({ e, d }) => ({ date: d, valeur: num(e.valeur) as number, modePrise: str(e.modePrise) }));
  const symptoms = inPeriod
    .filter(({ e }) => e.type === "symptome")
    .map(({ e, d }) => ({
      date: d,
      symptomes: Array.isArray(e.symptomes) ? (e.symptomes as unknown[]).map(String).filter(Boolean) : [],
      intensite: str(e.intensite),
    }));
  const medications = inPeriod
    .filter(({ e }) => e.type === "medicament" && str(e.nomMedicament))
    .map(({ e, d }) => ({ date: d, nom: str(e.nomMedicament) as string, dosage: str(e.dosage), voie: str(e.voie) }));
  const immunizations = inPeriod
    .filter(({ e }) => (e.type === "vaccin" && str(e.nomVaccin)) || (e.type === "vitamine" && str(e.nomVitamine)))
    .map(({ e, d }) => ({
      date: d,
      kind: e.type as "vaccin" | "vitamine",
      nom: (e.type === "vaccin" ? str(e.nomVaccin) : str(e.nomVitamine)) as string,
      dosage: str(e.dosage),
    }));

  const newFoods = inPeriod
    .filter(({ e }) => e.type === "solide" && e.nouveauAliment === true)
    .map(({ e, d }) => ({
      date: d,
      nom: str(e.nomNouvelAliment) ?? str(e.ingredients) ?? "non précisé",
      reaction: str(e.reaction),
      allergenes: Array.isArray(e.allergenes) ? (e.allergenes as unknown[]).map(String).filter(Boolean) : [],
    }));

  // Couleurs des selles telles que saisies (D9), sans commentaire.
  const colors = new Map<string, number>();
  for (const { e } of inPeriod) {
    if (e.type !== "selle") continue;
    const c = str(e.couleur);
    if (c) colors.set(c, (colors.get(c) ?? 0) + 1);
  }

  const cododoCount = inPeriod.filter(({ e }) => e.type === "sommeil" && e.location === "cododo").length;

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
    feeding: { weekly, last7Days, newFoods },
    diapers: {
      stoolColors: [...colors.entries()]
        .map(([couleur, count]) => ({ couleur, count }))
        .sort((a, b) => b.count - a.count),
    },
    sleep: { cododoCount },
    parentNotes: (input.parentNotes ?? "").slice(0, MAX_PARENT_NOTES_CHARS),
  };
}

// ---------------------------------------------------------------------------
// Formats français (virgule décimale, sans Intl : Hermes peut ne pas l'avoir)
// ---------------------------------------------------------------------------

export function formatNumber(value: number, decimals = 1): string {
  const fixed = value.toFixed(decimals);
  const trimmed = decimals > 0 ? fixed.replace(/\.?0+$/, "") : fixed;
  return trimmed.replace(".", ",");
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

export function formatDateTime(d: Date): string {
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${hh}:${mm}`;
}
