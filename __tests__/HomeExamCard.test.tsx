// Carte d'accueil du calendrier des examens : affichage selon le rôle, rappel J-3
// seulement pour un Parent, jamais avant que le réglage et les examens soient lus.
import { act, fireEvent, render } from "@testing-library/react-native";

const mockUseExams = jest.fn();
const mockSync = jest.fn();
const mockEnsure = jest.fn();
const mockGetPermissions = jest.fn();
const mockPush = jest.fn();

jest.mock("@/hooks/useExams", () => ({ useExams: (...a: unknown[]) => mockUseExams(...a) }));
jest.mock("@/services/examReminderService", () => ({ syncExamReminder: (...a: unknown[]) => mockSync(...a) }));
jest.mock("@/services/localNotificationService", () => ({
  ensureNotificationPermission: (...a: unknown[]) => mockEnsure(...a),
}));
jest.mock("expo-notifications", () => ({ getPermissionsAsync: (...a: unknown[]) => mockGetPermissions(...a) }));
jest.mock("expo-router", () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));

import { HomeExamCard } from "@/components/suivibaby/home/HomeExamCard";
import { computeExamSchedule } from "@/utils/examSchedule";

const birth = new Date(2026, 8, 15);
const at = (y: number, mo: number, d: number) => new Date(y, mo - 1, d, 12);

function setup(now: Date, extra: { records?: object | null; error?: boolean } = {}) {
  jest.setSystemTime(now);
  mockUseExams.mockReturnValue({
    schedule: computeExamSchedule(birth, {}, now),
    records: extra.records === undefined ? {} : extra.records,
    error: extra.error ?? false,
  });
}

const renderCard = (props: Partial<React.ComponentProps<typeof HomeExamCard>> = {}) =>
  render(
    <HomeExamCard childId="c1" birthDate={birth} isParent colorScheme="light" remindersEnabled {...props} />,
  );

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSync.mockResolvedValue(undefined);
  mockGetPermissions.mockResolvedValue({ status: "granted" });
});
afterEach(() => jest.useRealTimers());

describe("HomeExamCard", () => {
  it("rien hors de la fenêtre (avant J-7)", async () => {
    setup(at(2026, 10, 5));
    const r = renderCard();
    await act(async () => {});
    expect(r.toJSON()).toBeNull();
  });

  it("Parent en période : préparer la visite et noter l'examen", async () => {
    setup(at(2026, 10, 20));
    const r = renderCard();
    await act(async () => {});
    expect(r.getByText("Préparer la visite")).toBeTruthy();
    fireEvent.press(r.getByText("L’examen a eu lieu ?"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/settings/exams", params: { childId: "c1" } });
    expect(mockSync).toHaveBeenCalledWith("c1", expect.any(Array), true, undefined);
  });

  it("non-Parent : lecture seule, rappel annulé", async () => {
    setup(at(2026, 10, 20));
    const r = renderCard({ isParent: false });
    await act(async () => {});
    expect(r.queryByText("Préparer la visite")).toBeNull();
    expect(r.getByText("Voir les examens")).toBeTruthy();
    expect(mockSync).toHaveBeenCalledWith("c1", expect.any(Array), false, undefined);
  });

  it("rien n'est planifié tant que le réglage ou les examens notés ne sont pas lus", async () => {
    setup(at(2026, 10, 20));
    renderCard({ remindersEnabled: null });
    setup(at(2026, 10, 20), { records: null });
    renderCard();
    await act(async () => {});
    expect(mockSync).not.toHaveBeenCalled();
  });

  it("examens notés illisibles : pas de carte ni de rappel", async () => {
    setup(at(2026, 10, 20), { records: null, error: true });
    const r = renderCard();
    await act(async () => {});
    expect(r.toJSON()).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });

  it("autorisation jamais demandée : la carte la propose avant la période", async () => {
    mockGetPermissions.mockResolvedValue({ status: "undetermined" });
    mockEnsure.mockResolvedValue(true);
    setup(at(2026, 10, 10));
    const r = renderCard();
    await act(async () => {});
    await act(async () => {
      fireEvent.press(r.getByText("Recevoir un rappel 3 jours avant"));
    });
    expect(mockEnsure).toHaveBeenCalled();
    expect(r.queryByText("Recevoir un rappel 3 jours avant")).toBeNull();
  });
});

// Recette Samsung 1.0.30 : réactiver le réglage ne replanifiait rien sans relance.
import { setExamRemindersSetting, useExamRemindersSetting } from "@/services/examReminderSettingStore";

const Connected = () => {
  const enabled = useExamRemindersSetting();
  return <HomeExamCard childId="c1" birthDate={birth} isParent colorScheme="light" remindersEnabled={enabled} />;
};

describe("HomeExamCard branchée sur le réglage partagé", () => {
  afterEach(() => act(() => setExamRemindersSetting(null)));

  it("réglage coupé puis réactivé sans relance : le rappel est replanifié", async () => {
    setup(at(2026, 10, 20));
    render(<Connected />);
    await act(async () => {});
    expect(mockSync).not.toHaveBeenCalled(); // pas encore lu : rien planifié
    await act(async () => setExamRemindersSetting(false));
    expect(mockSync).toHaveBeenLastCalledWith("c1", expect.any(Array), false, undefined);
    await act(async () => setExamRemindersSetting(true));
    expect(mockSync).toHaveBeenLastCalledWith("c1", expect.any(Array), true, undefined);
    expect(mockSync).toHaveBeenCalledTimes(2);
  });

  it("déconnexion (réglage remis à « non lu ») : plus aucune planification", async () => {
    setup(at(2026, 10, 20));
    render(<Connected />);
    await act(async () => setExamRemindersSetting(true));
    mockSync.mockClear();
    await act(async () => setExamRemindersSetting(null));
    expect(mockSync).not.toHaveBeenCalled();
  });
});
