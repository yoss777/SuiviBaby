// Texte du compteur de recréations du rapport offert (revue du 08/12, P1 28).
import type { UsageQuotaStatus } from "@/services/premiumUsageService";
import { pediatricReportStatusText } from "@/utils/pediatricReportStatusText";

const base: UsageQuotaStatus = {
  feature: "pediatricReport",
  allowed: false,
  isUnlimited: false,
  used: 1,
  limit: 1,
  remaining: 0,
  resetDate: null,
};
const UNTIL = new Date(2026, 11, 15, 12).getTime();

describe("pediatricReportStatusText", () => {
  it("erreur de vérification : message prudent, PDF toujours possible", () => {
    expect(pediatricReportStatusText(null, true)).toMatch(/^Impossible de vérifier/);
  });

  it("pas encore d'état : rien", () => {
    expect(pediatricReportStatusText(null, false)).toBeNull();
  });

  it("Premium : illimité", () => {
    expect(pediatricReportStatusText({ ...base, isUnlimited: true }, false)).toBe("Premium : rapports illimités.");
  });

  it("rapport offert disponible : annonce les 3 recréations en 7 jours", () => {
    expect(pediatricReportStatusText({ ...base, allowed: true }, false)).toContain("recréer 3 fois en 7 jours");
  });

  it.each([3, 2, 1])("recréations restantes (%i) : compteur et date limite", (n) => {
    const text = pediatricReportStatusText({ ...base, usedForChild: true, recreationsLeft: n, recreateUntil: UNTIL }, false);
    expect(text).toMatch(new RegExp(`^Rapport offert utilisé\\. Vous pouvez encore le recréer ${n} fois, jusqu'au .*15.*décembre.*2026`));
  });

  it("recréations épuisées dans le délai", () => {
    expect(pediatricReportStatusText({ ...base, usedForChild: true, recreationsLeft: 0, recreateUntil: UNTIL }, false)).toBe(
      "Les 3 recréations du rapport offert de cet enfant sont utilisées.",
    );
  });

  it("délai dépassé (plus de date) : rapport déjà utilisé", () => {
    expect(pediatricReportStatusText({ ...base, usedForChild: true, recreationsLeft: 0, recreateUntil: null }, false)).toBe(
      "Le rapport offert pour cet enfant a déjà été utilisé.",
    );
  });

  it("rapports offerts du compte épuisés (autre enfant)", () => {
    expect(pediatricReportStatusText({ ...base, usedForChild: false }, false)).toBe(
      "Les rapports offerts de ce compte ont déjà été utilisés.",
    );
  });
});
