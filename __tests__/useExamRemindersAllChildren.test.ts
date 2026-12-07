// Rappels d'examen de tous les enfants dont on est Parent (revue du 06/12, P1 19).
import { renderHook, waitFor } from "@testing-library/react-native";

const mockSync = jest.fn();
const mockExams = jest.fn();
const mockAccess = jest.fn();
const mockCapture = jest.fn();
jest.mock("@/services/examReminderService", () => ({ syncExamReminder: (...a: unknown[]) => mockSync(...a) }));
jest.mock("@/services/examRepository", () => ({ getExamsFromServer: (...a: unknown[]) => mockExams(...a) }));
jest.mock("@/utils/permissions", () => ({ getUserChildAccess: (...a: unknown[]) => mockAccess(...a) }));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: (...a: unknown[]) => mockCapture(...a) }));

import { resyncExamReminderForChild, useExamRemindersAllChildren } from "@/hooks/useExamRemindersAllChildren";

const A = { id: "A", birthDate: "15/09/2026" };
const B = { id: "B", birthDate: "07/02/2025" };

beforeEach(() => {
  jest.clearAllMocks();
  mockSync.mockResolvedValue(undefined);
  mockExams.mockResolvedValue({ m24: { doneAt: new Date(2026, 11, 1) } });
});

describe("resyncExamReminderForChild", () => {
  it("Parent : relit les examens notés et replanifie", async () => {
    mockAccess.mockResolvedValue({ role: "admin" });
    await resyncExamReminderForChild(B, "u1", true, undefined);
    expect(mockExams).toHaveBeenCalledWith("B");
    const [childId, schedule, enabled] = mockSync.mock.calls[0];
    expect([childId, enabled]).toEqual(["B", true]);
    expect(schedule.find((e: { key: string }) => e.key === "m24").status).toBe("done");
  });

  it("Proche ou réglage coupé : annule sans lire les examens", async () => {
    mockAccess.mockResolvedValue({ role: "viewer" });
    await resyncExamReminderForChild(B, "u1", true, undefined);
    mockAccess.mockResolvedValue({ role: "owner" });
    await resyncExamReminderForChild(B, "u1", false, undefined);
    expect(mockExams).not.toHaveBeenCalled();
    expect(mockSync.mock.calls.map((c) => c[2])).toEqual([false, false]);
  });

  it("erreur réseau : on ne touche pas au rappel", async () => {
    mockAccess.mockResolvedValue({ role: "owner" });
    mockExams.mockRejectedValue(new Error("unavailable"));
    await expect(resyncExamReminderForChild(B, "u1", true, undefined)).rejects.toThrow();
    expect(mockSync).not.toHaveBeenCalled();
  });
});

describe("useExamRemindersAllChildren", () => {
  it("resynchronise les autres enfants, pas l'enfant affiché", async () => {
    mockAccess.mockResolvedValue({ role: "owner" });
    renderHook(() => useExamRemindersAllChildren({ children: [A, B], activeChildId: "A", uid: "u1", enabled: true }));
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));
    expect(mockSync.mock.calls[0][0]).toBe("B");
  });

  it("réglage pas encore lu : rien", async () => {
    renderHook(() => useExamRemindersAllChildren({ children: [A, B], activeChildId: "A", uid: "u1", enabled: null }));
    await new Promise((r) => setTimeout(r, 20));
    expect(mockAccess).not.toHaveBeenCalled();
  });

  it("une erreur est tracée et n'arrête pas les autres enfants", async () => {
    const C = { id: "C", birthDate: "01/01/2026" };
    mockAccess.mockImplementation(async (id: string) => {
      if (id === "B") throw new Error("offline");
      return { role: "owner" };
    });
    renderHook(() => useExamRemindersAllChildren({ children: [A, B, C], activeChildId: "A", uid: "u1", enabled: true }));
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));
    expect(mockSync.mock.calls[0][0]).toBe("C");
    expect(mockCapture).toHaveBeenCalledWith(expect.any(Error), { service: "examReminders", operation: "resyncOtherChild" });
  });
});
