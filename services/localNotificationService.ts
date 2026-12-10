// services/localNotificationService.ts
// Planifie/annule des notifications locales de rappel
// basées sur les thresholds utilisateur (repas, pompages, changes, vitamines).

import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { ReminderKey } from "./userPreferencesService";
import { DIAPER_DOMAIN_EVENT_TYPES } from "./eventTypeSupport";
import { nextQuietHoursEnd, type QuietHours } from "@/utils/quietHours";
import { captureServiceError } from "@/utils/errorReporting";
import { reportNotificationPermission } from "@/services/notificationPermissionStore";

// ============================================
// CONSTANTS
// ============================================

/** Mapping catégorie → types d'événements couverts */
export const REMINDER_EVENT_TYPES: Record<ReminderKey, string[]> = {
  repas: ["biberon", "tetee", "solide"],
  pompages: ["pompage"],
  // The modern product tracks diapers through `miction` / `selle`, but
  // reminder rescheduling still accepts legacy `couche` entries for
  // historical compatibility.
  changes: DIAPER_DOMAIN_EVENT_TYPES,
  vitamines: ["vitamine"],
};

/** Reverse mapping : type d'événement → catégorie de rappel */
export const EVENT_TYPE_TO_REMINDER: Record<string, ReminderKey> = {};
for (const [category, types] of Object.entries(REMINDER_EVENT_TYPES)) {
  for (const t of types) {
    EVENT_TYPE_TO_REMINDER[t] = category as ReminderKey;
  }
}

/** Labels humains pour les messages de notification */
const CATEGORY_LABELS: Record<ReminderKey, string> = {
  repas: "repas",
  pompages: "pompage",
  changes: "change",
  vitamines: "vitamine",
};

// Préfixe pour les identifiants de notification (permet de les annuler)
const NOTIF_ID_PREFIX = "reminder";

// ============================================
// SETUP
// ============================================

/**
 * Configure le handler global de notifications.
 * À appeler une seule fois au démarrage de l'app (_layout.tsx).
 */
export function setupNotificationHandler() {
  Notifications.setNotificationHandler({
    // Message de données du widget (« w1 », iPhone en notification
    // silencieuse) : jamais affiché, même app ouverte.
    handleNotification: async (notification) => {
      const widgetData = (notification.request.content.data as { t?: string } | undefined)?.t === "w1";
      return {
        shouldShowAlert: !widgetData,
        shouldPlaySound: !widgetData,
        shouldSetBadge: false,
        shouldShowBanner: !widgetData,
        shouldShowList: !widgetData,
      };
    },
  });
}

/**
 * Demande la permission de notifications si pas encore fait.
 * Retourne true si autorisé.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS === "web") return false;

  const { status: existingStatus } =
    await Notifications.getPermissionsAsync();
  reportNotificationPermission(existingStatus);
  if (existingStatus === "granted") return true;

  const { status } = await Notifications.requestPermissionsAsync();
  reportNotificationPermission(status);
  return status === "granted";
}

// ============================================
// SCHEDULE / CANCEL
// ============================================

const CATEGORIES: ReminderKey[] = ["repas", "pompages", "changes", "vitamines"];

/**
 * Construit l'identifiant unique d'une notification de rappel.
 * Format: reminder-{childId}-{category}
 */
function buildNotifId(childId: string, category: ReminderKey): string {
  return `${NOTIF_ID_PREFIX}-${childId}-${category}`;
}

/**
 * Contenu d'un rappel de suivi. Jamais de prénom : il est visible sur l'écran
 * verrouillé (décision E6). L'enfant est dans `data` (toucher = bon enfant).
 */
export function reminderContent(childId: string, category: ReminderKey, hours: number) {
  const label = CATEGORY_LABELS[category];
  return {
    title: `Rappel ${label}`,
    body: `Plus de ${hours}h depuis le dernier ${label}`,
    sound: "default" as const,
    data: { type: "reminder", category, childId, route: "/baby/home" },
  };
}

/**
 * Heure (ms) à laquelle le rappel d'une catégorie doit sonner, ou null s'il
 * n'en faut pas. Mêmes règles que le serveur (functions/src/notifications/reminders.js) :
 * - seuil absent ou nul : pas de rappel ;
 * - aucun événement connu : pas de rappel (avant : « maintenant + seuil »,
 *   repoussé à chaque ouverture de l'app) ;
 * - dernier événement + seuil, décalé à la fin des heures calmes s'il y tombe ;
 * - heure déjà passée : pas de rappel local. Il a déjà sonné si ce téléphone
 *   connaissait l'événement, sinon le serveur le renvoie (avant : un rappel
 *   une minute après chaque ouverture de l'app tant que rien n'était saisi).
 * Fonction pure : deux calculs sur les mêmes données donnent la même heure.
 */
export function reminderFireAt(
  thresholdHours: number | null | undefined,
  lastEventMs: number | null | undefined,
  quietHours: unknown,
  nowMs: number,
): number | null {
  if (typeof thresholdHours !== "number" || !Number.isFinite(thresholdHours) || thresholdHours <= 0) return null;
  if (typeof lastEventMs !== "number" || !Number.isFinite(lastEventMs)) return null;
  // Horloge décalée (événement « dans le futur ») : jamais plus tard que maintenant + seuil.
  const anchor = Math.min(lastEventMs, nowMs);
  const fireAt = nextQuietHoursEnd(quietHours, anchor + thresholdHours * 3_600_000);
  return fireAt > nowMs ? fireAt : null;
}

// --- File d'écriture -------------------------------------------------------
// Toutes les écritures de rappels passent l'une après l'autre. Avant, deux
// replanifications lancées coup sur coup (statistiques vides puis réelles à
// l'ouverture de l'accueil) se croisaient : la plus ancienne finissait en
// dernier et écrasait la bonne (même identifiant). Chaque demande reçoit un
// numéro ; une demande dépassée par une plus récente n'écrit plus rien.
let queue: Promise<void> = Promise.resolve();
let generation = 0;

function enqueue(job: (isStale: () => boolean) => Promise<void>): Promise<void> {
  const mine = ++generation;
  const isStale = () => generation !== mine;
  const run = queue.then(() => (isStale() ? undefined : job(isStale)));
  queue = run.catch(() => {});
  return run;
}

function reportReminderError(error: unknown, operation: string, category?: ReminderKey) {
  // Jamais l'identifiant de l'enfant dans Sentry.
  captureServiceError(error, {
    service: "localReminders",
    operation,
    ...(category ? { extra: { category } } : {}),
  });
}

async function cancelIds(ids: string[], operation: string): Promise<void> {
  const results = await Promise.allSettled(
    ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)),
  );
  results.forEach((r) => {
    if (r.status === "rejected") reportReminderError(r.reason, operation);
  });
}

async function scheduledReminderIds(): Promise<string[]> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  return scheduled
    .map((n) => n.identifier)
    .filter((id) => id.startsWith(`${NOTIF_ID_PREFIX}-`));
}

/**
 * Annule toutes les notifications de rappel d'un enfant.
 */
export function cancelAllRemindersForChild(childId: string): Promise<void> {
  return enqueue(() =>
    cancelIds(CATEGORIES.map((cat) => buildNotifId(childId, cat)), "cancelChild"),
  );
}

/**
 * Annule toutes les notifications de rappel (tous enfants).
 * Déconnexion, retrait du consentement, rappels désactivés. Passe par la file :
 * une replanification encore en attente ne peut plus les recréer ensuite.
 */
export function cancelAllReminders(): Promise<void> {
  return enqueue(async () => {
    await cancelIds(await scheduledReminderIds(), "cancelAll");
  });
}

/**
 * Re-planifie les rappels de l'enfant actif à partir du dernier événement de
 * chaque catégorie. Seul l'enfant actif a des rappels locaux : ceux des autres
 * enfants (changement d'enfant, enfant supprimé ou devenu inaccessible) sont
 * annulés au passage.
 *
 * Pas d'annulation avant d'écrire : planifier avec le même identifiant
 * remplace l'ancien rappel en une seule opération.
 *
 * @param childId       ID de l'enfant actif
 * @param thresholds    Record<ReminderKey, number> (heures)
 * @param lastEventDates  Map catégorie → date du dernier événement (ou null)
 * @param quietHours    Heures calmes (absentes = défaut 22:00-07:00, comme le serveur)
 */
export function rescheduleAllReminders(
  childId: string,
  thresholds: Record<ReminderKey, number>,
  lastEventDates: Partial<Record<ReminderKey, Date | null>>,
  quietHours?: QuietHours,
): Promise<void> {
  return enqueue(async (isStale) => {
    const nowMs = Date.now();
    const ownIds = new Set(CATEGORIES.map((cat) => buildNotifId(childId, cat)));

    let others: string[] = [];
    try {
      others = (await scheduledReminderIds()).filter((id) => !ownIds.has(id));
    } catch (e) {
      reportReminderError(e, "listScheduled");
    }
    if (isStale()) return;
    if (others.length > 0) await cancelIds(others, "cancelOtherChildren");

    const results = await Promise.allSettled(
      CATEGORIES.map(async (cat) => {
        if (isStale()) return;
        const threshold = thresholds[cat];
        const fireAt = reminderFireAt(threshold, lastEventDates[cat]?.getTime(), quietHours, nowMs);
        const identifier = buildNotifId(childId, cat);
        if (fireAt === null) {
          await Notifications.cancelScheduledNotificationAsync(identifier);
          return;
        }
        await Notifications.scheduleNotificationAsync({
          identifier,
          content: reminderContent(childId, cat, threshold),
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: fireAt,
          },
        });
      }),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected") reportReminderError(r.reason, "reschedule", CATEGORIES[i]);
    });
  });
}
