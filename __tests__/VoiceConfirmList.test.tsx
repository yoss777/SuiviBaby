import React from "react";
import { Text } from "react-native";
import { render } from "@testing-library/react-native";
import { VoiceConfirmList } from "@/components/suivibaby/voice/VoiceConfirmList";
import { buildVoiceSummary } from "@/utils/voiceSummary";
import type { ParsedCommandResult } from "@/services/voice/types";

jest.mock("react-native-reanimated", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const chain = { duration: () => chain, delay: () => chain };
  return {
    __esModule: true,
    default: { View },
    FadeInDown: chain,
    useReducedMotion: () => false,
  };
});

const NOW = new Date(2026, 11, 18, 19, 30);
const cmd = (p: Partial<ParsedCommandResult>) =>
  ({ type: "biberon", rawText: "", timestamp: NOW, childId: "c1", ...p }) as ParsedCommandResult;

describe("VoiceConfirmList", () => {
  const items = [
    buildVoiceSummary(cmd({ type: "biberon", quantite: 150 }), 0, { now: NOW }),
    buildVoiceSummary(cmd({ type: "miction" }), 1, { now: NOW }),
  ];

  it("une cellule par événement, lue d'un seul tenant", () => {
    const { getByText, getByLabelText } = render(
      <VoiceConfirmList items={items} colorScheme="light" />,
    );
    expect(getByText("2 événements détectés")).toBeTruthy();
    expect(getByLabelText("Ajouter : Biberon, 150 ml, maintenant")).toBeTruthy();
    expect(getByLabelText("Ajouter : Miction, maintenant")).toBeTruthy();
  });

  it("avertissement de troncature et choix dans la cellule", () => {
    const { getByText, getByLabelText } = render(
      <VoiceConfirmList
        items={items}
        notice="Phrase trop longue : seuls les 2 premiers événements ont été retenus."
        colorScheme="dark"
        detailsFor={(item) => (item.type === "miction" ? "Pipi" : item.details)}
        renderChoices={(item) => (item.needsDiaperChoice ? <Text>Avec couche</Text> : null)}
      />,
    );
    expect(getByLabelText("Phrase trop longue : seuls les 2 premiers événements ont été retenus.")).toBeTruthy();
    expect(getByLabelText("Ajouter : Miction, Pipi, maintenant")).toBeTruthy();
    expect(getByText("Avec couche")).toBeTruthy();
  });

  it("badge Supprimer pour une suppression", () => {
    const del = buildVoiceSummary(
      cmd({ type: "biberon", action: "delete", eventIdentifier: { type: "biberon", isLast: true } }),
      0,
      { now: NOW },
    );
    const { getByText } = render(<VoiceConfirmList items={[del]} colorScheme="light" />);
    expect(getByText("Supprimer")).toBeTruthy();
    expect(getByText("Vérifiez avant d'enregistrer")).toBeTruthy();
  });
});
