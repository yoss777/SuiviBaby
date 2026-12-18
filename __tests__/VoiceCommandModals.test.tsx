// Fenêtre de confirmation vocale : cellules, choix Pipi / Popo et
// « Dans une couche ? » pour une commande seule, repli sur le texte brut.
import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { VoiceCommandModals } from "@/components/suivibaby/voice/VoiceCommandModals";
import { buildVoiceSummary } from "@/utils/voiceSummary";
import type { ParsedCommandResult } from "@/services/voice/types";

jest.mock("react-native-reanimated", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const chain = { duration: () => chain, delay: () => chain };
  return { __esModule: true, default: { View }, FadeInDown: chain, useReducedMotion: () => false };
});
jest.mock("@/hooks/useGuardedNavigation", () => ({ useGuardedNavigation: () => ({ push: jest.fn() }) }));
jest.mock("expo-haptics", () => ({ notificationAsync: jest.fn(), NotificationFeedbackType: { Success: "s" } }));

const NOW = new Date(2026, 11, 18, 19, 30);
const cmd = (p: Partial<ParsedCommandResult>) =>
  ({ type: "biberon", rawText: "", timestamp: NOW, childId: "c1", ...p }) as ParsedCommandResult;

function makeInput(overrides: Record<string, unknown>) {
  const closed = { visible: false, title: "", message: "" };
  const voice = {
    testPromptVisible: false,
    testPromptText: "",
    pendingCommand: null,
    diaperChoice: true,
    excretionSelection: { pipi: false, popo: false },
    infoModal: closed,
    confirmModal: { ...closed, onConfirm: null },
    permissionModal: false,
    transcriptionErrorModal: closed,
    stopVoiceCommand: jest.fn(),
    toggleTestMode: jest.fn(),
    setTestPromptText: jest.fn(),
    cancelTestPrompt: jest.fn(),
    submitTestPrompt: jest.fn(),
    setDiaperChoice: jest.fn(),
    setExcretionSelection: jest.fn(),
    clearPendingCommand: jest.fn(),
    setInfoModal: jest.fn(),
    setConfirmModal: jest.fn(),
    setPermissionModal: jest.fn(),
    setTranscriptionErrorModal: jest.fn(),
    ...overrides,
  };
  return {
    voice,
    voiceLimitReached: false,
    setVoiceLimitReached: jest.fn(),
    voiceNoticeVisible: false,
    dismissVoiceNotice: jest.fn(),
  } as any;
}

const open = (items: ReturnType<typeof buildVoiceSummary>[], message = "") => ({
  visible: true,
  title: "Confirmer l'ajout",
  message,
  items,
  onConfirm: jest.fn(),
});

describe("VoiceCommandModals : fenêtre de confirmation", () => {
  it("couche seule : Pipi / Popo en cases à cocher, détail à choisir", () => {
    const couche = cmd({ type: "couche" });
    const input = makeInput({
      pendingCommand: couche,
      confirmModal: open([buildVoiceSummary(couche, 0, { now: NOW })]),
    });
    const { getByText, getByRole } = render(<VoiceCommandModals input={input} />);
    expect(getByText("À choisir : Pipi et/ou Popo")).toBeTruthy();
    const pipi = getByRole("checkbox", { name: "Pipi" });
    expect(pipi.props.accessibilityState).toEqual({ checked: false });
    fireEvent.press(pipi);
    expect(input.voice.setExcretionSelection).toHaveBeenCalledWith({ pipi: true, popo: false });
  });

  it("couche seule : le détail suit la sélection", () => {
    const couche = cmd({ type: "couche" });
    const input = makeInput({
      pendingCommand: couche,
      excretionSelection: { pipi: true, popo: true },
      confirmModal: open([buildVoiceSummary(couche, 0, { now: NOW })]),
    });
    const { getByText } = render(<VoiceCommandModals input={input} />);
    expect(getByText("Pipi + Popo")).toBeTruthy();
  });

  it("miction seule : « Dans une couche ? » en boutons radio", () => {
    const miction = cmd({ type: "miction" });
    const input = makeInput({
      pendingCommand: miction,
      diaperChoice: true,
      confirmModal: open([buildVoiceSummary(miction, 0, { now: NOW })]),
    });
    const { getByRole } = render(<VoiceCommandModals input={input} />);
    expect(getByRole("radio", { name: "Avec couche" }).props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(getByRole("radio", { name: "Sans couche" }));
    expect(input.voice.setDiaperChoice).toHaveBeenCalledWith(false);
  });

  it("plusieurs événements : aucun choix, détails tels qu'enregistrés", () => {
    const list = [cmd({ type: "biberon", quantite: 150 }), cmd({ type: "miction" })];
    const input = makeInput({
      confirmModal: open(list.map((c, i) => buildVoiceSummary(c, i, { now: NOW, multi: true }))),
    });
    const { getByText, queryByRole } = render(<VoiceCommandModals input={input} />);
    expect(getByText("2 événements détectés")).toBeTruthy();
    expect(getByText("Avec couche")).toBeTruthy();
    expect(queryByRole("radio")).toBeNull();
    expect(queryByRole("checkbox")).toBeNull();
  });

  it("sans cellules : le message texte s'affiche", () => {
    const input = makeInput({ confirmModal: open([], "Configuration requise pour la voix") });
    const { getByText } = render(<VoiceCommandModals input={input} />);
    expect(getByText("Configuration requise pour la voix")).toBeTruthy();
  });
});
