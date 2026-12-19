import { act, renderHook } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { useReminderScheduler } from "@/hooks/useReminderScheduler";
import { reminderFireAt, rescheduleAllReminders } from "@/services/localNotificationService";

jest.mock("expo-notifications", () => ({
  scheduleNotificationAsync: jest.fn(() => Promise.resolve("id")),
  cancelScheduledNotificationAsync: jest.fn(() => Promise.resolve()),
  getAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve([])),
  SchedulableTriggerInputTypes: { DATE: "date", TIME_INTERVAL: "timeInterval" },
}));
jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: jest.fn() }));

const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
const dateOf = (call = 0) => schedule.mock.calls[call][0].trigger.date;
const contentOf = (call = 0) => schedule.mock.calls[call][0].content;
const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-06-15T18:00:00Z"); // 20:00 Paris
const paris = (over = {}) => ({ enabled: true, start: "22:00", end: "07:00", timeZone: "Europe/Paris", ...over });
const thresholds = { repas: 3, pompages: 0, changes: 0, vitamines: 0 };
const ago = (h: number) => new Date(Date.now() - h * HOUR_MS);

describe("reminderFireAt : heure du rappel (mêmes règles que le serveur)", () => {
  it("dernier événement + seuil, hors heures calmes", () => {
    expect(reminderFireAt(3, NOW - 2 * HOUR_MS, paris(), NOW)).toBe(NOW + 1 * HOUR_MS); // 21:00
  });

  it("tombe dans les heures calmes : décalé à leur fin", () => {
    // 19:00 + 3 h = 22:00 pile, début de la plage -> 07:00 le lendemain.
    expect(reminderFireAt(3, NOW - 1 * HOUR_MS, paris(), NOW)).toBe(Date.parse("2026-06-16T05:00:00Z"));
  });

  it("heures calmes désactivées : heure inchangée", () => {
    expect(reminderFireAt(3, NOW - 1 * HOUR_MS, paris({ enabled: false }), NOW)).toBe(NOW + 2 * HOUR_MS);
  });

  it("heures calmes absentes : défaut 22:00-07:00 (comme le serveur)", () => {
    expect(reminderFireAt(3, NOW - 1 * HOUR_MS, undefined, NOW)).toBe(Date.parse("2026-06-16T05:00:00Z"));
  });

  it("aucun événement connu : pas de rappel (plus de « maintenant + seuil »)", () => {
    expect(reminderFireAt(3, null, paris(), NOW)).toBeNull();
    expect(reminderFireAt(3, undefined, paris(), NOW)).toBeNull();
  });

  it("seuil nul, absent ou invalide : pas de rappel", () => {
    expect(reminderFireAt(0, NOW, paris(), NOW)).toBeNull();
    expect(reminderFireAt(undefined, NOW, paris(), NOW)).toBeNull();
    expect(reminderFireAt(Number.NaN, NOW, paris(), NOW)).toBeNull();
    expect(reminderFireAt(3, Number.NaN, paris(), NOW)).toBeNull();
  });

  it("heure déjà passée : pas de rappel local (plus de rappel à chaque ouverture)", () => {
    expect(reminderFireAt(3, NOW - 5 * HOUR_MS, paris({ enabled: false }), NOW)).toBeNull();
  });

  it("passée mais reportée par les heures calmes : sonne à leur fin", () => {
    const midnight = Date.parse("2026-06-15T22:00:00Z"); // 00:00 Paris
    // 20:00 + 3 h = 23:00, dans la plage -> 07:00, encore à venir.
    expect(reminderFireAt(3, midnight - 4 * HOUR_MS, paris(), midnight)).toBe(Date.parse("2026-06-16T05:00:00Z"));
  });

  it("événement daté dans le futur (horloge décalée) : jamais après maintenant + seuil", () => {
    expect(reminderFireAt(1, NOW + 5 * HOUR_MS, paris({ enabled: false }), NOW)).toBe(NOW + 1 * HOUR_MS);
  });

  it("même données, même heure : le calcul ne dépend pas de l'instant du calcul", () => {
    const last = NOW - 2 * HOUR_MS;
    expect(reminderFireAt(3, last, paris(), NOW)).toBe(reminderFireAt(3, last, paris(), NOW + 30_000));
  });
});

describe("rescheduleAllReminders : contenu et déclencheur", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => jest.useRealTimers());

  it("planifie à une heure précise (déclencheur DATE)", async () => {
    await rescheduleAllReminders("c", thresholds, { repas: ago(2) }, paris());
    expect(schedule.mock.calls[0][0].trigger).toEqual({ type: "date", date: NOW + 1 * HOUR_MS });
  });

  it("jamais de prénom sur l'écran verrouillé (E6)", async () => {
    await rescheduleAllReminders("c", thresholds, { repas: ago(2) }, paris());
    expect(contentOf().title).toBe("Rappel repas");
    expect(contentOf().body).toBe("Plus de 3h depuis le dernier repas");
    expect(contentOf().data).toMatchObject({ childId: "c" });
  });

  it("aucun événement : annule le rappel au lieu d'en programmer un", async () => {
    await rescheduleAllReminders("c", thresholds, { repas: null }, paris());
    expect(schedule).not.toHaveBeenCalled();
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith("reminder-c-repas");
  });
});

describe("useReminderScheduler", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => jest.useRealTimers());

  const prefs = (quietHours: ReturnType<typeof paris>, over = {}) => ({ enabled: true, thresholds, quietHours, ...over });
  const last = (repas: number | null) => ({ repas, pompages: null, changes: null, vitamines: null });
  const flush = () => act(async () => {});

  it("passe les heures calmes au planificateur", async () => {
    renderHook(() => useReminderScheduler("c", prefs(paris()), last(NOW - HOUR_MS), "c"));
    await flush();
    expect(dateOf()).toBe(Date.parse("2026-06-16T05:00:00Z"));
  });

  it("replanifie quand les heures calmes changent", async () => {
    const { rerender } = renderHook(
      ({ qh }: { qh: ReturnType<typeof paris> }) => useReminderScheduler("c", prefs(qh), last(NOW - HOUR_MS), "c"),
      { initialProps: { qh: paris() } },
    );
    await flush();
    expect(schedule).toHaveBeenCalledTimes(1);
    rerender({ qh: paris({ enabled: false }) });
    await flush();
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(dateOf(1)).toBe(NOW + 2 * HOUR_MS);
    rerender({ qh: paris({ enabled: false, timeZone: "America/Montreal" }) });
    await flush();
    expect(schedule).toHaveBeenCalledTimes(3);
  });
});
