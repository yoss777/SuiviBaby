// Rapport pour le pédiatre, jalon 2 : période par défaut et orchestration
// (aperçu gratuit, quota serveur avant l'impression, avertissement, partage).
const mockCollect = jest.fn();
const mockStart = jest.fn();
const mockStatus = jest.fn();
const mockPrint = jest.fn();
const mockShare = jest.fn();
const mockAdopt = jest.fn();
const mockDelete = jest.fn();
const mockStore = new Map<string, string>();

jest.mock("@/services/exportCollector", () => {
  class ExportOfflineError extends Error {}
  class ReportRoleError extends Error {}
  return {
    collectPediatricReportData: (...a: unknown[]) => mockCollect(...a),
    EXPORT_OFFLINE_MESSAGE: "Connexion requise pour exporter vos données",
    ExportOfflineError,
    ReportRoleError,
  };
});
jest.mock("@/services/premiumUsageService", () => ({
  startPediatricReport: (...a: unknown[]) => mockStart(...a),
  getPediatricReportStatus: (...a: unknown[]) => mockStatus(...a),
}));
jest.mock("@/services/offlineQueueService", () => ({ getQueueSize: jest.fn(async () => 0) }));
jest.mock("@/services/onboardingAnalytics", () => ({ trackOnboardingEvent: jest.fn(async () => {}) }));
jest.mock("@/services/tempShareService", () => ({
  adoptTempFile: (...a: unknown[]) => mockAdopt(...a),
  deleteTempFile: (...a: unknown[]) => mockDelete(...a),
  shareTempFile: (...a: unknown[]) => mockShare(...a),
}));
jest.mock("expo-print", () => ({ printToFileAsync: (...a: unknown[]) => mockPrint(...a) }));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: jest.fn() }));
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  removeItem: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

// eslint-disable-next-line import/first
import { act, renderHook } from "@testing-library/react-native";
// eslint-disable-next-line import/first
import {
  __resetPediatricReportMemoryForTests,
  CHILD_UNAVAILABLE_MESSAGE,
  REPLAY_EXPIRED_NOTICE,
  SHARE_INTERRUPTED_NOTICE,
  usePediatricReport,
} from "@/hooks/usePediatricReport";
// eslint-disable-next-line import/first
import AsyncStorage from "@react-native-async-storage/async-storage";
// eslint-disable-next-line import/first
import { clampReportPeriod, defaultReportPeriod, localDayKey } from "@/utils/pediatricReportAggregate";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe("période par défaut (D4)", () => {
  const now = at(2026, 12, 3, 10);
  it("depuis la dernière mesure, si elle date de plus de 30 jours", () => {
    const p = defaultReportPeriod([at(2026, 9, 1), at(2026, 10, 2)], now);
    expect(localDayKey(p.from)).toBe("2026-10-02");
    expect(localDayKey(p.to)).toBe("2026-12-03");
  });
  it("30 jours au minimum si la mesure est récente, ou sans mesure", () => {
    expect(localDayKey(defaultReportPeriod([at(2026, 12, 1)], now).from)).toBe("2026-11-04");
    expect(localDayKey(defaultReportPeriod([], now).from)).toBe("2026-11-04");
  });
  it("12 mois au plus, et ignore une mesure future", () => {
    expect(localDayKey(defaultReportPeriod([at(2024, 1, 1)], now).from)).toBe("2025-12-04");
    expect(defaultReportPeriod([at(2027, 1, 1)], now).lastMeasure).toBeNull();
  });
  it("période personnalisée bornée (début ≤ fin, pas de futur, 12 mois au plus)", () => {
    const p = clampReportPeriod(at(2024, 1, 1), at(2027, 6, 1), now);
    expect(localDayKey(p.to)).toBe("2026-12-03");
    expect(localDayKey(p.from)).toBe("2025-12-04");
    const q = clampReportPeriod(at(2026, 12, 2), at(2026, 11, 1), now);
    expect(localDayKey(q.from)).toBe("2026-11-01");
  });
});

describe("usePediatricReport", () => {
  const collected = {
    role: "owner",
    child: { name: "Léo", birthDate: { toDate: () => at(2026, 7, 2, 0) }, gender: "male", allergies: [] },
    events: [{ id: "e1", type: "tetee", date: at(2026, 11, 20), userId: "u1" }],
    growthEvents: [],
    authorRoles: { u1: "parent" },
    truncated: false,
    period: { from: at(2026, 11, 4, 0), to: at(2026, 12, 3, 23) },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetPediatricReportMemoryForTests();
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (k: string) => mockStore.get(k) ?? null);
    (AsyncStorage.setItem as jest.Mock).mockImplementation(async (k: string, v: string) => void mockStore.set(k, v));
    mockCollect.mockResolvedValue(collected);
    mockStart.mockResolvedValue({ allowed: true, isUnlimited: false, used: 1, limit: 2, remaining: 1 });
    mockPrint.mockResolvedValue({ uri: "file:///cache/print.pdf" });
    mockAdopt.mockResolvedValue("file:///cache/exports/rapport.pdf");
    mockShare.mockResolvedValue(true);
    mockDelete.mockResolvedValue(undefined);
  });

  const setup = (confirm = true, childId = "c1") =>
    renderHook(
      ({ id }: { id: string }) => usePediatricReport({ childId: id, uid: "u1", confirmShare: async () => confirm }),
      { initialProps: { id: childId } },
    );

  it("changement d'enfant : une réponse lente pour l'ancien enfant n'efface pas le statut du nouveau", async () => {
    let resolveA: (v: unknown) => void = () => {};
    mockStatus.mockImplementationOnce(() => new Promise((r) => { resolveA = r; }));
    mockStatus.mockResolvedValueOnce({ allowed: false, isUnlimited: true });
    const { result, rerender } = setup(true, "A");
    let pendingA: Promise<void> = Promise.resolve();
    act(() => {
      pendingA = result.current.refreshStatus();
    });
    rerender({ id: "B" });
    await act(async () => {
      await result.current.refreshStatus();
    });
    expect(result.current.status).toMatchObject({ isUnlimited: true });
    await act(async () => {
      resolveA({ allowed: true, isUnlimited: false, remaining: 1 });
      await pendingA;
    });
    // La réponse de A, arrivée après, est ignorée.
    expect(result.current.status).toMatchObject({ isUnlimited: true });
  });

  it("l'aperçu ne consomme rien et produit le HTML du rapport", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "Question");
    });
    expect(mockStart).not.toHaveBeenCalled();
    expect(result.current.preview?.html).toContain("Rapport pour le pédiatre");
    expect(result.current.preview?.html).toContain("Question");
  });

  it("consomme le rapport AVANT l'impression, puis partage, et garde la requête (feuille fermée sans partager)", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    let outcome;
    await act(async () => {
      outcome = await result.current.generate();
    });
    expect(outcome).toBe("shared");
    expect(mockStart.mock.invocationCallOrder[0]).toBeLessThan(mockPrint.mock.invocationCallOrder[0]);
    expect(mockAdopt.mock.calls[0][1]).toMatch(/^rapport_pediatre_\d+\.pdf$/); // jamais le prénom
    // Identifiant gardé : relancer après une feuille fermée réutilise le rapport compté.
    expect(mockStore.size).toBe(1);
    await act(async () => {
      expect(await result.current.generate()).toBe("shared");
    });
    expect(mockStart.mock.calls[1][1]).toBe(mockStart.mock.calls[0][1]);
  });

  it("garde le même identifiant de requête après un échec d'impression (rien n'est recompté)", async () => {
    mockPrint.mockRejectedValueOnce(new Error("print failed"));
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("error");
    });
    await act(async () => {
      await result.current.buildPreview("last30", null, ""); // nouvel aperçu
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("shared");
    });
    expect(mockStart).toHaveBeenCalledTimes(2);
    expect(mockStart.mock.calls[0][1]).toBe(mockStart.mock.calls[1][1]);
  });

  it("rapport offert épuisé : paywall, sans impression", async () => {
    mockStart.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "functions/resource-exhausted" }));
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("paywall");
    });
    expect(mockPrint).not.toHaveBeenCalled();
  });

  it("partage refusé à l'avertissement : fichier supprimé, requête gardée", async () => {
    const { result } = setup(false);
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("cancelled");
    });
    expect(mockShare).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith("file:///cache/exports/rapport.pdf");
    expect(mockStore.size).toBe(1);
  });

  it("fiche de l'enfant sans date de naissance : aucun aperçu, message clair", async () => {
    mockCollect.mockResolvedValueOnce({ ...collected, child: { name: "Léo" } });
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    expect(result.current.preview).toBeNull();
    expect(result.current.error).toMatch(/fiche de l'enfant est incomplète/);
  });

  it("feuille de partage interrompue : information claire, requête gardée", async () => {
    mockShare.mockRejectedValueOnce(new Error("dismissed"));
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("cancelled");
    });
    expect(result.current.notice).toBe(SHARE_INTERRUPTED_NOTICE);
    expect(result.current.error).toBeNull();
    expect(mockStore.size).toBe(1);
  });

  it("changement d'enfant : l'aperçu de l'autre enfant n'est plus exposé ni utilisable", async () => {
    const { result, rerender } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    expect(result.current.preview).not.toBeNull();
    rerender({ id: "c2" });
    expect(result.current.preview).toBeNull();
    await act(async () => {
      expect(await result.current.generate()).toBe("error");
    });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it("invalidate() retire l'aperçu : le PDF ne part jamais d'un aperçu périmé", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    act(() => result.current.invalidate());
    expect(result.current.preview).toBeNull();
  });

  it("deux appuis rapides ne lancent qu'une génération", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      await Promise.all([result.current.generate(), result.current.generate()]);
    });
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it("après un redémarrage (nouveau montage), le même enfant réutilise la requête déjà comptée", async () => {
    mockPrint.mockRejectedValueOnce(new Error("print failed"));
    const first = setup();
    await act(async () => {
      await first.result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      await first.result.current.generate();
    });
    first.unmount();
    __resetPediatricReportMemoryForTests(); // seule la copie persistée survit au redémarrage
    const second = setup();
    await act(async () => {
      await second.result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      await second.result.current.generate();
    });
    expect(mockStart.mock.calls[1][1]).toBe(mockStart.mock.calls[0][1]);
  });

  it("stockage indisponible : la copie en mémoire garde le même identifiant", async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValue(new Error("disk"));
    (AsyncStorage.setItem as jest.Mock).mockRejectedValue(new Error("disk"));
    mockPrint.mockRejectedValueOnce(new Error("print failed"));
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      await result.current.generate();
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(mockStart.mock.calls[1][1]).toBe(mockStart.mock.calls[0][1]);
  });

  it("enfant supprimé côté serveur : message précis, pas « réessayez »", async () => {
    mockStart.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "functions/failed-precondition" }));
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("error");
    });
    expect(result.current.error).toBe(CHILD_UNAVAILABLE_MESSAGE);
  });

  it("délai de nouvel essai dépassé : explication, requête oubliée, puis paywall", async () => {
    mockStore.set("@suivibaby_pediatric_report_request_c1", "old-request-0001");
    mockStart.mockRejectedValueOnce(
      Object.assign(new Error("x"), { code: "functions/resource-exhausted", details: { reason: "replay-expired" } }),
    );
    const { result } = setup();
    await act(async () => {
      await result.current.buildPreview("lastMeasure", null, "");
    });
    await act(async () => {
      expect(await result.current.generate()).toBe("paywall");
    });
    expect(result.current.notice).toBe(REPLAY_EXPIRED_NOTICE);
    expect(mockStore.has("@suivibaby_pediatric_report_request_c1")).toBe(false);
  });

  it("statut refusé (rôle changé) : message de refus, pas « vous pourrez quand même »", async () => {
    mockStatus.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "functions/permission-denied" }));
    const { result } = setup();
    await act(async () => {
      await result.current.refreshStatus();
    });
    expect(result.current.statusError).toBe(false);
    expect(result.current.error).toMatch(/Seul un parent/);
  });
});
