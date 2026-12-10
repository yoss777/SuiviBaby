// hooks/useReminderScheduler.ts
// Re-planifie les notifications locales de rappel quand :
// - les préférences changent (enabled, thresholds, heures calmes)
// - le dernier événement d'une catégorie change
// - l'enfant actif change
//
// Les heures des derniers événements viennent de la réponse du serveur
// (écouteur de l'accueil, depuis hier 0 h), jamais des statistiques affichées :
// celles-ci partent vides puis passent par le cache du jour, et « pas encore
// chargé » était pris pour « aucun événement » (rappel à ouverture + seuil).

import { useEffect } from "react";
import type { ReminderKey, ReminderPreferences } from "@/services/userPreferencesService";
import {
  cancelAllReminders,
  EVENT_TYPE_TO_REMINDER,
  rescheduleAllReminders,
} from "@/services/localNotificationService";
import { toDate } from "@/utils/date";
import { captureServiceError } from "@/utils/errorReporting";

export type LastTimestamps = Record<ReminderKey, number | null>;

/** Dernier événement (ms) de chaque catégorie de rappel dans une liste d'événements. */
export function lastReminderTimestamps(
  events: readonly { type?: unknown; date?: unknown }[],
): LastTimestamps {
  const last: LastTimestamps = { repas: null, pompages: null, changes: null, vitamines: null };
  for (const event of events) {
    const cat = typeof event.type === "string" ? EVENT_TYPE_TO_REMINDER[event.type] : undefined;
    if (!cat) continue;
    const ms = toDate(event.date).getTime();
    if (!Number.isFinite(ms)) continue;
    const prev = last[cat];
    if (prev === null || ms > prev) last[cat] = ms;
  }
  return last;
}

const toDateOrNull = (ms: number | null) => (ms !== null ? new Date(ms) : null);

/**
 * @param childId     ID de l'enfant actif (null si aucun)
 * @param prefs       Préférences de rappel (enabled + thresholds + heures calmes)
 * @param last        Derniers événements de cet enfant selon le serveur ;
 *                    null tant qu'ils ne sont pas connus (rien n'est écrit)
 * @param accessibleChildIds  Enfants accessibles (clé triée « a,b,c ») : les
 *                    rappels des autres sont annulés ; vide = on n'y touche pas
 */
export function useReminderScheduler(
  childId: string | null | undefined,
  prefs: ReminderPreferences,
  last: LastTimestamps | null,
  accessibleChildIds: string,
) {
  const { enabled, thresholds, quietHours } = prefs;
  const { repas: tRepas, pompages: tPompages, changes: tChanges, vitamines: tVitamines } = thresholds;
  const qhEnabled = quietHours?.enabled;
  const qhStart = quietHours?.start;
  const qhEnd = quietHours?.end;
  const qhTimeZone = quietHours?.timeZone;
  const known = last !== null;
  const lRepas = last?.repas ?? null;
  const lPompages = last?.pompages ?? null;
  const lChanges = last?.changes ?? null;
  const lVitamines = last?.vitamines ?? null;

  useEffect(() => {
    if (!childId) return;

    // Rappels coupés : tout est annulé, sans attendre les données.
    if (!enabled) {
      cancelAllReminders().catch((e) =>
        captureServiceError(e, { service: "localReminders", operation: "cancelAllDisabled" }),
      );
      return;
    }
    if (!known) return;

    const quiet =
      qhEnabled === undefined && qhStart === undefined && qhEnd === undefined && qhTimeZone === undefined
        ? undefined
        : { enabled: qhEnabled, start: qhStart, end: qhEnd, timeZone: qhTimeZone };

    // La file du service ordonne les passages : seul le dernier écrit.
    rescheduleAllReminders(
      childId,
      { repas: tRepas, pompages: tPompages, changes: tChanges, vitamines: tVitamines },
      {
        repas: toDateOrNull(lRepas),
        pompages: toDateOrNull(lPompages),
        changes: toDateOrNull(lChanges),
        vitamines: toDateOrNull(lVitamines),
      },
      quiet as ReminderPreferences["quietHours"],
      // Liste encore vide (chargement) : ne touche pas aux autres enfants.
      accessibleChildIds ? accessibleChildIds.split(",") : undefined,
    ).catch((e) => captureServiceError(e, { service: "localReminders", operation: "reschedule" }));
  }, [
    childId,
    enabled,
    tRepas,
    tPompages,
    tChanges,
    tVitamines,
    qhEnabled,
    qhStart,
    qhEnd,
    qhTimeZone,
    known,
    lRepas,
    lPompages,
    lChanges,
    lVitamines,
    accessibleChildIds,
  ]);
}
