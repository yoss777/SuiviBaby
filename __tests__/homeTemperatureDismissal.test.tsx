import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { HomeSmartContent } from "@/components/suivibaby/home/HomeSmartContent";
import { useDismissedInsights } from "@/hooks/useDismissedInsights";
import { useSmartContent } from "@/hooks/useSmartContent";
import { withLiveToday } from "@/hooks/useWeeklyInsightEvents";
import { mergeOptimisticTemperatures } from "@/utils/mergeOptimisticTemperatures";

jest.mock("@/config/firebase", () => ({ db: {}, auth: {} }));
jest.mock("@/hooks/use-color-scheme", () => ({ useColorScheme: () => "light" }));
jest.mock("@/services/eventsService", () => ({}));
jest.mock("@/services/smartContentService", () => ({}));
jest.mock("@/services/childRepository", () => ({ listenToChildDoc: () => () => {} }));
jest.mock("@/components/suivibaby/dashboard", () => ({
  InsightCard: jest.requireActual("@/components/suivibaby/dashboard/InsightCard").InsightCard,
}));
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View: jest.requireActual("react-native").View },
  FadeOut: { duration: () => undefined },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: () => ({}),
}));
jest.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
  Gesture: { Pan: () => {
    const gesture = { activeOffsetX: () => gesture, failOffsetY: () => gesture, onUpdate: () => gesture, onEnd: () => gesture };
    return gesture;
  } },
}));

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  jest.mocked(AsyncStorage.getItem).mockImplementation(async (key) => storage.get(key) ?? null);
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => { storage.set(key, value); });
});
afterEach(() => jest.restoreAllMocks());

const birth = new Date(2024, 0, 1);
const today = new Date(2026, 11, 20, 12);
const measurement = { id: "server-id", idempotencyKey: "create-a", type: "temperature", date: today, valeur: 39 };
const title = "Température élevée enregistrée";
const events = withLiveToday([], [measurement], today);

function Home({ uid = "p1", child = "c1", data = events, birthDate = birth }: {
  uid?: string; child?: string; data?: typeof events; birthDate?: Date | null;
}) {
  const { ids, dismiss } = useDismissedInsights(uid, child);
  const content = useSmartContent({
    events: data, childId: child, babyName: "Léa", babyBirthDate: birthDate,
    dismissedInsightIds: ids, tipsEnabled: false, insightsEnabled: false, correlationsEnabled: false,
  });
  return (
    <HomeSmartContent
      smartContent={content} dismissedInsightIds={ids} onDismissInsight={dismiss}
      hasAnyTodayData activeChildBirthDate={birthDate} colorScheme="light"
      StaggeredCard={React.Fragment} onOpenInsightTip={jest.fn()} onShowMilestonesModal={jest.fn()}
    />
  );
}

describe("Accueil — fermeture de la carte température", () => {
  beforeEach(() => jest.useFakeTimers({ now: today }));
  afterEach(() => jest.useRealTimers());

  it("mémorise la croix dès l'appui et ne réaffiche pas la mesure après remontage", async () => {
    const view = render(<Home />);
    fireEvent.press(await screen.findByLabelText("Masquer"));
    expect(screen.queryByText(title)).toBeNull();
    expect(storage.size).toBe(1);
    view.unmount();
    jest.setSystemTime(new Date(today.getTime() + 60_000));
    const reopened = render(<Home />);
    expect(screen.queryByText(title)).toBeNull();
    await act(async () => {});
    expect(screen.queryByText(title)).toBeNull();
    reopened.rerender(<Home data={[...events, { id: "meal", type: "biberon", date: today }]} />);
    expect(screen.queryByText(title)).toBeNull();
    reopened.rerender(<Home uid="p2" />);
    expect(await screen.findByText(title)).toBeTruthy();
    reopened.rerender(<Home child="c2" />);
    expect(await screen.findByText(title)).toBeTruthy();
  });

  it("conserve le masquage après confirmation hors ligne et signale une nouvelle mesure même identique", async () => {
    const pending = mergeOptimisticTemperatures<typeof events[number]>([], [{
      tempId: "local", operation: "create", status: "queued_offline", event: measurement,
    }], (date) => date);
    const view = render(<Home data={pending} />);
    fireEvent.press(await screen.findByLabelText("Masquer"));
    view.rerender(<Home />);
    expect(screen.queryByText(title)).toBeNull();
    const another = { ...measurement, id: "second", idempotencyKey: "create-b" };
    view.rerender(<Home data={[...events, another]} />);
    expect(screen.getByText(title)).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Masquer"));
    view.rerender(<Home data={[...events, another, { ...another, id: "third", idempotencyKey: "create-c", valeur: 38.5 }]} />);
    expect(screen.getByText(/38.5 °C/)).toBeTruthy();
  });

  it("réaffiche une valeur corrigée et conserve les alertes protégées sans croix", async () => {
    const view = render(<Home />);
    fireEvent.press(await screen.findByLabelText("Masquer"));
    view.rerender(<Home data={[{ ...measurement, valeur: 39.5 }]} />);
    expect(screen.getByText(/39.5 °C/)).toBeTruthy();
    view.rerender(<Home birthDate={null} />);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByLabelText("Masquer")).toBeNull();
  });

  it("affiche l'alerte si la lecture du téléphone échoue", async () => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error("storage"));
    render(<Home />);
    expect(await screen.findByText(title)).toBeTruthy();
  });
});
