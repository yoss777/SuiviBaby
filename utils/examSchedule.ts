// utils/examSchedule.ts
//
// Calcul PUR du calendrier des examens obligatoires d'un enfant (cadrage :
// docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md). Jours locaux entiers, jamais
// des tranches de 24 h. Aucun statut négatif : une période passée sans date
// notée est « non notée », jamais « en retard ».

import { MANDATORY_EXAMS, type ExamAge, type MandatoryExam } from "@/constants/mandatoryExams";

export type ExamStatus = "done" | "hidden" | "current" | "upcoming" | "notNoted";

export interface ExamRecord {
  /** Date à laquelle l'examen a eu lieu (notée par un parent). */
  doneAt?: Date | null;
  /** Examen masqué par le parent (« Masquer »). */
  hidden?: boolean;
}

export interface ScheduledExam extends MandatoryExam {
  /** Début de la période (jour local, 00:00). */
  periodFrom: Date;
  /** Fin de la période (jour local, 23:59:59.999). */
  periodTo: Date;
  status: ExamStatus;
  doneAt: Date | null;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
const daysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

/** Même jour du mois que la naissance, `months` plus tard, borné à la fin du mois. */
export function addMonthsClamped(birth: Date, months: number): Date {
  const target = new Date(birth.getFullYear(), birth.getMonth() + months, 1);
  const day = Math.min(birth.getDate(), daysInMonth(target.getFullYear(), target.getMonth()));
  return new Date(target.getFullYear(), target.getMonth(), day);
}

export function dateAtAge(birth: Date, age: ExamAge): Date {
  if ("days" in age) {
    const d = startOfDay(birth);
    d.setDate(d.getDate() + age.days); // jour calendaire
    return d;
  }
  return addMonthsClamped(startOfDay(birth), age.months);
}

/** Calendrier des 20 examens pour une date de naissance et les examens notés. */
export function computeExamSchedule(
  birth: Date,
  records: Record<string, ExamRecord | undefined>,
  now: Date,
): ScheduledExam[] {
  const today = startOfDay(now);
  return MANDATORY_EXAMS.map((exam) => {
    const periodFrom = dateAtAge(birth, exam.from);
    // « au cours du Ne mois » finit la veille de l'anniversaire de N mois.
    const toDate = dateAtAge(birth, exam.to);
    const periodTo = endOfDay("days" in exam.to ? toDate : new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() - 1));
    const record = records[exam.key];
    const doneAt = record?.doneAt instanceof Date && !Number.isNaN(record.doneAt.getTime()) ? record.doneAt : null;
    let status: ExamStatus;
    if (doneAt) status = "done";
    else if (record?.hidden) status = "hidden";
    else if (today < periodFrom) status = "upcoming";
    else if (today <= periodTo) status = "current";
    else status = "notNoted";
    return { ...exam, periodFrom, periodTo, status, doneAt };
  });
}

/** Prochain examen à préparer : période en cours, sinon le prochain à venir. */
export function nextExam(schedule: ScheduledExam[]): ScheduledExam | null {
  return schedule.find((e) => e.status === "current") ?? schedule.find((e) => e.status === "upcoming") ?? null;
}

/** Carte d'accueil : de 7 jours avant le début de la période jusqu'à sa fin. */
export const HOME_CARD_LEAD_DAYS = 7;

export function examForHomeCard(schedule: ScheduledExam[], now: Date): ScheduledExam | null {
  const next = nextExam(schedule);
  if (!next) return null;
  const showFrom = startOfDay(next.periodFrom);
  showFrom.setDate(showFrom.getDate() - HOME_CARD_LEAD_DAYS);
  return startOfDay(now) >= showFrom && now <= next.periodTo ? next : null;
}

/** Date du dernier examen noté (pour la période du rapport), ou null. */
export function lastExamDoneAt(schedule: ScheduledExam[], now: Date): Date | null {
  const past = schedule
    .map((e) => e.doneAt)
    .filter((d): d is Date => !!d && d.getTime() <= now.getTime())
    .sort((a, b) => b.getTime() - a.getTime());
  return past[0] ?? null;
}

/** Rappel : 3 jours avant le début de la période, à 10 h (heure locale). */
export const REMINDER_LEAD_DAYS = 3;
export const REMINDER_HOUR = 10;

export function examReminderDate(exam: ScheduledExam, now: Date): Date | null {
  if (exam.status !== "upcoming") return null;
  const at = startOfDay(exam.periodFrom);
  at.setDate(at.getDate() - REMINDER_LEAD_DAYS);
  at.setHours(REMINDER_HOUR, 0, 0, 0);
  return at.getTime() > now.getTime() ? at : null;
}
