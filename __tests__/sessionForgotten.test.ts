// A02 : au Journal, une session sans fin depuis 24 h ou plus est « oubliée ? ».
import { isForgottenSession } from "@/utils/sessionLimits";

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
