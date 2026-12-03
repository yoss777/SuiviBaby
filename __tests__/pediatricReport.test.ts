// Rapport pour le pédiatre, jalon 1 (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md) :
// agrégation pure, courbes SVG et gabarit HTML.
import {
  ageInDays,
  buildPediatricReport,
  formatAge,
  formatNumber,
  localDayKey,
  localDaysBetween,
  omsBand,
  type PediatricReportInput,
  type ReportEvent,
} from "@/utils/pediatricReportAggregate";
import { buildGrowthSvg } from "@/utils/pediatricReportGrowthSvg";
import {
  OMS_CARNET_NOTE,
  REPORT_DISCLAIMER,
  renderPediatricReportHtml,
} from "@/utils/pediatricReportHtml";
import { escapeHtml } from "@/utils/htmlEscape";
import { OMS_PERCENTILES } from "@/constants/omsPercentiles";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

function input(over: Partial<PediatricReportInput> = {}): PediatricReportInput {
  return {
    child: { name: "Léo", birthDate: at(2026, 9, 1, 0), sex: "male", allergies: ["Lait"] },
    events: [],
    growthEvents: [],
    period: { from: at(2026, 11, 1, 0), to: at(2026, 11, 14, 23, 59) },
    generatedAt: at(2026, 11, 15, 9, 30),
    ...over,
  };
}

describe("jours locaux et âges", () => {
  it("découpe en jours calendaires, y compris au passage à l'heure d'hiver (25/10/2026)", () => {
    const days = localDaysBetween(at(2026, 10, 24, 0), at(2026, 10, 26, 23));
    expect(days.map(localDayKey)).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
  });

  it("et au passage à l'heure d'été (29/03/2026)", () => {
    const days = localDaysBetween(at(2026, 3, 28, 0), at(2026, 3, 30, 1));
    expect(days.map(localDayKey)).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
  });

  it("calcule l'âge en jours et en libellé français", () => {
    expect(ageInDays(at(2026, 9, 1, 0), at(2026, 9, 11, 23))).toBe(10);
    expect(formatAge(at(2026, 9, 1), at(2026, 9, 10))).toBe("9 jours");
    expect(formatAge(at(2026, 9, 1), at(2026, 12, 13))).toBe("3 mois et 12 jours");
    expect(formatAge(at(2025, 1, 15), at(2027, 3, 15))).toBe("2 ans et 2 mois");
  });

  it("formate les nombres à la française", () => {
    expect(formatNumber(38.5, 1)).toBe("38,5");
    expect(formatNumber(4.2, 3)).toBe("4,2");
    expect(formatNumber(120, 0)).toBe("120");
  });
});

describe("plages de percentiles OMS (jamais un percentile calculé)", () => {
  const p = OMS_PERCENTILES.male.poids;
  it("situe une valeur dans sa plage", () => {
    expect(omsBand("male", "poids", 60, p.p50[60])).toBe("entre P15 et P85");
    expect(omsBand("male", "poids", 60, p.p3[60] - 0.1)).toBe("inférieur à P3");
    expect(omsBand("male", "poids", 60, p.p97[60] + 0.1)).toBe("supérieur à P97");
  });
  it("ne dit rien sans sexe, sans valeur ou au-delà de 24 mois", () => {
    expect(omsBand(null, "poids", 60, 5)).toBeUndefined();
    expect(omsBand("male", "poids", 60, undefined)).toBeUndefined();
    expect(omsBand("male", "poids", 800, 12)).toBeUndefined();
  });
});

describe("buildPediatricReport", () => {
  const ev = (type: string, date: Date, fields: Record<string, unknown> = {}): ReportEvent => ({
    type,
    date,
    userId: "u-parent",
    ...fields,
  });

  it("compte jours couverts et jours sans saisie (absence de saisie, pas zéro)", () => {
    const model = buildPediatricReport(
      input({ events: [ev("tetee", at(2026, 11, 2)), ev("miction", at(2026, 11, 3))] }),
    );
    expect(model.quality).toMatchObject({ daysInPeriod: 14, daysWithEntries: 2, daysWithoutEntries: 12 });
  });

  it("sépare allaitement, lait infantile et lait maternel au biberon", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("tetee", at(2026, 11, 2, 8)),
          ev("tetee", at(2026, 11, 2, 11)),
          ev("biberon", at(2026, 11, 2, 14), { quantite: 120, typeBiberon: "lait_infantile" }),
          ev("biberon", at(2026, 11, 2, 18), { quantite: 90, typeBiberon: "lait_maternel" }),
          ev("biberon", at(2026, 11, 2, 19), { quantite: 50, typeBiberon: "eau" }),
        ],
      }),
    );
    const week = model.feeding.weekly[0];
    expect(week.daysWithEntries).toBe(1);
    expect(week.teteesPerDay).toBe(2);
    expect(week.laitInfantileMlPerDay).toBe(120);
    expect(week.laitMaternelBiberonMlPerDay).toBe(90);
  });

  it("garde TOUTES les températures, avec la voie de mesure, sans seuil", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("temperature", at(2026, 11, 4, 20), { valeur: 37.8, modePrise: "axillaire" }),
          ev("temperature", at(2026, 11, 5, 7), { valeur: 38.6, modePrise: "rectale" }),
        ],
      }),
    );
    expect(model.temperatures.map((t) => [t.valeur, t.modePrise])).toEqual([
      [37.8, "axillaire"],
      [38.6, "rectale"],
    ]);
  });

  it("recopie les médicaments sans calcul et liste vaccins et vitamines", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("medicament", at(2026, 11, 6, 9), { nomMedicament: "Doliprane", dosage: "2,4 ml", voie: "orale" }),
          ev("vaccin", at(2026, 11, 7), { nomVaccin: "Hexavalent" }),
          ev("vitamine", at(2026, 11, 7), { nomVitamine: "Vitamine D", dosage: "1 goutte" }),
        ],
      }),
    );
    expect(model.medications[0]).toMatchObject({ nom: "Doliprane", dosage: "2,4 ml", voie: "orale" });
    expect(model.immunizations.map((i) => i.kind)).toEqual(["vaccin", "vitamine"]);
  });

  it("reprend nouveaux aliments, couleurs des selles et cododo tels que saisis", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("solide", at(2026, 11, 8), { nouveauAliment: true, nomNouvelAliment: "avocat", reaction: "legere", allergenes: [] }),
          ev("selle", at(2026, 11, 8), { couleur: "jaune" }),
          ev("selle", at(2026, 11, 9), { couleur: "jaune" }),
          ev("selle", at(2026, 11, 9), { couleur: "verte" }),
          ev("sommeil", at(2026, 11, 9, 22), { duree: 360, location: "cododo", isNap: false }),
        ],
      }),
    );
    expect(model.feeding.newFoods[0]).toMatchObject({ nom: "avocat", reaction: "legere" });
    expect(model.diapers.stoolColors).toEqual([
      { couleur: "jaune", count: 2 },
      { couleur: "verte", count: 1 },
    ]);
    expect(model.sleep.cododoCount).toBe(1);
  });

  it("ignore les événements hors période et n'affiche que des rôles, jamais des noms", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("tetee", at(2026, 10, 30)),
          { type: "tetee", date: at(2026, 11, 3), userId: "u-nounou" },
          ev("tetee", at(2026, 11, 3)),
        ],
        authorRoles: { "u-parent": "parent", "u-nounou": "nounou" },
      }),
    );
    expect(model.quality.daysWithEntries).toBe(1);
    expect(model.header.authorRoles).toEqual(["nounou", "parent"]);
  });

  it("tableau de croissance depuis la naissance, avec plages et points ≤ 24 mois", () => {
    const model = buildPediatricReport(
      input({
        growthEvents: [
          { type: "croissance", date: at(2026, 9, 1), poidsKg: 3.4, tailleCm: 50 },
          { type: "croissance", date: at(2026, 11, 1), poidsKg: 5.6, tailleCm: 58, teteCm: 39 },
        ],
      }),
    );
    expect(model.growth.rows).toHaveLength(2);
    expect(model.growth.rows[1].bands.poids).toMatch(/^entre|^inférieur|^supérieur/);
    expect(model.growth.points.poids).toHaveLength(2);
    expect(model.growth.points.tete).toHaveLength(1);
  });

  it("marque « non saisi » un jour sans saisie dans le détail des 7 jours, jamais 0", () => {
    const model = buildPediatricReport(input({ events: [ev("tetee", at(2026, 11, 13))] }));
    const days = model.feeding.last7Days;
    expect(days.find((d) => d.dayKey === "2026-11-13")?.hasEntries).toBe(true);
    expect(days.find((d) => d.dayKey === "2026-11-14")?.hasEntries).toBe(false);
    const html = renderPediatricReportHtml(model);
    expect(html).toContain("non saisi");
  });

  it("borne les notes du parent à 2 000 caractères", () => {
    const model = buildPediatricReport(input({ parentNotes: "x".repeat(2500) }));
    expect(model.parentNotes).toHaveLength(2000);
  });
});

describe("courbes SVG", () => {
  it("dessine les repères P3 à P97 étiquetés, les points de l'enfant, titre et description", () => {
    const svg = buildGrowthSvg("female", "poids", [
      { ageDays: 0, value: 3.2 },
      { ageDays: 60, value: 5.1 },
    ]) as string;
    for (const label of ["P3", "P15", "P50", "P85", "P97"]) expect(svg).toContain(`>${label}<`);
    expect(svg).toContain("<title");
    expect(svg).toContain("<desc");
    expect(svg.match(/<circle/g)).toHaveLength(2);
    expect(svg).toContain('stroke-dasharray="2 3"'); // traits distincts, pas la seule couleur
    expect(svg).not.toMatch(/#(?:f00|ff0000|0f0|00ff00|ef4444|22c55e)/i);
  });

  it("ne dessine rien sans sexe ou sans mesure", () => {
    expect(buildGrowthSvg(null, "poids", [{ ageDays: 10, value: 4 }])).toBeNull();
    expect(buildGrowthSvg("male", "taille", [])).toBeNull();
  });
});

describe("gabarit HTML", () => {
  const evil = `Léo<script>alert(1)</script><img src="https://evil.example/x.png">`;
  const model = buildPediatricReport(
    input({
      child: { name: evil, birthDate: at(2026, 9, 1, 0), sex: "male", allergies: ["<b>Lait</b>"] },
      events: [
        { type: "medicament", date: at(2026, 11, 6), userId: "u", nomMedicament: "<img src=x onerror=alert(1)>" },
        { type: "symptome", date: at(2026, 11, 6), userId: "u", symptomes: ["<script>"] },
      ],
      parentNotes: "Question : <a href='https://x'>lien</a>",
    }),
  );
  const html = renderPediatricReportHtml(model);

  it("échappe toute saisie libre : aucun script, aucune image distante", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<a\s/i);
    expect(html).toContain(escapeHtml(evil));
  });

  it("déclare une CSP sans ressource distante, la langue et un titre sans prénom", () => {
    expect(html).toContain(`http-equiv="Content-Security-Policy"`);
    expect(html).toContain("default-src 'none'");
    // Les adresses saisies restent du texte échappé : aucun attribut ne charge l'extérieur.
    expect(html).not.toMatch(/\b(?:src|href)\s*=\s*["']?https?:/i);
    expect(html).toContain(`<html lang="fr">`);
    expect(html).toMatch(/<title>Rapport pour le pédiatre<\/title>/);
  });

  it("porte l'avertissement, la mention OMS/carnet et aucun vocabulaire d'interprétation", () => {
    expect(html).toContain(REPORT_DISCLAIMER);
    expect(html).toContain(OMS_CARNET_NOTE);
    expect(html).not.toMatch(/anormal|alerte|urgent|à surveiller|en retard|inquiétant/i);
  });

  it("structure les tableaux (thead, scope, caption) et utilise des tailles en points", () => {
    expect(html).toContain("<thead>");
    expect(html).toContain('scope="col"');
    expect(html).toContain("<caption>");
    expect(html).toMatch(/font-size: 11pt/);
  });
});
