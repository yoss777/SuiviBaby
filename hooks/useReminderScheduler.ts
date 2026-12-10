// hooks/useReminderScheduler.ts
// Re-planifie les notifications locales de rappel quand :
// - les préférences changent (enabled, thresholds, heures calmes)
// - un nouvel événement est créé (todayStats changent)
// - l'enfant actif change
//
// Ne fait rien tant que les statistiques de l'enfant actif ne sont pas
// calculées (`ready`) : avant, le premier passage, fait avec des statistiques
// encore vides, prenait « pas encore chargé » pour « aucun événement ».

import { useEffect } from "react";
import type { ReminderKey, ReminderPreferences } from "@/services/userPreferencesService";
import {
  cancelAllReminders,
  rescheduleAllReminders,
} from "@/services/localNotificationService";
import { captureServiceError } from "@/utils/errorReporting";

type LastTimestamps = Record<ReminderKey, number | null>;

const max = (...vals: (number | undefined | null)[]) =>
  vals.reduce<number | null>((best, v) => {
    if (typeof v !== "number" || !Number.isFinite(v)) return best;
    return best === null || v > best ? v : best;
  }, null);

/**
 * Dernier événement de chaque catégorie de rappel, tous jours confondus
 * (lastAbsoluteTimestamp) et pas seulement aujourd'hui : sinon, après minuit,
 * une catégorie sans événement du jour passait pour « jamais faite ».
 */
export function extractLastTimestamps(todayStats: any): LastTimestamps {
  return {
    repas: max(
      todayStats?.meals?.biberons?.lastTimestamp,
      todayStats?.meals?.seins?.lastTimestamp,
      todayStats?.meals?.solides?.lastTimestamp,
      todayStats?.meals?.lastAbsoluteTimestamp,
    ),
    pompages: max(
      todayStats?.pompages?.lastTimestamp,
      todayStats?.pompages?.lastAbsoluteTimestamp,
    ),
    changes: max(
      todayStats?.mictions?.lastTimestamp,
      todayStats?.mictions?.lastAbsoluteTimestamp,
      todayStats?.selles?.lastTimestamp,
      todayStats?.selles?.lastAbsoluteTimestamp,
    ),
    vitamines: max(
      todayStats?.vitamines?.lastTimestamp,
      todayStats?.vitamines?.lastAbsoluteTimestamp,
    ),
  };
}

/**
 * Hook qui re-planifie les notifications locales de rappel
 * dès que les préférences ou les timestamps changent.
 *
 * @param childId     ID de l'enfant actif (null si aucun)
 * @param prefs       Préférences de rappel (enabled + thresholds)
 * @param todayStats  Données du dashboard (contient lastTimestamp par type)
 * @param ready       true quand todayStats est calculé pour cet enfant
 */
export function useReminderScheduler(
  childId: string | null | undefined,
  prefs: ReminderPreferences,
  todayStats: any,
  ready: boolean,
) {
  const ts = extractLastTimestamps(todayStats);

  useEffect(() => {
    if (!childId || !ready) return;

    if (!prefs.enabled) {
      cancelAllReminders().catch((e) =>
        captureServiceError(e, { service: "localReminders", operation: "cancelAllDisabled" }),
      );
      return;
    }

    const lastDates: Record<ReminderKey, Date | null> = {
      repas: ts.repas !== null ? new Date(ts.repas) : null,
      pompages: ts.pompages !== null ? new Date(ts.pompages) : null,
      changes: ts.changes !== null ? new Date(ts.changes) : null,
      vitamines: ts.vitamines !== null ? new Date(ts.vitamines) : null,
    };

    // La file du service ordonne les passages : seul le dernier écrit.
    rescheduleAllReminders(childId, prefs.thresholds, lastDates, prefs.quietHours).catch((e) =>
      captureServiceError(e, { service: "localReminders", operation: "reschedule" }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dépendances primitives volontaires
  }, [
    childId,
    ready,
    prefs.enabled,
    prefs.thresholds.repas,
    prefs.thresholds.pompages,
    prefs.thresholds.changes,
    prefs.thresholds.vitamines,
    // Heures calmes : tout changement replanifie (décalage des rappels)
    prefs.quietHours?.enabled,
    prefs.quietHours?.start,
    prefs.quietHours?.end,
    prefs.quietHours?.timeZone,
    ts.repas,
    ts.pompages,
    ts.changes,
    ts.vitamines,
  ]);
}
