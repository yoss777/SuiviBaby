// Rappels locaux : course entre deux replanifications (incident du 09/12).
// À l'ouverture de l'accueil, un passage avec des statistiques vides et un
// passage avec les vraies se croisaient ; le plus ancien finissait en dernier
// et écrasait le bon rappel (même identifiant) : rappel à « ouverture + seuil ».
//
// Le faux expo-notifications tient l'état de l'OS (identifiant -> demande) et
// n'applique chaque opération qu'à sa résolution, dans l'ordre choisi par le
// test (arrivée ou inverse).

import { act, renderHook } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { lastReminderTimestamps, useReminderScheduler } from "@/hooks/useReminderScheduler";
import { cancelAllReminders, rescheduleAllReminders } from "@/services/localNotificationService";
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
/** Résout les opérations en attente (nouvelles comprises), dans l'ordre d'arrivée ou l'inverse. */
async function releaseAll(order: "fifo" | "lifo" = "fifo") {
  await flush();
  for (let i = 0; i < 100 && pending.length; i++) {
    const p = order === "fifo" ? pending.shift()! : pending.pop()!;
    p.resolve();
    await flush();
  }
  if (pending.length) throw new Error("opérations encore en attente");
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
afterEach(async () => {
  // Vide la file du service (état de module) pour le test suivant.
  manual = false;
  while (pending.length) pending.shift()!.resolve();
  await flush();
  await cancelAllReminders();
  jest.useRealTimers();
});

/** Heure effective du rappel, quel que soit le déclencheur (DATE ou délai). */
const fireAt = (id: string) => {
  const t = os.get(id)?.trigger;
  if (!t) return undefined;
  return t.date ?? (typeof t.seconds === "number" ? NOW + t.seconds * 1000 : undefined);
};
const reminderIds = () => [...os.keys()].filter((k) => k.startsWith("reminder-")).sort();

describe("service : file d'écriture", () => {
  it.each(["fifo", "lifo"] as const)(
    "deux passages lancés coup sur coup (résolution %s) : le plus récent gagne",
    async (order) => {
      manual = true;
      const a = rescheduleAllReminders("c", thresholds, { repas: null, changes: null }, QH);
      const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS), changes: new Date(NOW - 2 * HOUR_MS) }, QH);
      await releaseAll(order);
      await Promise.all([a, b]);
      expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
      expect(fireAt("reminder-c-changes")).toBe(NOW + 2 * HOUR_MS);
    },
  );

  it("un passage dépassé pendant son attente n'écrit plus rien", async () => {
    manual = true;
    const a = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - 3 * HOUR_MS) }, QH, ["c"]);
    await flush();
    expect(pending.map((p) => p.op)).toEqual(["getAll"]); // a a démarré
    const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH, ["c"]);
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

  it("enfants encore accessibles gardés, enfants inaccessibles annulés, examens intouchés", async () => {
    os.set("reminder-twin-repas", { identifier: "reminder-twin-repas" });
    os.set("reminder-gone-repas", { identifier: "reminder-gone-repas" });
    os.set("exam-gone", { identifier: "exam-gone" });
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH, ["c", "twin"]);
    expect(reminderIds()).toEqual(["reminder-c-repas", "reminder-twin-repas"]);
    expect(os.has("exam-gone")).toBe(true);
  });

  it("sans liste d'enfants (chargement) : ne touche pas aux autres", async () => {
    os.set("reminder-twin-repas", { identifier: "reminder-twin-repas" });
    await rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(os.has("reminder-twin-repas")).toBe(true);
    expect(getAll).not.toHaveBeenCalled();
  });

  it("déconnexion pendant un passage en attente : aucun rappel ne survit", async () => {
    manual = true;
    const a = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    const b = cancelAllReminders();
    await releaseAll();
    await Promise.all([a, b]);
    expect(reminderIds()).toEqual([]);
  });

  it("une annulation n'est jamais sautée par une replanification suivante", async () => {
    os.set("reminder-old-repas", { identifier: "reminder-old-repas" });
    manual = true;
    const a = cancelAllReminders();
    const b = rescheduleAllReminders("c", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    await releaseAll();
    await Promise.all([a, b]);
    // Annulation faite (l'ancien rappel a disparu), puis les rappels réactivés posés.
    expect(reminderIds()).toEqual(["reminder-c-repas"]);
  });

  it("échec de planification : l'ancien rappel (heure fausse) est retiré et l'erreur signalée", async () => {
    os.set("reminder-kid42-repas", { identifier: "reminder-kid42-repas", trigger: { date: 1 } });
    schedule.mockImplementationOnce(() => Promise.reject(new Error("boom")));
    await rescheduleAllReminders("kid42", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(os.has("reminder-kid42-repas")).toBe(false);
    expect(captureServiceError).toHaveBeenCalledWith(expect.any(Error), {
      service: "localReminders",
      operation: "reschedule",
      extra: { category: "repas" },
    });
    // Jamais l'identifiant de l'enfant dans Sentry.
    expect(JSON.stringify((captureServiceError as jest.Mock).mock.calls)).not.toContain("kid42");
    await rescheduleAllReminders("kid42", thresholds, { repas: new Date(NOW - HOUR_MS) }, QH);
    expect(fireAt("reminder-kid42-repas")).toBe(NOW + 3 * HOUR_MS);
  });
});

describe("lastReminderTimestamps : derniers événements depuis la réponse du serveur", () => {
  it("prend le plus récent par catégorie, toutes dates confondues", () => {
    const ts = (h: number) => ({ toDate: () => new Date(NOW - h * HOUR_MS) });
    expect(
      lastReminderTimestamps([
        { type: "biberon", date: ts(5) },
        { type: "tetee", date: ts(1) },
        { type: "solide", date: ts(3) },
        { type: "miction", date: ts(30) }, // hier
        { type: "selle", date: ts(2) },
        { type: "pompage", date: ts(26) },
        { type: "vitamine", date: new Date(NOW - 20 * HOUR_MS) },
        { type: "sommeil", date: ts(0) }, // pas une catégorie de rappel
        { type: "biberon", date: "pas une date" },
      ]),
    ).toEqual({
      repas: NOW - 1 * HOUR_MS,
      changes: NOW - 2 * HOUR_MS,
      pompages: NOW - 26 * HOUR_MS,
      vitamines: NOW - 20 * HOUR_MS,
    });
  });

  it("liste vide : aucune catégorie", () => {
    expect(lastReminderTimestamps([])).toEqual({ repas: null, pompages: null, changes: null, vitamines: null });
  });
});

describe("hook", () => {
  const prefs = { enabled: true, thresholds, quietHours: QH };
  const REAL = { repas: NOW - HOUR_MS, pompages: null, changes: NOW - 2 * HOUR_MS, vitamines: null };

  it("derniers événements pas encore connus : aucune écriture", async () => {
    renderHook(() => useReminderScheduler("c", prefs, null, "c"));
    await flush();
    expect(schedule).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("inconnus puis connus : un seul passage, avec les vraies valeurs", async () => {
    const { rerender } = renderHook(
      ({ last }: { last: typeof REAL | null }) => useReminderScheduler("c", prefs, last, "c"),
      { initialProps: { last: null as typeof REAL | null } },
    );
    await flush();
    rerender({ last: REAL });
    await flush();
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(fireAt("reminder-c-repas")).toBe(NOW + 3 * HOUR_MS);
    expect(fireAt("reminder-c-changes")).toBe(NOW + 2 * HOUR_MS);
  });

  it("nouvel événement pendant un passage lent : le dernier gagne, même résolu à l'envers", async () => {
    manual = true;
    const { rerender } = renderHook(
      ({ last }: { last: typeof REAL }) => useReminderScheduler("c", prefs, last, "c"),
      { initialProps: { last: REAL } },
    );
    await flush();
    rerender({ last: { ...REAL, repas: NOW - 10 * 60_000 } });
    await releaseAll("lifo");
    expect(fireAt("reminder-c-repas")).toBe(NOW - 10 * 60_000 + 4 * HOUR_MS);
  });

  it("changement d'enfant : l'autre enfant accessible garde ses rappels", async () => {
    const { rerender } = renderHook(
      ({ id }: { id: string }) => useReminderScheduler(id, prefs, REAL, "c1,c2"),
      { initialProps: { id: "c1" } },
    );
    await flush();
    rerender({ id: "c2" });
    await flush();
    expect(reminderIds()).toEqual(["reminder-c1-changes", "reminder-c1-repas", "reminder-c2-changes", "reminder-c2-repas"]);
  });

  it("enfant retiré de la liste : ses rappels disparaissent", async () => {
    os.set("reminder-gone-repas", { identifier: "reminder-gone-repas" });
    renderHook(() => useReminderScheduler("c", prefs, REAL, "c"));
    await flush();
    expect(os.has("reminder-gone-repas")).toBe(false);
  });

  it("rappels désactivés : tout est annulé, même sans données", async () => {
    os.set("reminder-c-repas", { identifier: "reminder-c-repas" });
    os.set("reminder-twin-repas", { identifier: "reminder-twin-repas" });
    renderHook(() => useReminderScheduler("c", { ...prefs, enabled: false }, null, "c"));
    await flush();
    expect(reminderIds()).toEqual([]);
  });
});
