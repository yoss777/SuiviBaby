// Rapport pour le pédiatre : période « Depuis le dernier examen » (décision E3) :
// du jour de l'examen à aujourd'hui, 7 jours au moins, 12 mois au plus.
import { MIN_SINCE_EXAM_DAYS, periodSinceExam } from "@/utils/pediatricReportAggregate";

const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h);
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const now = at(2026, 12, 3, 15);

describe("periodSinceExam", () => {
  it("du jour de l'examen (minuit local) à la fin d'aujourd'hui", () => {
    const p = periodSinceExam(at(2026, 10, 24, 9), now);
    expect(key(p.from)).toBe("2026-10-24");
    expect(p.from.getHours()).toBe(0);
    expect(key(p.to)).toBe("2026-12-03");
    expect(p.to.getHours()).toBe(23);
  });

  it(`au moins ${MIN_SINCE_EXAM_DAYS} jours (examen récent, du jour ou futur)`, () => {
    for (const d of [at(2026, 12, 3, 8), at(2026, 12, 1), at(2026, 12, 10)]) {
      expect(key(periodSinceExam(d, now).from)).toBe("2026-11-27");
    }
    expect(key(periodSinceExam(at(2026, 11, 27), now).from)).toBe("2026-11-27"); // borne
  });

  it("au plus 12 mois", () => {
    expect(key(periodSinceExam(at(2024, 10, 1), now).from)).toBe("2025-12-04");
  });

  it("reste à minuit local au travers du passage à l'heure d'hiver", () => {
    const p = periodSinceExam(at(2026, 10, 20, 10), at(2026, 11, 2, 10));
    expect(key(p.from)).toBe("2026-10-20");
    expect(p.from.getHours()).toBe(0);
  });
});
