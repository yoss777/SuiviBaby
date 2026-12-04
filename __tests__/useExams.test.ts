// useExams : une coupure passagère de l'abonnement ne masque pas durablement
// le calendrier (la carte d'accueil se cache tant que `error` est vrai).
import { act, renderHook } from "@testing-library/react-native";

let mockOnNext: ((data: Record<string, unknown>) => void) | null = null;
let mockOnError: ((e: Error) => void) | null = null;
jest.mock("@/services/examRepository", () => ({
  subscribeExams: (_id: string, onNext: (d: Record<string, unknown>) => void, onError: (e: Error) => void) => {
    mockOnNext = onNext;
    mockOnError = onError;
    return () => {};
  },
}));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: jest.fn() }));

import { useExams } from "@/hooks/useExams";

describe("useExams", () => {
  it("erreur d'abonnement puis données revenues : l'erreur disparaît", () => {
    const { result } = renderHook(() => useExams("c1", new Date(2026, 8, 15)));
    act(() => mockOnError?.(new Error("unavailable")));
    expect(result.current.error).toBe(true);
    act(() => mockOnNext?.({}));
    expect(result.current.error).toBe(false);
    expect(result.current.records).toEqual({});
  });
});
