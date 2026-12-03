// constants/mandatoryExams.ts
//
// Les 20 examens de santé obligatoires de l'enfant (France).
// Source : arrêté du 26 février 2019 modifié par l'arrêté du 14 novembre 2024
// (JORF n° 271 du 16/11/2024, en vigueur au 1er janvier 2025) ; CSP R2132-1 à
// R2132-3. Vérifié le 2026-12-03 (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md).
// Ne pas reprendre les reformulations des sites grand public.
//
// Périodes en âge réel (le calendrier officiel ne parle pas d'âge corrigé) :
// - « au cours du Ne mois » : entre N−1 et N mois révolus ;
// - « au cours de la Ne année » : entre N−1 et N ans ;
// - « entre X et Y » : de X à Y.
// À relire par un professionnel de santé avant la sortie publique.

/** Âge exprimé en jours ou en mois depuis la naissance. */
export type ExamAge = { days: number } | { months: number };

export interface MandatoryExam {
  /** Clé stable (identifiant du document Firestore). */
  key: string;
  /** Libellé court : « Examen du 2e mois ». */
  label: string;
  /** Période telle que le texte officiel la formule. */
  officialPeriod: string;
  from: ExamAge;
  to: ExamAge;
  /** Examen donnant lieu à un certificat de santé (8 jours, 9e mois, 24e ou 25e mois). */
  certificate: boolean;
}

const m = (months: number): ExamAge => ({ months });

export const MANDATORY_EXAMS: readonly MandatoryExam[] = [
  { key: "j8", label: "Examen des 8 premiers jours", officialPeriod: "Dans les huit jours qui suivent la naissance", from: { days: 0 }, to: { days: 8 }, certificate: true },
  { key: "s2", label: "Examen de la 2e semaine", officialPeriod: "Au cours de la deuxième semaine", from: { days: 8 }, to: { days: 14 }, certificate: false },
  { key: "m2", label: "Examen du 2e mois", officialPeriod: "Au cours du deuxième mois", from: m(1), to: m(2), certificate: false },
  { key: "m3", label: "Examen du 3e mois", officialPeriod: "Au cours du troisième mois", from: m(2), to: m(3), certificate: false },
  { key: "m4", label: "Examen du 4e mois", officialPeriod: "Au cours du quatrième mois", from: m(3), to: m(4), certificate: false },
  { key: "m5", label: "Examen du 5e mois", officialPeriod: "Au cours du cinquième mois", from: m(4), to: m(5), certificate: false },
  { key: "m6", label: "Examen du 6e mois", officialPeriod: "Au cours du sixième mois", from: m(5), to: m(6), certificate: false },
  { key: "m9", label: "Examen du 9e mois", officialPeriod: "Au cours du neuvième mois", from: m(8), to: m(9), certificate: true },
  { key: "m12", label: "Examen du 12e mois", officialPeriod: "Au cours du douzième mois", from: m(11), to: m(12), certificate: false },
  { key: "m13", label: "Examen du 13e mois", officialPeriod: "Au cours du treizième mois", from: m(12), to: m(13), certificate: false },
  { key: "m16", label: "Examen entre 16 et 18 mois", officialPeriod: "Entre seize et dix-huit mois", from: m(16), to: m(18), certificate: false },
  { key: "m24", label: "Examen du 24e ou 25e mois", officialPeriod: "Au cours du vingt-quatrième mois ou du vingt-cinquième mois", from: m(23), to: m(25), certificate: true },
  { key: "a3", label: "Examen de la 3e année", officialPeriod: "Au cours de la troisième année", from: m(24), to: m(36), certificate: false },
  { key: "a4", label: "Examen de la 4e année", officialPeriod: "Au cours de la quatrième année", from: m(36), to: m(48), certificate: false },
  { key: "a5", label: "Examen de la 5e année", officialPeriod: "Au cours de la cinquième année", from: m(48), to: m(60), certificate: false },
  { key: "a6", label: "Examen de la 6e année", officialPeriod: "Au cours de la sixième année", from: m(60), to: m(72), certificate: false },
  { key: "a7", label: "Examen de la 7e année", officialPeriod: "Au cours de la septième année", from: m(72), to: m(84), certificate: false },
  { key: "a8", label: "Examen entre 8 et 9 ans", officialPeriod: "Entre huit et neuf ans", from: m(96), to: m(108), certificate: false },
  { key: "a11", label: "Examen entre 11 et 13 ans", officialPeriod: "Entre onze et treize ans", from: m(132), to: m(156), certificate: false },
  { key: "a15", label: "Examen entre 15 et 16 ans", officialPeriod: "Entre quinze et seize ans", from: m(180), to: m(192), certificate: false },
] as const;

/** Les 13 examens des trois premières années, mis en avant (décision E2). */
export const EARLY_EXAM_COUNT = 13;

export const MANDATORY_EXAM_KEYS: readonly string[] = MANDATORY_EXAMS.map((e) => e.key);

export const EXAMS_DISCLAIMER =
  "Calendrier indicatif. Les dates d'examen sont fixées avec votre médecin. Cette application ne remplace pas un avis médical.";

export const EXAMS_PRETERM_NOTE =
  "Pour un enfant né prématurément, le médecin peut adapter les rendez-vous.";

export const EXAMS_SOURCE =
  "Source : arrêté du 26 février 2019 modifié par l'arrêté du 14 novembre 2024 (examens de santé obligatoires de l'enfant).";
