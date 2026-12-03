// Rappel J-3 du calendrier des examens (CALENDRIER_EXAMENS_CADRAGE.md, E4).
const mockSchedule = jest.fn();
const mockCancel = jest.fn();
const mockGetAll = jest.fn();
const mockPermissions = jest.fn();

jest.mock("expo-notifications", () => ({
  scheduleNotificationAsync: (...a: unknown[]) => mockSchedule(...a),
  cancelScheduledNotificationAsync: (...a: unknown[]) => mockCancel(...a),
  getAllScheduledNotificationsAsync: (...a: unknown[]) => mockGetAll(...a),
  getPermissionsAsync: (...a: unknown[]) => mockPermissions(...a),
  SchedulableTriggerInputTypes: { TIME_INTERVAL: "timeInterval" },
}));

import {
  cancelAllExamReminders,
  examReminderContent,
  examToRemind,
  pruneExamReminders,
  syncExamReminder,
} from "@/services/examReminderService";
import { computeExamSchedule } from "@/utils/examSchedule";

const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h);
const birth = at(2026, 9, 15, 0);

beforeEach(() => {
  jest.clearAllMocks();
  mockCancel.mockResolvedValue(undefined);
  mockSchedule.mockResolvedValue("id");
  mockPermissions.mockResolvedValue({ status: "granted" });
});

describe("examReminderService", () => {
  it("vise le prochain examen à venir, 3 jours avant, à 10 h", () => {
    const now = at(2026, 10, 1);
    const target = examToRemind(computeExamSchedule(birth, {}, now), now);
    expect(target?.exam.key).toBe("m2");
    expect(target?.at.getDate()).toBe(12);
    expect(target?.at.getHours()).toBe(10);
  });

  it("texte sans prénom ni urgence", () => {
    const { title, body } = examReminderContent({ label: "Examen du 2e mois" });
    expect(`${title} ${body}`).not.toMatch(/retard|urgent|manqu|Lina/i);
  });

  it("planifie une seule notification par enfant, avec l'enfant dans le lien", async () => {
    const now = at(2026, 10, 1);
    await syncExamReminder("c1", computeExamSchedule(birth, {}, now), true, undefined, now);
    expect(mockCancel).toHaveBeenCalledWith("exam-c1");
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    const arg = mockSchedule.mock.calls[0][0];
    expect(arg.identifier).toBe("exam-c1");
    expect(arg.content.data.route).toBe("/settings/exams?childId=c1");
    expect(arg.trigger.seconds).toBe(Math.round((at(2026, 10, 12, 10).getTime() - now.getTime()) / 1000));
  });

  it("désactivé ou sans autorisation : annule sans planifier ni demander", async () => {
    const now = at(2026, 10, 1);
    const s = computeExamSchedule(birth, {}, now);
    await syncExamReminder("c1", s, false, undefined, now);
    mockPermissions.mockResolvedValue({ status: "undetermined" });
    await syncExamReminder("c1", s, true, undefined, now);
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockCancel).toHaveBeenCalledTimes(2);
  });

  it("n'annule que ses propres notifications (pas les rappels de suivi)", async () => {
    mockGetAll.mockResolvedValue([{ identifier: "exam-c1" }, { identifier: "exam-c2" }, { identifier: "reminder-c1-repas" }]);
    await cancelAllExamReminders();
    expect(mockCancel.mock.calls.map((c) => c[0])).toEqual(["exam-c1", "exam-c2"]);
    mockCancel.mockClear();
    await pruneExamReminders(["c1"]);
    expect(mockCancel.mock.calls.map((c) => c[0])).toEqual(["exam-c2"]);
  });
});
