// Autorisation des notifications commune à l'app (revue du 08/12, P1 25).
import { act, renderHook } from "@testing-library/react-native";

const mockPermissions = jest.fn();
jest.mock("expo-notifications", () => ({ getPermissionsAsync: (...a: unknown[]) => mockPermissions(...a) }));

import {
  refreshNotificationPermission,
  reportNotificationPermission,
  resetNotificationPermissionForTests,
  useNotificationPermissionVersion,
} from "@/services/notificationPermissionStore";

beforeEach(() => {
  resetNotificationPermissionForTests();
  mockPermissions.mockResolvedValue({ status: "denied" });
});

describe("notificationPermissionStore", () => {
  it("n'augmente qu'au passage de refusée à accordée", async () => {
    const { result } = renderHook(() => useNotificationPermissionVersion());
    await act(async () => {}); // relecture initiale (refusée)
    expect(result.current).toBe(0);
    act(() => reportNotificationPermission("granted"));
    expect(result.current).toBe(1);
    act(() => reportNotificationPermission("granted")); // déjà accordée : rien
    expect(result.current).toBe(1);
    act(() => reportNotificationPermission("denied"));
    act(() => reportNotificationPermission("granted"));
    expect(result.current).toBe(2);
  });

  it("premier statut lu déjà accordé : pas de nouvelle passe", async () => {
    mockPermissions.mockResolvedValue({ status: "granted" });
    const { result } = renderHook(() => useNotificationPermissionVersion());
    await act(async () => {});
    expect(result.current).toBe(0);
  });

  it("retour des réglages du système (relecture) : accordée = nouvelle passe", async () => {
    const { result } = renderHook(() => useNotificationPermissionVersion());
    await act(async () => {});
    mockPermissions.mockResolvedValue({ status: "granted" });
    await act(async () => {
      await refreshNotificationPermission();
    });
    expect(result.current).toBe(1);
  });
});
