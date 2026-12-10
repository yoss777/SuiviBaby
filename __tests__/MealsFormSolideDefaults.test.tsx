// Solides : type proposé selon le moment (céréales au petit-déjeuner, yaourt
// au goûter, purée sinon) tant que l'utilisateur n'a pas choisi de type ; une
// modification garde le type enregistré.
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";

import { MealsForm } from "@/components/forms/MealsForm";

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
}));
jest.mock("@/components/ui/DateTimeSectionRow", () => ({ DateTimeSectionRow: () => null }));
jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Warning: "warning" },
}));

const selected = (label: string) => screen.getByLabelText(label).props.accessibilityState?.selected === true;

const renderForm = (props: Partial<React.ComponentProps<typeof MealsForm>> = {}) =>
  render(
    <MealsForm
      initialType="solide"
      onSuccess={jest.fn()}
      onCancel={jest.fn()}
      isSubmitting={false}
      setIsSubmitting={jest.fn()}
      {...props}
    />,
  );

const at = (h: number) => jest.useFakeTimers({ now: new Date(2026, 11, 10, h, 0), advanceTimers: true });
afterEach(() => jest.useRealTimers());

describe("nouveau repas solide", () => {
  it("à 8 h : céréales", () => {
    at(8);
    renderForm();
    expect(selected("Type Céréales")).toBe(true);
  });

  it("à 16 h : yaourt", () => {
    at(16);
    renderForm();
    expect(selected("Type Yaourt")).toBe(true);
  });

  it("à 12 h : purée", () => {
    at(12);
    renderForm();
    expect(selected("Type Purée")).toBe(true);
  });

  it("changer de moment change le type proposé", () => {
    at(12);
    renderForm();
    fireEvent.press(screen.getByLabelText("Moment Goûter"));
    expect(selected("Type Yaourt")).toBe(true);
    fireEvent.press(screen.getByLabelText("Moment Petit-déjeuner"));
    expect(selected("Type Céréales")).toBe(true);
  });

  it("un type choisi à la main n'est plus remplacé par le moment", () => {
    at(12);
    renderForm();
    fireEvent.press(screen.getByLabelText("Type Compote"));
    fireEvent.press(screen.getByLabelText("Moment Goûter"));
    expect(selected("Type Compote")).toBe(true);
    expect(selected("Type Yaourt")).toBe(false);
  });
});

describe("modification d'un repas solide", () => {
  it("garde le type enregistré, même si le moment change", () => {
    at(8);
    const date = new Date(2026, 11, 10, 8, 0);
    renderForm({
      editData: { id: "m1", type: "solide", date, typeSolide: "compote", momentRepas: "petit_dejeuner" } as never,
    });
    expect(selected("Type Compote")).toBe(true);
    fireEvent.press(screen.getByLabelText("Moment Goûter"));
    expect(selected("Type Compote")).toBe(true);
  });
});
