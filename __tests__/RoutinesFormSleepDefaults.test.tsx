// Sommeil : lieu « lit » proposé pour un nouveau sommeil, qualité laissée au
// choix ; en modification, un lieu, une qualité ou une note vidés sont
// effacés (null) au lieu de garder l'ancienne valeur.
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";

import { RoutinesForm } from "@/components/forms/RoutinesForm";
import { FormGuardContext } from "@/components/forms/formGuard";
import { ajouterEvenementOptimistic, modifierEvenementOptimistic } from "@/services/eventsService";

jest.mock("@/hooks/use-color-scheme", () => ({ useColorScheme: () => "light" }));
jest.mock("@/contexts/BabyContext", () => ({
  useBaby: () => ({ activeChild: { id: "c1", name: "Léa" } }),
}));
jest.mock("@/contexts/ModalContext", () => ({
  useModal: () => ({ showAlert: jest.fn(), showConfirm: jest.fn() }),
}));
jest.mock("@/contexts/ToastContext", () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));
jest.mock("@/contexts/SuccessAnimationContext", () => ({
  useSuccessAnimation: () => ({ showSuccess: jest.fn() }),
}));
jest.mock("@/services/eventsService", () => ({
  ajouterEvenementOptimistic: jest.fn(),
  modifierEvenementOptimistic: jest.fn(),
  supprimerEvenement: jest.fn(),
  obtenirEvenements: jest.fn(() => Promise.resolve([])),
}));
jest.mock("@/components/ui/DateTimeSectionRow", () => ({ DateTimeSectionRow: () => null }));

const add = ajouterEvenementOptimistic as jest.Mock;
const update = modifierEvenementOptimistic as jest.Mock;
const selected = (label: string) => screen.getByLabelText(label).props.accessibilityState?.selected === true;

const renderForm = (props: Partial<React.ComponentProps<typeof RoutinesForm>>, setDirty = jest.fn()) =>
  render(
    <FormGuardContext.Provider value={{ setDirty, setDiscardHandler: jest.fn() }}>
      <RoutinesForm isSubmitting={false} setIsSubmitting={jest.fn()} sommeilEnCours={null} {...props} />
    </FormGuardContext.Provider>,
  );

const start = new Date(2026, 11, 10, 13, 0);
const end = new Date(2026, 11, 10, 14, 30);
const sleep = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  type: "sommeil" as const,
  date: start,
  heureDebut: start,
  heureFin: end,
  isNap: true,
  ...over,
});

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.useRealTimers());

describe("nouveau sommeil", () => {
  it("lit présélectionné, aucune qualité", () => {
    renderForm({ initialType: "sommeil", initialSleepMode: "nap" });
    expect(selected("lit")).toBe(true);
    expect(selected("paisible")).toBe(false);
    expect(selected("agité")).toBe(false);
  });

  it("lit désélectionnable", () => {
    renderForm({ initialType: "sommeil", initialSleepMode: "nap" });
    fireEvent.press(screen.getByLabelText("lit"));
    expect(selected("lit")).toBe(false);
  });

  it("formulaire non touché : pas « modifié » (pas de demande d'abandon)", () => {
    const setDirty = jest.fn();
    renderForm({ initialType: "sommeil", initialSleepMode: "nap" }, setDirty);
    expect(setDirty).not.toHaveBeenCalledWith(true);
  });

  it("enregistré avec le lieu lit et sans qualité", async () => {
    // Heure fixe : après 20 h, une sieste « maintenant » demande d'abord
    // « Plutôt une nuit ? » et le test échouait chaque soir.
    jest.useFakeTimers({ now: new Date(2026, 11, 10, 14, 0) });
    renderForm({ initialType: "sommeil", initialSleepMode: "nap" });
    fireEvent.press(screen.getByLabelText("Ajouter"));
    await waitFor(() => expect(add).toHaveBeenCalled());
    const data = add.mock.calls[0][1];
    expect(data.location).toBe("lit");
    expect(data).not.toHaveProperty("quality");
    jest.useRealTimers();
  });
});

describe("modification d'un sommeil", () => {
  it("garde le lieu et la qualité enregistrés, vides compris", () => {
    renderForm({ editData: sleep({ location: "poussette", quality: "agité" }) });
    expect(selected("poussette")).toBe(true);
    expect(selected("agité")).toBe(true);
    expect(selected("lit")).toBe(false);
  });

  it("sommeil enregistré sans lieu : rien n'est imposé", () => {
    renderForm({ editData: sleep() });
    expect(selected("lit")).toBe(false);
    expect(selected("paisible")).toBe(false);
  });

  it("lieu et qualité désélectionnés : effacés (null) à l'enregistrement", async () => {
    renderForm({ editData: sleep({ location: "poussette", quality: "agité", note: "réveil" }) });
    fireEvent.press(screen.getByLabelText("poussette"));
    fireEvent.press(screen.getByLabelText("agité"));
    fireEvent.press(screen.getByLabelText("Enregistrer"));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const data = update.mock.calls[0][2];
    expect(data.location).toBeNull();
    expect(data.quality).toBeNull();
    expect(data.note).toBe("réveil"); // note non touchée : gardée
  });

  it("champs absents et non touchés : rien n'est envoyé pour eux", async () => {
    renderForm({ editData: sleep() });
    fireEvent.press(screen.getByLabelText("Enregistrer"));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const data = update.mock.calls[0][2];
    expect(data).not.toHaveProperty("location");
    expect(data).not.toHaveProperty("quality");
    expect(data).not.toHaveProperty("note");
  });
});
