// Toucher de notification : jamais appliqué avant la fin du démarrage (biométrie,
// consentement), une seule fois par notification, jamais au compte suivant.
import {
  __resetNotificationTapsForTests,
  clearNotificationTaps,
  completeNotificationTap,
  peekNotificationTap,
  markAppNotReady,
  markAppReady,
  queueNotificationTap,
  subscribeNotificationTaps,
  takeNotificationTap,
} from "@/services/notificationTapStore";

const tap = { key: "n1:1", childId: "c2", route: "/settings/exams?childId=c2" };

beforeEach(() => __resetNotificationTapsForTests());

describe("notificationTapStore", () => {
  it("lancement à froid : gardé jusqu'à la fin du démarrage, puis appliqué une fois", () => {
    const listener = jest.fn();
    subscribeNotificationTaps(listener);
    queueNotificationTap(tap);
    expect(takeNotificationTap()).toBeNull(); // démarrage en cours
    markAppReady();
    expect(listener).toHaveBeenCalled();
    expect(takeNotificationTap()).toMatchObject(tap);
    expect(takeNotificationTap()).toBeNull();
  });

  it("même notification revue (écran remonté, lecture à froid puis écouteur) : ignorée", () => {
    markAppReady();
    queueNotificationTap(tap);
    takeNotificationTap();
    queueNotificationTap(tap);
    expect(takeNotificationTap()).toBeNull();
  });

  it("démarrage relancé : attend de nouveau la fin", () => {
    markAppReady();
    markAppNotReady();
    queueNotificationTap(tap);
    expect(takeNotificationTap()).toBeNull();
  });

  it("déconnexion : le toucher de l'ancien compte est oublié", () => {
    queueNotificationTap(tap);
    clearNotificationTaps();
    markAppReady();
    expect(takeNotificationTap()).toBeNull();
  });

  it("enfant pas encore chargé : le toucher reste en attente tant qu'il n'est pas terminé", () => {
    markAppReady();
    queueNotificationTap(tap);
    expect(peekNotificationTap()?.key).toBe(tap.key); // regardé, pas retiré
    expect(peekNotificationTap()?.key).toBe(tap.key); // toujours là au nouvel essai
    expect(peekNotificationTap()?.queuedAt).toEqual(expect.any(Number));
    completeNotificationTap(tap.key);
    expect(peekNotificationTap()).toBeNull();
    queueNotificationTap(tap); // même notification revue : ignorée
    expect(peekNotificationTap()).toBeNull();
  });
});
