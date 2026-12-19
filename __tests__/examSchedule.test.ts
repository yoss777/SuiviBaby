// Calendrier des examens obligatoires : table officielle et calcul pur
// (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md).
import { MANDATORY_EXAMS, MANDATORY_EXAM_KEYS } from "@/constants/mandatoryExams";
import {
  addMonthsClamped,
  computeExamSchedule,
  examForHomeCard,
  examReminderDate,
  lastExamDoneAt,
  nextExam,
} from "@/utils/examSchedule";

const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h);
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const byKey = (s: ReturnType<typeof computeExamSchedule>, k: string) => s.find((e) => e.key === k)!;

describe("table officielle (arrêté de 2019 modifié en 2024)", () => {
  it("compte 20 examens à clés uniques, dont 3 avec certificat", () => {
    expect(MANDATORY_EXAMS).toHaveLength(20);
    expect(new Set(MANDATORY_EXAM_KEYS).size).toBe(20);
    expect(MANDATORY_EXAMS.filter((e) => e.certificate).map((e) => e.key)).toEqual(["j8", "m9", "m24"]);
  });
  it("n'a plus l'examen de fin du 1er mois et contient celui de la 7e année", () => {
    expect(MANDATORY_EXAM_KEYS).not.toContain("m1");
    expect(MANDATORY_EXAM_KEYS).toContain("a7");
  });
  it("ne contient aucun vocabulaire de statut négatif", () => {
    const text = JSON.stringify(MANDATORY_EXAMS);
    expect(text).not.toMatch(/retard|manqu|urgent/i);
  });
});

describe("computeExamSchedule", () => {
  const birth = at(2026, 9, 15, 0);

  it("convertit les périodes officielles en dates (jours locaux)", () => {
    const s = computeExamSchedule(birth, {}, at(2026, 9, 15));
    expect([key(byKey(s, "j8").periodFrom), key(byKey(s, "j8").periodTo)]).toEqual(["2026-09-15", "2026-09-23"]);
    expect([key(byKey(s, "s2").periodFrom), key(byKey(s, "s2").periodTo)]).toEqual(["2026-09-23", "2026-09-29"]);
    // « au cours du 2e mois » : entre 1 et 2 mois révolus.
    expect([key(byKey(s, "m2").periodFrom), key(byKey(s, "m2").periodTo)]).toEqual(["2026-10-15", "2026-11-14"]);
    expect([key(byKey(s, "m24").periodFrom), key(byKey(s, "m24").periodTo)]).toEqual(["2028-08-15", "2028-10-14"]);
    expect([key(byKey(s, "a15").periodFrom), key(byKey(s, "a15").periodTo)]).toEqual(["2041-09-15", "2042-09-14"]);
  });

  it("gère une naissance le 31 (fin de mois bornée)", () => {
    expect(key(addMonthsClamped(at(2026, 1, 31, 0), 1))).toBe("2026-02-28");
    const s = computeExamSchedule(at(2026, 1, 31, 0), {}, at(2026, 2, 1));
    expect(key(byKey(s, "m2").periodFrom)).toBe("2026-02-28");
  });

  it("garde des jours entiers au passage à l'heure d'hiver", () => {
    const s = computeExamSchedule(at(2026, 10, 20, 0), {}, at(2026, 10, 20));
    expect(key(byKey(s, "j8").periodTo)).toBe("2026-10-28");
    expect(byKey(s, "j8").periodTo.getHours()).toBe(23);
  });

  it("statuts : noté, masqué, en cours, à venir, non noté (jamais « en retard »)", () => {
    const s = computeExamSchedule(
      birth,
      { j8: { doneAt: at(2026, 9, 20) }, s2: { hidden: true } },
      at(2026, 11, 20),
    );
    expect(byKey(s, "j8").status).toBe("done");
    expect(byKey(s, "s2").status).toBe("hidden");
    expect(byKey(s, "m2").status).toBe("notNoted");
    expect(byKey(s, "m3").status).toBe("current");
    expect(byKey(s, "m4").status).toBe("upcoming");
  });

  it("prochain examen, carte d'accueil de J-7 à la fin de la période, dernier examen noté", () => {
    const records = { j8: { doneAt: at(2026, 9, 20) }, s2: { doneAt: at(2026, 9, 27) } };
    const before = computeExamSchedule(birth, records, at(2026, 10, 5));
    expect(nextExam(before)?.key).toBe("m2");
    expect(examForHomeCard(before, at(2026, 10, 5))).toBeNull(); // J-10
    const soon = computeExamSchedule(birth, records, at(2026, 10, 9));
    expect(examForHomeCard(soon, at(2026, 10, 9))?.key).toBe("m2"); // J-6
    expect(key(lastExamDoneAt(soon, at(2026, 10, 9)) as Date)).toBe("2026-09-27");
  });

  it("rappel : 3 jours avant le début de la période à 10 h, seulement s'il est à venir", () => {
    const s = computeExamSchedule(birth, {}, at(2026, 10, 1));
    const r = examReminderDate(byKey(s, "m2"), at(2026, 10, 1)) as Date;
    expect(key(r)).toBe("2026-10-12");
    expect(r.getHours()).toBe(10);
    expect(examReminderDate(byKey(s, "j8"), at(2026, 10, 1))).toBeNull();
    expect(examReminderDate(byKey(s, "m2"), at(2026, 10, 13))).toBeNull(); // déjà passé
  });
});
