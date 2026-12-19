/* eslint-disable import/first */
// Saisie du code de parrainage : service (format, erreurs serveur en français)
// et écran (déjà parrainé, succès avec date de fin, abonnement conservé).
const mockCallable = jest.fn();
const mockGetDoc = jest.fn();
const mockBack = jest.fn();
const mockShowAlert = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock("@/config/firebase", () => ({
  auth: { currentUser: { uid: "u1" } },
  db: {},
  functions: {},
}));
jest.mock("firebase/functions", () => ({
  httpsCallable: (_f: unknown, name: string) => (data: unknown) => mockCallable(name, data),
}));
jest.mock("firebase/firestore", () => ({
  arrayUnion: jest.fn(),
  collection: jest.fn(),
  doc: (_db: unknown, ...path: string[]) => path.join("/"),
  getDoc: (ref: string) => mockGetDoc(ref),
  getDocs: jest.fn(),
  limit: jest.fn(),
  query: jest.fn(),
  setDoc: jest.fn(),
  Timestamp: { now: () => ({}) },
  updateDoc: jest.fn(),
  where: jest.fn(),
}));
jest.mock("@/utils/errorReporting", () => ({ captureServiceError: jest.fn() }));
jest.mock("@expo/vector-icons/FontAwesome6", () => ({ __esModule: true, default: () => null }));
jest.mock("@/hooks/use-color-scheme", () => ({ useColorScheme: () => "light" }));
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { back: () => mockBack(), push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("@/contexts/ModalContext", () => ({
  useModal: () => ({ showAlert: mockShowAlert }),
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";

import ReferralCodeScreen from "@/app/settings/referral-code";
import {
  REFERRAL_ALREADY_USED,
  formatRewardEnd,
  hasUsedReferralCode,
  isReferralCodeFormatValid,
  normalizeReferralCodeInput,
  redeemReferralCode,
} from "@/services/promoService";

const snap = (data?: Record<string, unknown>) => ({ exists: () => !!data, data: () => data });
const fnError = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error("server text"), { code, ...extra });

beforeEach(() => {
  mockCallable.mockReset();
  mockGetDoc.mockReset();
  mockBack.mockReset();
  mockShowAlert.mockReset();
  mockParams = {};
  mockGetDoc.mockResolvedValue(snap({}));
});

describe("referral code service", () => {
  it("normalizes what the field accepts like the server does", () => {
    expect(normalizeReferralCodeInput(" sam-ab12 cd34!é ")).toBe("SAM-AB12CD34");
    expect(normalizeReferralCodeInput("a".repeat(30))).toHaveLength(20);
    expect(isReferralCodeFormatValid("SAM")).toBe(false);
    expect(isReferralCodeFormatValid("SAM-AB12-CD34")).toBe(true);
  });

  it("sends the normalized code and returns the end of the free month", async () => {
    mockCallable.mockResolvedValue({ data: { filleulRewarded: true, expiresAt: "2027-01-19T10:00:00.000Z" } });
    await expect(redeemReferralCode("sam-ab12-cd34")).resolves.toEqual({
      rewarded: true,
      expiresAt: "2027-01-19T10:00:00.000Z",
    });
    expect(mockCallable).toHaveBeenCalledWith("validateReferralCode", { referralCode: "SAM-AB12-CD34" });
  });

  it("reports when an existing subscription was kept, and reads old server answers as rewarded", async () => {
    mockCallable.mockResolvedValueOnce({ data: { filleulRewarded: false, expiresAt: null } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({ rewarded: false, expiresAt: null });
    mockCallable.mockResolvedValueOnce({ data: { success: true } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({ rewarded: true, expiresAt: null });
  });

  it.each([
    ["functions/not-found", "Ce code n'existe pas"],
    ["functions/invalid-argument", "pas le bon format"],
    ["functions/resource-exhausted", "Trop de tentatives"],
    ["functions/failed-precondition", "propre code"],
    ["functions/unauthenticated", "Reconnectez-vous"],
    ["functions/internal", "n'a pas pu être vérifié"],
  ])("maps %s to a French message, never the server text", async (code, message) => {
    mockCallable.mockRejectedValue(fnError(code));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow(message);
  });

  it("flags an already referred account and an unverified e-mail", async () => {
    mockCallable.mockRejectedValueOnce(fnError("functions/already-exists"));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toMatchObject({ code: REFERRAL_ALREADY_USED });
    mockCallable.mockRejectedValueOnce(
      fnError("functions/failed-precondition", { details: { reason: "email-not-verified" } }),
    );
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toMatchObject({ code: "email-not-verified" });
  });

  it("reads referredBy without creating a code, null when unreadable", async () => {
    mockGetDoc.mockResolvedValueOnce(snap({ referredBy: "p1" }));
    await expect(hasUsedReferralCode()).resolves.toBe(true);
    mockGetDoc.mockResolvedValueOnce(snap(undefined));
    await expect(hasUsedReferralCode()).resolves.toBe(false);
    mockGetDoc.mockRejectedValueOnce(new Error("offline"));
    await expect(hasUsedReferralCode()).resolves.toBeNull();
    expect(mockCallable).not.toHaveBeenCalled();
  });

  it("formats the end date in French", () => {
    expect(formatRewardEnd("2027-01-19T10:00:00.000Z")).toMatch(/19 janvier 2027/);
    expect(formatRewardEnd(null)).toBeNull();
    expect(formatRewardEnd("pas une date")).toBeNull();
  });
});

describe("referral code screen", () => {
  it("tells an already referred account instead of showing the field", async () => {
    mockGetDoc.mockResolvedValue(snap({ referredBy: "p1" }));
    render(<ReferralCodeScreen />);
    expect(await screen.findByText("Code déjà utilisé")).toBeTruthy();
    expect(screen.queryByLabelText("Code de parrainage")).toBeNull();
  });

  it("prefills the code from the link, validates and shows the end date", async () => {
    mockParams = { code: "sam-ab12-cd34" };
    mockCallable.mockResolvedValue({ data: { filleulRewarded: true, expiresAt: "2027-01-19T10:00:00.000Z" } });
    render(<ReferralCodeScreen />);
    const input = await screen.findByLabelText("Code de parrainage");
    expect(input.props.value).toBe("SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("1 mois Premium offert")).toBeTruthy();
    expect(screen.getByText(/19 janvier 2027/)).toBeTruthy();
    fireEvent.press(screen.getByText("Continuer"));
    expect(mockBack).toHaveBeenCalled();
  });

  it("keeps the button disabled while the code is too short", async () => {
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "ab");
    const button = screen.getByLabelText("Valider le code de parrainage");
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(button);
    expect(mockCallable).not.toHaveBeenCalled();
  });

  it("says the current subscription is kept when no month was added", async () => {
    mockCallable.mockResolvedValue({ data: { filleulRewarded: false, expiresAt: null } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Code enregistré")).toBeTruthy();
    expect(screen.getByText(/abonnement actuel/)).toBeTruthy();
  });

  it("shows the error under the field, and the verify prompt for an unverified e-mail", async () => {
    mockCallable.mockRejectedValueOnce(fnError("functions/not-found"));
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-ZZZZ-ZZZZ");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText(/Ce code n'existe pas/)).toBeTruthy();

    mockCallable.mockRejectedValueOnce(
      fnError("functions/failed-precondition", { details: { reason: "email-not-verified" } }),
    );
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledWith("E-mail non vérifié", expect.any(String), expect.any(Array)));
  });

  it("switches to the already-used message when the server says so", async () => {
    mockCallable.mockRejectedValue(fnError("functions/already-exists"));
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Code déjà utilisé")).toBeTruthy();
  });
});
