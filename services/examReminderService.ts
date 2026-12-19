// services/examReminderService.ts
//
// Rappel local du calendrier des examens (CALENDRIER_EXAMENS_CADRAGE.md, E4) :
// 3 jours avant le début de la période, à 10 h, sans prénom sur l'écran
// verrouillé. Une seule notification par enfant (prochain examen seulement :
// iOS limite à 64 notifications planifiées). Identifiant « exam-… », distinct du
// préfixe « reminder » des rappels de suivi : chacun gère les siens.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import type { ScheduledExam } from "@/utils/examSchedule";
import { examReminderDate } from "@/utils/examSchedule";
import { secondsAfterQuietHours, type QuietHours } from "@/utils/quietHours";

export const EXAM_NOTIF_PREFIX = "exam-";

const examNotifId = (childId: string) => `${EXAM_NOTIF_PREFIX}${childId}`;

/** Texte du rappel : jamais de prénom ni de vocabulaire d'urgence. */
export function examReminderContent(exam: Pick<ScheduledExam, "label">) {
  return {
    title: "Examen de santé",
    // Tous les libellés commencent par « Examen » : « L’examen du 2e mois approche. »
    body: `L’${exam.label.charAt(0).toLowerCase()}${exam.label.slice(1)} approche. Vous pouvez préparer la visite.`,
  };
}

/** Prochain examen à rappeler (le premier « à venir » dont le rappel est futur). */
export function examToRemind(schedule: ScheduledExam[], now: Date): { exam: ScheduledExam; at: Date } | null {
  for (const exam of schedule) {
    if (exam.status !== "upcoming") continue;
    const at = examReminderDate(exam, now);
    if (at) return { exam, at };
  }
  return null;
}

/**
 * Annule le rappel de l'enfant. Annuler un rappel absent ne fait rien ; une
 * vraie erreur est levée : l'appelant la signale et l'enfant n'est pas marqué
 * « fait » (un rappel resté planifié ne doit pas passer inaperçu).
 */
export async function cancelExamReminder(childId: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(examNotifId(childId));
}

/**
 * Annule tous les rappels d'examen (déconnexion, consentement retiré, réglage
 * coupé). Tente chaque annulation, puis lève une erreur si l'une a échoué :
 * l'appelant la signale (un rappel resté planifié ne doit pas passer inaperçu).
 */
export async function cancelAllExamReminders(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const results = await Promise.allSettled(
    scheduled
      .filter((n) => n.identifier.startsWith(EXAM_NOTIF_PREFIX))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) throw new Error(`${failed} rappel(s) d'examen non annulé(s)`);
}

// Une synchronisation à la fois par enfant : sans cela, une synchronisation
// « activé » en attente de l'autorisation pourrait planifier après une
// synchronisation « désactivé » plus récente.
const pending = new Map<string, Promise<void>>();

/**
 * Remplace le rappel de l'enfant par celui du prochain examen. Ne demande
 * jamais l'autorisation (elle se demande depuis la carte d'accueil) : sans
 * autorisation, rien n'est planifié. Les appels pour un même enfant sont
 * exécutés dans l'ordre ; le dernier fait foi.
 */
export function syncExamReminder(
  childId: string,
  schedule: ScheduledExam[],
  enabled: boolean,
  quietHours?: QuietHours,
  now: Date = new Date(),
): Promise<void> {
  if (Platform.OS === "web") return Promise.resolve();
  const previous = pending.get(childId) ?? Promise.resolve();
  const run = previous
    .catch(() => {})
    .then(() => applyExamReminder(childId, schedule, enabled, quietHours, now));
  pending.set(childId, run);
  void run.finally(() => {
    if (pending.get(childId) === run) pending.delete(childId);
  }).catch(() => {});
  return run;
}

async function applyExamReminder(
  childId: string,
  schedule: ScheduledExam[],
  enabled: boolean,
  quietHours: QuietHours | undefined,
  now: Date,
): Promise<void> {
  // Désactivé : l'annulation est tout le travail, son échec remonte tel quel.
  if (!enabled) return cancelExamReminder(childId);
  // Activé : une annulation ratée n'empêche pas de planifier (même identifiant,
  // la nouvelle notification remplace l'ancienne) ; l'erreur remonte ensuite
  // pour que l'enfant ne soit pas marqué « fait » (revue du 08/12, P1 24).
  let cancelError: unknown = null;
  await cancelExamReminder(childId).catch((e: unknown) => {
    cancelError = e;
  });
  await scheduleExamReminder(childId, schedule, quietHours, now);
  if (cancelError) throw cancelError;
}

async function scheduleExamReminder(
  childId: string,
  schedule: ScheduledExam[],
  quietHours: QuietHours | undefined,
  now: Date,
): Promise<void> {
  const target = examToRemind(schedule, now);
  if (!target) return;
  const { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") return;
  const seconds = Math.max(60, Math.round((target.at.getTime() - now.getTime()) / 1000));
  await Notifications.scheduleNotificationAsync({
    identifier: examNotifId(childId),
    content: {
      ...examReminderContent(target.exam),
      sound: "default",
      data: { type: "exam", childId, examKey: target.exam.key, route: `/settings/exams?childId=${encodeURIComponent(childId)}` },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: secondsAfterQuietHours(seconds, quietHours, now.getTime()),
      repeats: false,
    },
  });
}

/** Annule les rappels des enfants qui ne sont plus dans la liste (suppression, accès retiré). */
export async function pruneExamReminders(keepChildIds: string[]): Promise<void> {
  if (Platform.OS === "web") return;
  const keep = new Set(keepChildIds.map(examNotifId));
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const results = await Promise.allSettled(
    scheduled
      .filter((n) => n.identifier.startsWith(EXAM_NOTIF_PREFIX) && !keep.has(n.identifier))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) throw new Error(`${failed} rappel(s) d'examen orphelin(s) non annulé(s)`);
}
