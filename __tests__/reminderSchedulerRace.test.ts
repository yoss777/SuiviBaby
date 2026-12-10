// Rappels locaux : course entre deux replanifications (incident du 09/12).
// À l'ouverture de l'accueil, un passage avec des statistiques vides et un
// passage avec les vraies se croisaient ; le plus ancien finissait en dernier
// et écrasait le bon rappel (même identifiant) : rappel à « ouverture + seuil ».
//
// Le faux expo-notifications tient l'état de l'OS (identifiant -> demande) et
// n'applique chaque opération qu'à sa résolution, dans l'ordre choisi par le test.

import { act, renderHook } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { useReminderScheduler } from "@/hooks/useReminderScheduler";
import {
  cancelAllReminders,
  cancelAllRemindersForChild,
  rescheduleAllReminders,
} from "@/services/localNotificationService";
import { captureServiceError } from "@/utils/errorReporting";

jest.mock("expo-notifications", () => ({
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: "date", TIME_INTERVAL: "timeInterval" },
}));
jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: jest.fn() }));

const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
const cancel = Notifications.cancelScheduledNotificationAsync as jest.Mock;
const getAll = Notifications.getAllScheduledNotificationsAsync as jest.Mock;

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-06-15T10:00:00Z"); // 12:00 Paris, hors heures calmes
const QH = { enabled: false, start: "22:00", end: "07:00", timeZone: "Europe/Paris" };
const thresholds = { repas: 4, pompages: 0, changes: 4, vitamines: 0 };

/** État de l'OS : identifiant -> demande planifiée. */
const os = new Map<string, any>();
type Pending = { op: string; id: string; resolve: () => void };
let pending: Pending[] = [];
let manual = false;

function gate(op: string, id: string, apply: () => void): Promise<void> {
  if (!manual) {
    apply();
    return Promise.resolve();
  }
  return new Promise((res) => pending.push({ op, id, resolve: () => { apply(); res(); } }));
}

const flush = () => act(async () => {});
async function releaseAll() {
  // Résout dans l'ordre d'arrivée jusqu'à épuisement (nouvelles opérations comprises).
  await flush();
  for (let i = 0; i < 50 && pending.length; i++) {
    const p = pending.shift()!;
    p.resolve();
    await flush();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW });
  os.clear();
  pending = [];
  manual = false;
  schedule.mockImplementation((req) => gate("schedule", req.identifier, () => os.set(req.identifier, req)));
  cancel.mockImplementation((id) => gate("cancel", id, () => os.delete(id)));
  getAll.mockImplementation(() => gate("getAll", "*", () => {}).then(() => [...os.values()]));
});
afterEach(() => jest.useRealTimers());

/** Heure effective du rappel, quel que soit le déclencheur (DATE ou délai). */
const fireAt = (id: string) => {
  const t = os.get(id)?.trigger;
  if (!t) return undefined;
  return t.date ?? (typeof t.seconds === "number" ? NOW + t.seconds * 1000 : undefined);
};

describe("service : file d'écriture", () => {
  it("deux passages lancés coup sur coup : seul le plus récent écrit", async () => {
    manual = true;
    const a = rescheduleAllReminders("c", thresholds, { repas: null, changes: null }, QH);
    const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS), changes: new Date(NOW - 2 * HOUR_MS) }, QH);
    await releaseAll();
    await Promise.all([a, b]);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
    expect(fireAt("reminder-c-changes")).toBe(NOW + 2 * HOUR_MS);
  });

  it("un passage dépassé pendant son attente n'écrit plus rien", async () => {
    manual = true;
    const a = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - 3 * HOUR_MS) }, QH);
    await flush();
    expect(pending.map((p) => p.op)).toEqual(["getAll"]); // a a démarré
    const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    await releaseAll();
    await Promise.all([a, b]);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
  });

  it("planifier n'annule pas d'abord (le même identifiant remplace)", async () => {
    os.set("reminder-c-repas", { identifier: "reminder-c-repas", trigger: { date: 1 } });
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS), changes: new Date(NOW - HOUR_MS) }, QH);
    expect(cancel).not.toHaveBeenCalledWith("reminder-c-repas");
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
  });

  it("seul l'enfant actif garde des rappels : ceux des autres sont annulés", async () => {
    os.set("reminder-old-repas", { identifier: "reminder-old-repas" });
    os.set("exam-old", { identifier: "exam-old" });
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(os.has("reminder-old-repas")).toBe(false);
    expect(os.has("exam-old")).toBe(true); // rappels d'examen intouchés
    expect(os.has("reminder-c-repas")).toBe(true);
  });

  it("déconnexion pendant un passage en attente : aucun rappel ne survit", async () => {
    manual = true;
    const a = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    const b = cancelAllReminders();
    await releaseAll();
    await Promise.all([a, b]);
    expect([...os.keys()].filter((k) => k.startsWith("reminder-"))).toEqual([]);
  });

  it("annulation d'un enfant puis replanification : la dernière demande gagne", async () => {
    manual = true;
    const a = cancelAllRemindersForChild("c");
    const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    await releaseAll();
    await Promise.all([a, b]);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
  });

  it("une erreur native est signalée sans bloquer les passages suivants", async () => {
    schedule.mockImplementationOnce(() => Promise.reject(new Error("boom")));
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(captureServiceError).toHaveBeenCalledWith(expect.any(Error), {
      service: "localReminders",
      operation: "reschedule",
      extra: { category: "repas" },
    });
    // Jamais l'identifiant de l'enfant dans Sentry.
    expect(JSON.stringify((captureServiceError as jest.Mock).mock.calls)).not.toContain('"c"');
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
  });
});

describe("hook : attend les statistiques de l'enfant actif", () => {
  const prefs = { enabled: true, thresholds, quietHours: QH };
  const EMPTY = { meals: {}, mictions: {}, selles: {} };
  const REAL = {
    meals: { lastAbsoluteTimestamp: NOW - HOUR_MS },
    mictions: { lastAbsoluteTimestamp: NOW - 2 * HOUR_MS },
    selles: {},
  };

  it("statistiques pas encore prêtes : aucune écriture", async () => {
    renderHook(() => useReminderScheduler("c", prefs, EMPTY, false));
    await flush();
    expect(schedule).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("scénario de l'incident : vides puis réelles, 1er passage lent -> rappel juste", async () => {
    manual = true;
    const { rerender } = renderHook(
      ({ s, ready }: { s: any; ready: boolean }) => useReminderScheduler("c", prefs, s, ready),
      { initialProps: { s: EMPTY, ready: true } },
    );
    await flush();
    rerender({ s: REAL, ready: true });
    await releaseAll();
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
    expect(fireAt("reminder-c-changes")).toBe(NOW + 2 * HOUR_MS);
  });

  it("avec le signal « prêt » : un seul passage, avec les vraies valeurs", async () => {
    const { rerender } = renderHook(
      ({ s, ready }: { s: any; ready: boolean }) => useReminderScheduler("c", prefs, s, ready),
      { initialProps: { s: EMPTY, ready: false } },
    );
    await flush();
    rerender({ s: REAL, ready: true });
    await flush();
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
  });

  it("changement d'enfant : les rappels de l'ancien disparaissent", async () => {
    const { rerender } = renderHook(
      ({ id }: { id: string }) => useReminderScheduler(id, prefs, REAL, true),
      { initialProps: { id: "c1" } },
    );
    await flush();
    expect(os.has("reminder-c1-repas")).toBe(true);
    rerender({ id: "c2" });
    await flush();
    expect(os.has("reminder-c1-repas")).toBe(false);
    expect(os.has("reminder-c2-repas")).toBe(true);
  });

  it("rappels désactivés : tout est annulé", async () => {
    os.set("reminder-c-repas", { identifier: "reminder-c-repas" });
    renderHook(() => useReminderScheduler("c", { ...prefs, enabled: false }, REAL, true));
    await flush();
    expect(os.size).toBe(0);
  });

  it("pompages et vitamines : le dernier événement d'un jour précédent compte", async () => {
    const t = { ...thresholds, pompages: 4, vitamines: 24 };
    renderHook(() =>
      useReminderScheduler(
        "c",
        { ...prefs, thresholds: t },
        { pompages: { lastAbsoluteTimestamp: NOW - HOUR_MS }, vitamines: { lastAbsoluteTimestamp: NOW - 20 * HOUR_MS } },
        true,
      ),
    );
    await flush();
    expect(fireAt("reminder-c-pompages")).toBe(NOW + 3 * HOUR_MS);
    expect(fireAt("reminder-c-vitamines")).toBe(NOW + 4 * HOUR_MS);
  });
});
