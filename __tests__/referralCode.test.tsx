/* eslint-disable import/first */
// Saisie du code de parrainage : service (format, erreurs serveur en français)
// et écran (déjà parrainé, succès avec date de fin, abonnement conservé).
const mockCallable = jest.fn();
const mockGetDoc = jest.fn();
// app_config/referral : ouvert par défaut dans ces tests (l'écran le relit).
let mockReferralConfig: () => Promise<unknown>;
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
  getDoc: (ref: string) => (ref === "app_config/referral" ? mockReferralConfig() : mockGetDoc(ref)),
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

import ReferralCodeScreen, {
  REFERRAL_UNAVAILABLE_TEXT,
  REFUSAL_FINAL_TEXT,
  REFUSAL_RETRY_TEXT,
} from "@/app/settings/referral-code";
import {
  REFERRAL_ALREADY_USED,
  formatPlannedAt,
  formatRewardEnd,
  hasUsedReferralCode,
  readReferralEntryStatus,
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
  mockReferralConfig = () => Promise.resolve(snap({ showInApp: true, acceptCodes: true }));
});

describe("referral code service", () => {
  it("normalizes what the field accepts like the server does", () => {
    expect(normalizeReferralCodeInput(" sam-ab12 cd34!é ")).toBe("SAM-AB12CD34");
    expect(normalizeReferralCodeInput("a".repeat(30))).toHaveLength(20);
    expect(isReferralCodeFormatValid("SAM")).toBe(false);
    expect(isReferralCodeFormatValid("SAM-AB12-CD34")).toBe(true);
  });

  it("sends the normalized code and returns the end of the free month", async () => {
    mockCallable.mockResolvedValue({ data: { success: true, filleulRewarded: true, expiresAt: "2027-01-19T10:00:00.000Z" } });
    await expect(redeemReferralCode("sam-ab12-cd34")).resolves.toEqual({
      outcome: "rewarded",
      plannedAt: null,
      expiresAt: "2027-01-19T10:00:00.000Z",
    });
    expect(mockCallable).toHaveBeenCalledWith("validateReferralCode", { referralCode: "SAM-AB12-CD34" });
  });

  it("reports when an existing subscription was kept, and reads old server answers as rewarded", async () => {
    mockCallable.mockResolvedValueOnce({ data: { success: true, filleulRewarded: false, expiresAt: null } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({ outcome: "kept", expiresAt: null, plannedAt: null });
    mockCallable.mockResolvedValueOnce({ data: { success: true } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({ outcome: "rewarded", expiresAt: null, plannedAt: null });
  });

  it.each([
    ["functions/not-found", "Ce code n'existe pas"],
    ["functions/invalid-argument", "pas le bon format"],
    ["functions/resource-exhausted", "Trop de tentatives"],
    ["functions/unauthenticated", "Reconnectez-vous"],
    ["functions/unavailable", "Pas de connexion"],
    ["functions/internal", "n'a pas pu être vérifié"],
    // Another precondition than the two known reasons: generic, never "own code".
    ["functions/failed-precondition", "n'a pas pu être vérifié"],
  ])("maps %s to a French message, never the server text", async (code, message) => {
    mockCallable.mockRejectedValue(fnError(code));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow(message);
  });

  it("says own code only when the server gives that reason", async () => {
    mockCallable.mockRejectedValue(fnError("functions/failed-precondition", { details: { reason: "own-code" } }));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow("propre code");
  });

  it("never announces a free month on an unexpected answer", async () => {
    mockCallable.mockResolvedValue({ data: null });
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow("n'a pas pu être vérifié");
    mockCallable.mockResolvedValue({ data: { filleulRewarded: true } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow("n'a pas pu être vérifié");
  });

  it("reads a pending answer: code taken, month planned", async () => {
    mockCallable.mockResolvedValue({
      data: { success: true, status: "pending", filleulRewarded: false, expiresAt: null, plannedAt: "2026-12-21T13:05:00.000Z" },
    });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({
      outcome: "pending",
      expiresAt: null,
      plannedAt: "2026-12-21T13:05:00.000Z",
      reason: null,
    });
  });

  it("reads the waiting-for-a-child and same-household answers", async () => {
    mockCallable.mockResolvedValueOnce({ data: { success: true, status: "pending", reason: "no-child", plannedAt: null } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toMatchObject({ outcome: "pending", reason: "no-child" });
    // Internal reasons (limits, pause) never reach the screen.
    mockCallable.mockResolvedValueOnce({ data: { success: true, status: "pending", reason: "parrain-daily-cap" } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toMatchObject({ outcome: "pending", reason: null });
    mockCallable.mockResolvedValueOnce({ data: { success: true, status: "refused", reason: "same-household" } });
    await expect(redeemReferralCode("SAM-AB12-CD34")).resolves.toEqual({
      outcome: "refused",
      expiresAt: null,
      plannedAt: null,
      reason: "same-household",
      retryable: false,
    });
  });

  it("explains a code from the same household and a closed programme", async () => {
    mockCallable.mockRejectedValueOnce(fnError("functions/failed-precondition", { details: { reason: "same-household" } }));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow("même enfant que vous");
    mockCallable.mockRejectedValueOnce(fnError("functions/failed-precondition", { details: { reason: "program-closed" } }));
    await expect(redeemReferralCode("SAM-AB12-CD34")).rejects.toThrow("n'est pas disponible pour le moment");
  });

  it("formats the planned day in French, nothing for a past or unreadable date", () => {
    const now = new Date(2026, 11, 20, 10, 0).getTime();
    expect(formatPlannedAt(new Date(2026, 11, 21, 14, 5).toISOString(), now)).toBe("21 décembre");
    expect(formatPlannedAt(new Date(2026, 11, 19, 14, 5).toISOString(), now)).toBeNull();
    expect(formatPlannedAt(null, now)).toBeNull();
    expect(formatPlannedAt("pas une date", now)).toBeNull();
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

  it("reads a refusal decided at payout, ignoring a malformed one", async () => {
    mockGetDoc.mockResolvedValueOnce(snap({ referralRefusal: { reason: "same-household", canRetry: true } }));
    await expect(readReferralEntryStatus()).resolves.toEqual({ used: false, refusal: { reason: "same-household", canRetry: true } });
    mockGetDoc.mockResolvedValueOnce(snap({ referredBy: "p", referralRefusal: "oops" }));
    await expect(readReferralEntryStatus()).resolves.toEqual({ used: true, refusal: null });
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

  it("shows no form when the referral is closed or the switch unreadable (direct link)", async () => {
    for (const config of [() => Promise.resolve(snap({ showInApp: false, acceptCodes: false })), () => Promise.reject(new Error("offline"))]) {
      mockReferralConfig = config;
      const view = render(<ReferralCodeScreen />);
      expect(await screen.findByText("Parrainage indisponible")).toBeTruthy();
      expect(screen.getByText(REFERRAL_UNAVAILABLE_TEXT)).toBeTruthy();
      expect(screen.queryByLabelText("Code de parrainage")).toBeNull();
      // Aucune promesse de mois au-dessus du message.
      expect(screen.queryByText(/recevoir 1 mois Premium/)).toBeNull();
      expect(screen.queryByText("Pour recevoir le mois")).toBeNull();
      view.unmount();
    }
  });

  it("explains a refusal decided at payout and lets another family's code be entered", async () => {
    mockGetDoc.mockResolvedValue(snap({ referralRefusal: { reason: "same-household", canRetry: true, remainingCodes: 2 } }));
    render(<ReferralCodeScreen />);
    expect(await screen.findByText(REFUSAL_RETRY_TEXT)).toBeTruthy();
    expect(screen.getByLabelText("Code de parrainage")).toBeTruthy();
  });

  it("says the third same-household refusal is final instead of promising a month", async () => {
    mockGetDoc.mockResolvedValue(snap({ referredBy: "p1", referralRefusal: { reason: "same-household", canRetry: false } }));
    render(<ReferralCodeScreen />);
    expect(await screen.findByText("Pas de mois avec ce code")).toBeTruthy();
    expect(screen.getByText(REFUSAL_FINAL_TEXT)).toBeTruthy();
    expect(screen.queryByText(/actif ou prévu/)).toBeNull();
    expect(screen.queryByText(/Vous pouvez recevoir 1 mois Premium/)).toBeNull();
    expect(screen.queryByLabelText("Code de parrainage")).toBeNull();
  });

  it("prefills the code from the link, validates and shows the end date", async () => {
    mockParams = { code: "sam-ab12-cd34" };
    mockCallable.mockResolvedValue({ data: { success: true, filleulRewarded: true, expiresAt: "2027-01-19T10:00:00.000Z" } });
    render(<ReferralCodeScreen />);
    const input = await screen.findByLabelText("Code de parrainage");
    expect(input.props.value).toBe("SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("1 mois Premium offert")).toBeTruthy();
    expect(screen.getByText(/19 janvier 2027/)).toBeTruthy();
    fireEvent.press(screen.getByText("Terminer"));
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

  it("says the code is accepted and the planned day, without a firm promise", async () => {
    const plannedAt = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
    const day = new Date(plannedAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
    mockCallable.mockResolvedValue({ data: { success: true, status: "pending", filleulRewarded: false, expiresAt: null, plannedAt } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Code accepté")).toBeTruthy();
    expect(screen.getByText(new RegExp(`prévu à partir du ${day}\\. Il peut arriver un peu plus tard`))).toBeTruthy();
    expect(screen.queryByText("1 mois Premium offert")).toBeNull();
  });

  it("says « prochainement » when the planned time is missing", async () => {
    mockCallable.mockResolvedValue({ data: { success: true, status: "pending", filleulRewarded: false, expiresAt: null, plannedAt: null } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText(/prévu prochainement/)).toBeTruthy();
  });

  it("asks to add the child when the month waits for one, with the 90-day limit", async () => {
    mockCallable.mockResolvedValue({ data: { success: true, status: "pending", reason: "no-child", plannedAt: null } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Encore une étape")).toBeTruthy();
    expect(screen.getByText(/Ajoutez votre enfant[\s\S]*90 jours à partir d'aujourd'hui/)).toBeTruthy();
    expect(screen.queryByText("Code accepté")).toBeNull();
  });

  it("says a code from the same household gives no month", async () => {
    mockCallable.mockResolvedValue({ data: { success: true, status: "refused", reason: "same-household" } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Pas de mois avec ce code")).toBeTruthy();
    expect(screen.getByText(/ne donne pas de mois Premium/)).toBeTruthy();
    // Definitive refusal: no second code offered.
    expect(screen.queryByText("Saisir un autre code")).toBeNull();
  });

  it("offers another code when the server freed it after a same-household refusal", async () => {
    mockCallable.mockResolvedValueOnce({ data: { success: true, status: "refused", reason: "same-household", retryable: true } });
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText(/Vous pouvez saisir le code d'une autre famille/)).toBeTruthy();
    fireEvent.press(screen.getByText("Saisir un autre code"));
    expect(await screen.findByLabelText("Code de parrainage")).toBeTruthy();
    expect(screen.queryByText(/abonnement actuel/)).toBeNull();
  });

  it("states the child and household conditions before any entry", async () => {
    render(<ReferralCodeScreen />);
    expect(await screen.findByText("Pour recevoir le mois")).toBeTruthy();
    expect(screen.getByText(/comme parent, dans les 90 jours/)).toBeTruthy();
    expect(screen.getByText(/même enfant que vous \(autre parent, proche, nounou\), ni si vous avez déjà un abonnement/)).toBeTruthy();
  });

  it("says the current subscription is kept when no month was added", async () => {
    mockCallable.mockResolvedValue({ data: { success: true, filleulRewarded: false, expiresAt: null } });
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

  it("sends one request for a double tap, then shows the reward", async () => {
    let resolve: (v: unknown) => void = () => {};
    mockCallable.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<ReferralCodeScreen />);
    const input = await screen.findByLabelText("Code de parrainage");
    fireEvent.changeText(input, "SAM-AB12-CD34");
    fireEvent(input, "submitEditing");
    fireEvent(input, "submitEditing");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    await waitFor(() => expect(mockCallable).toHaveBeenCalled());
    expect(mockCallable).toHaveBeenCalledTimes(1);
    resolve({ data: { success: true, filleulRewarded: true, expiresAt: "2027-01-19T10:00:00.000Z" } });
    expect(await screen.findByText("1 mois Premium offert")).toBeTruthy();
  });

  it("keeps the result when the first check answers late", async () => {
    let answerCheck: (v: unknown) => void = () => {};
    mockGetDoc.mockReturnValue(new Promise((r) => { answerCheck = r; }));
    mockCallable.mockResolvedValue({ data: { success: true, filleulRewarded: true, expiresAt: null } });
    mockParams = { code: "SAM-AB12-CD34" };
    render(<ReferralCodeScreen />);
    expect(screen.queryByLabelText("Code de parrainage")).toBeNull();
    answerCheck(snap({}));
    fireEvent.press(await screen.findByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("1 mois Premium offert")).toBeTruthy();
    expect(screen.getByText(/actif pour un mois/)).toBeTruthy();
  });

  it("does not update after leaving the screen", async () => {
    let resolve: (v: unknown) => void = () => {};
    mockCallable.mockReturnValue(new Promise((r) => { resolve = r; }));
    const view = render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    view.unmount();
    resolve({ data: { success: true, filleulRewarded: true, expiresAt: null } });
    await Promise.resolve();
    expect(mockShowAlert).not.toHaveBeenCalled();
  });

  it("switches to the already-used message when the server says so", async () => {
    mockCallable.mockRejectedValue(fnError("functions/already-exists"));
    render(<ReferralCodeScreen />);
    fireEvent.changeText(await screen.findByLabelText("Code de parrainage"), "SAM-AB12-CD34");
    fireEvent.press(screen.getByLabelText("Valider le code de parrainage"));
    expect(await screen.findByText("Code déjà utilisé")).toBeTruthy();
  });
});

describe("referral card entry link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ReferralCard } = require("@/components/suivibaby/dashboard/ReferralCard");

  it("shows the link only when a handler is given, and calls it", () => {
    const onEnterCode = jest.fn();
    const { rerender } = render(
      <ReferralCard referralCode="SAM-AB12-CD34" monthsEarned={0} paidAccess={false} onCopyCode={jest.fn()} onEnterCode={onEnterCode} />,
    );
    fireEvent.press(screen.getByText("Vous avez reçu un code ? Saisissez-le"));
    expect(onEnterCode).toHaveBeenCalled();
    rerender(<ReferralCard referralCode="SAM-AB12-CD34" monthsEarned={0} paidAccess={false} onCopyCode={jest.fn()} />);
    expect(screen.queryByText("Vous avez reçu un code ? Saisissez-le")).toBeNull();
  });

  it("shows only the months really received, never tiers or entered codes", () => {
    render(<ReferralCard referralCode="SAM-AB12-CD34" monthsEarned={2} paidAccess={false} onCopyCode={jest.fn()} />);
    expect(screen.getByText("2 mois Premium reçus grâce à vos invitations")).toBeTruthy();
    expect(screen.queryByText(/Ambassadeur|Super Parent|\/10/)).toBeNull();
  });
});

describe("referral card texts", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { referralCardCopy } = require("@/components/suivibaby/dashboard/ReferralCard");

  it("promises a month to both only to accounts without paid access", () => {
    expect(referralCardCopy(0, false)).toEqual({ description: expect.stringContaining("Vous recevez aussi 1 mois"), earned: null });
    expect(referralCardCopy(1, false).earned).toBe("1 mois Premium reçu grâce à vos invitations");
  });

  it("warns subscribers that nothing is added to theirs", () => {
    const { description } = referralCardCopy(0, true);
    expect(description).toContain("aucun mois n'est ajouté au vôtre");
    expect(description).not.toContain("Vous recevez aussi");
  });

  it("promises nothing to the referrer while the account state is unknown", () => {
    expect(referralCardCopy(0, null).description).toBe("Offrez 1 mois Premium à un autre parent.");
  });

  it("stops promising a month to the referrer at 10", () => {
    expect(referralCardCopy(10, false).description).toContain("Vous avez reçu les 10 mois");
    expect(referralCardCopy(10, false).description).not.toContain("Vous recevez aussi");
  });
});

describe("referral switch and visibility", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseReferralAppConfig, hasPaidPremiumAccess, hasRecordedAnEvent } = require("@/services/promoService");

  it("hides everything unless explicitly opened, and per platform", () => {
    const { DEFAULT_REFERRAL_APP_CONFIG } = require("@/services/promoService");
    expect(DEFAULT_REFERRAL_APP_CONFIG).toEqual({ showInApp: false, entryVisible: false });
    expect(parseReferralAppConfig(null, "ios")).toEqual({ showInApp: false, entryVisible: false });
    expect(parseReferralAppConfig({}, "ios")).toEqual({ showInApp: false, entryVisible: false });
    const open = { showInApp: true, acceptCodes: true };
    expect(parseReferralAppConfig(open, "ios")).toEqual({ showInApp: true, entryVisible: true });
    expect(parseReferralAppConfig({ ...open, entryVisible: { ios: false } }, "ios")).toEqual({ showInApp: true, entryVisible: false });
    expect(parseReferralAppConfig({ ...open, entryVisible: { ios: false } }, "android")).toEqual({ showInApp: true, entryVisible: true });
    expect(parseReferralAppConfig({ acceptCodes: false, showInApp: false }, "android")).toEqual({ showInApp: false, entryVisible: false });
    // The card invites to share a code: hidden when codes are refused, and the entry follows the card.
    expect(parseReferralAppConfig({ showInApp: true, acceptCodes: false }, "ios")).toEqual({ showInApp: false, entryVisible: false });
    expect(parseReferralAppConfig({ showInApp: false, acceptCodes: true }, "ios")).toEqual({ showInApp: false, entryVisible: false });
    // A non-boolean value never opens anything.
    expect(parseReferralAppConfig({ acceptCodes: "true", showInApp: "yes" }, "android")).toEqual({ showInApp: false, entryVisible: false });
  });

  it("hides the referral when the switch cannot be read", async () => {
    const { getReferralAppConfig } = require("@/services/promoService");
    mockReferralConfig = () => Promise.reject(new Error("offline"));
    await expect(getReferralAppConfig("ios")).resolves.toEqual({ showInApp: false, entryVisible: false });
    mockReferralConfig = () => Promise.resolve(snap(undefined));
    await expect(getReferralAppConfig("ios")).resolves.toEqual({ showInApp: false, entryVisible: false });
  });

  it("counts subscriptions, trials, lifetime and grandfathered as paid access, not a referral month", () => {
    const base = {
      hasActiveSubscription: false,
      billingPeriod: "unknown",
      isGrandfathered: false,
      isTrial: false,
      isPremium: false,
      pureReferralMonth: false,
    };
    expect(hasPaidPremiumAccess(base)).toBe(false);
    expect(hasPaidPremiumAccess({ ...base, hasActiveSubscription: true })).toBe(true);
    expect(hasPaidPremiumAccess({ ...base, billingPeriod: "lifetime" })).toBe(true);
    expect(hasPaidPremiumAccess({ ...base, isTrial: true })).toBe(true);
    expect(hasPaidPremiumAccess({ ...base, isGrandfathered: true })).toBe(true);
    // Premium granted by the server: paid, unless it is only a referral month.
    expect(hasPaidPremiumAccess({ ...base, isPremium: true })).toBe(true);
    expect(hasPaidPremiumAccess({ ...base, isPremium: true, pureReferralMonth: true })).toBe(false);
  });

  it("recognises a pure referral month like the server", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isPureReferralMonth } = require("@/services/promoService");
    const end = "2027-03-01T10:00:00.000Z";
    expect(isPureReferralMonth({ source: "referral_reward", referralRewardEnd: end, expiresAt: end })).toBe(true);
    // A purchase changed expiresAt while source stayed (webhook merge).
    expect(isPureReferralMonth({ source: "referral_reward", referralRewardEnd: end, expiresAt: "2028-03-01T10:00:00.000Z" })).toBe(false);
    expect(isPureReferralMonth(null)).toBe(false);
  });

  it("waits for a first recorded event before showing the card", () => {
    expect(hasRecordedAnEvent([])).toBe(false);
    expect(hasRecordedAnEvent([{ lastEventAt: { any: null } }, {}])).toBe(false);
    expect(hasRecordedAnEvent([{}, { lastEventAt: { any: { seconds: 1 } } }])).toBe(true);
  });
});

describe("share-child message", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildShareChildMessage } = require("@/utils/shareChildMessage");

  it("adds the download link only when the store listings are public, never a referral code", () => {
    expect(buildShareChildMessage("Léa", "AB12CD", false)).not.toContain("https://");
    const withLink = buildShareChildMessage("Léa", "AB12CD", true);
    expect(withLink).toContain("Télécharge-la ici : https://suivibaby.com");
    expect(withLink).not.toMatch(/SAM-|invite/);
  });
});

describe("entry points in the source", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path");
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

  it("the drawer offers the screen only once the account is known as not referred", () => {
    const src = read("components/drawer/CustomDrawerContent.tsx");
    expect(src).toContain("setHasBeenReferred(Boolean(promoState.referredBy))");
    expect(src).toMatch(/hasBeenReferred === false && referralConfig\.entryVisible\s*\?\s*\(\) => guardedPush\("\/settings\/referral-code"/);
  });

  it("the drawer card no longer depends on the marketing consent", () => {
    const src = read("components/drawer/CustomDrawerContent.tsx");
    expect(src).toContain("{referralCode && referralConfig.showInApp && hasRecordedAnEvent(children) && (");
    expect(src).not.toMatch(/marketingEnabled && referralCode/);
  });

  it("the Premium screen offers it to free accounts only", () => {
    const src = read("app/settings/premium.tsx");
    expect(src).toMatch(/currentTier === "free" && referralEntryVisible \? \([\s\S]{0,200}\/settings\/referral-code/);
  });
});
