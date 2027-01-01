// A02 : au Journal, une session sans fin depuis 24 h ou plus est « oubliée ? ».
import { isForgottenSession } from "@/utils/sessionLimits";
import { isStaleSession } from "@/utils/forgottenSession";

const H = 3600_000;
const NOW = new Date(2027, 0, 1, 10, 30).getTime();

it("moins de 24 h : encore en cours", () => {
  expect(isForgottenSession(NOW - 23 * H - 59 * 60_000, NOW)).toBe(false);
});

it("24 h et plus : oubliée (ex. 100h12)", () => {
  expect(isForgottenSession(NOW - 24 * H, NOW)).toBe(true);
  expect(isForgottenSession(NOW - (100 * H + 12 * 60_000), NOW)).toBe(true);
});

it("début invalide : jamais oubliée", () => {
  expect(isForgottenSession(Number.NaN, NOW)).toBe(false);
});

describe("isStaleSession : même seuil que l'Accueil et le widget", () => {
  it("sieste : oubliée à partir de 6 h, pas avant", () => {
    expect(isStaleSession(NOW - 5 * H, "nap", NOW)).toBe(false);
    expect(isStaleSession(NOW - 10 * H, "nap", NOW)).toBe(true);
  });
  it("nuit : 10 h reste une nuit normale", () => {
    expect(isStaleSession(NOW - 10 * H, "night", NOW)).toBe(false);
    expect(isStaleSession(NOW - 16 * H, "night", NOW)).toBe(true);
  });
});
