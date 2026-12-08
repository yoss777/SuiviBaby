// Rapport pour le pédiatre, jalon 1 (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md) :
// agrégation pure, courbes SVG et gabarit HTML.
import {
  ageInDays,
  buildPediatricReport,
  formatAge,
  formatDuration,
  formatLongDate,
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
  REPORT_BRAND_NAME,
  REPORT_DISCLAIMER,
  REPORT_MADE_WITH,
  REPORT_PROVENANCE,
  renderPediatricReportHtml,
} from "@/utils/pediatricReportHtml";
import { REPORT_BRAND_LOGO_DATA_URI } from "@/utils/reportBrandLogo";
import { readFileSync } from "fs";
import { join } from "path";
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

const ev = (type: string, date: unknown, fields: Record<string, unknown> = {}): ReportEvent =>
  ({ type, date, userId: "u-parent", ...fields }) as ReportEvent;

describe("jours locaux, âges et formats", () => {
  it("découpe en jours calendaires au passage à l'heure d'hiver (25/10/2026)", () => {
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

  it("gère les naissances en fin de mois (né le 31 janvier)", () => {
    expect(formatAge(at(2026, 1, 31), at(2026, 2, 28))).toBe("1 mois");
    expect(formatAge(at(2026, 1, 31), at(2026, 3, 2))).toBe("1 mois et 2 jours");
    expect(formatAge(at(2026, 1, 31), at(2026, 3, 30))).toBe("1 mois et 30 jours");
    expect(formatAge(at(2026, 1, 31), at(2026, 3, 31))).toBe("2 mois");
  });

  it("formate les nombres, durées et dates à la française", () => {
    expect(formatNumber(38.5, 1)).toBe("38,5");
    expect(formatNumber(4.2, 3)).toBe("4,2");
    expect(formatNumber(120, 0)).toBe("120");
    expect(formatNumber(10, 1)).toBe("10");
    expect(formatNumber(120.0, 1)).toBe("120");
    expect(formatNumber(-0.04, 1)).toBe("0");
    expect(formatDuration(0)).toBe("0 min");
    expect(formatDuration(125)).toBe("2 h 05");
    expect(formatLongDate(at(2026, 11, 1))).toBe("1er novembre 2026");
    expect(formatLongDate(at(2026, 12, 2))).toBe("2 décembre 2026");
  });
});

describe("plages de percentiles OMS (jamais un percentile calculé)", () => {
  const p = OMS_PERCENTILES.male.poids;
  it("situe une valeur dans sa plage", () => {
    expect(omsBand("male", "poids", 60, p.p50[60])).toBe("entre P15 et P85");
    expect(omsBand("male", "poids", 60, p.p3[60] - 0.1)).toBe("inférieur à P3");
    expect(omsBand("male", "poids", 60, p.p97[60] + 0.1)).toBe("supérieur à P97");
  });
  it("ne dit rien sans sexe, sans valeur, âge invalide ou au-delà de 24 mois", () => {
    expect(omsBand(null, "poids", 60, 5)).toBeUndefined();
    expect(omsBand("male", "poids", 60, undefined)).toBeUndefined();
    expect(omsBand("male", "poids", Number.NaN, 5)).toBeUndefined();
    expect(omsBand("male", "poids", 800, 12)).toBeUndefined();
  });
});

describe("buildPediatricReport", () => {
  it("compte les jours couverts, au total et par domaine", () => {
    const model = buildPediatricReport(
      input({ events: [ev("tetee", at(2026, 11, 2)), ev("miction", at(2026, 11, 3)), ev("temperature", at(2026, 11, 4), { valeur: 37 })] }),
    );
    expect(model.quality).toMatchObject({
      daysInPeriod: 14, daysWithEntries: 3, daysWithoutEntries: 11, feedingDays: 1, diaperDays: 1, sleepDays: 0,
    });
  });

  it("un jour avec une seule température n'est pas un jour à « 0 tétée » (moyennes par domaine)", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("tetee", at(2026, 11, 2, 8)),
          ev("tetee", at(2026, 11, 2, 11)),
          ev("temperature", at(2026, 11, 3, 9), { valeur: 37.2 }),
        ],
      }),
    );
    expect(model.weekly[0].teteesPerDay).toBe(2);
    expect(model.weekly[0].feedingDays).toBe(1);
    expect(model.daily.find((d) => d.dayKey === "2026-11-03")?.feeding).toBeNull();
  });

  it("sépare allaitement, lait infantile, lait maternel au biberon et biberon de type non précisé", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("tetee", at(2026, 11, 2, 8)),
          ev("biberon", at(2026, 11, 2, 14), { quantite: 120, typeBiberon: "lait_infantile" }),
          ev("biberon", at(2026, 11, 2, 18), { quantite: 90, typeBiberon: "lait_maternel" }),
          ev("biberon", at(2026, 11, 2, 19), { quantite: 60 }),
          ev("biberon", at(2026, 11, 2, 20), { quantite: 50, typeBiberon: "eau" }),
        ],
      }),
    );
    const day = model.daily.find((d) => d.dayKey === "2026-11-02")?.feeding;
    expect(day).toMatchObject({
      tetees: 1, laitInfantileMl: 120, laitMaternelBiberonMl: 90, biberonNonPreciseMl: 60, autresBiberonsMl: 50,
    });
    expect(model.summary.map((s) => s.label)).toContain("Biberon, type non précisé");
  });

  it("sépare nuit et siestes, calcule depuis heureDebut/heureFin et compte les sommeils incomplets", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("sommeil", at(2026, 11, 2, 20), { heureDebut: at(2026, 11, 2, 20), heureFin: at(2026, 11, 3, 6), isNap: false }),
          ev("sommeil", at(2026, 11, 2, 14), { duree: 90, isNap: true }),
          ev("sommeil", at(2026, 11, 3, 14), { heureDebut: at(2026, 11, 3, 14), isNap: true }),
        ],
      }),
    );
    expect(model.daily.find((d) => d.dayKey === "2026-11-02")?.sleep).toMatchObject({ totalMin: 690, nightMin: 600, napMin: 90 });
    expect(model.quality.incompleteSleeps).toBe(1);
  });

  it("garde TOUTES les températures, avec la voie, et compte les saisies inexploitables", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("temperature", at(2026, 11, 4, 20), { valeur: 37.8, modePrise: "axillaire" }),
          ev("temperature", at(2026, 11, 5, 7), { valeur: 38.6, modePrise: "rectale" }),
          ev("temperature", at(2026, 11, 5, 8), { valeur: "38" }),
          ev("medicament", at(2026, 11, 5, 9), {}),
        ],
      }),
    );
    expect(model.temperatures.map((t) => [t.valeur, t.modePrise])).toEqual([[37.8, "axillaire"], [38.6, "rectale"]]);
    expect(model.quality.excludedEntries).toBe(2);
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
    expect(model.newFoods[0]).toMatchObject({ nom: "avocat", reaction: "legere" });
    expect(model.stoolColors).toEqual([{ couleur: "jaune", count: 2 }, { couleur: "verte", count: 1 }]);
    expect(model.cododoCount).toBe(1);
  });

  it("borne la période aux jours locaux entiers et respecte ses limites", () => {
    const model = buildPediatricReport(
      input({
        period: { from: at(2026, 11, 1, 15), to: at(2026, 11, 3, 8) },
        events: [
          ev("tetee", at(2026, 11, 1, 0, 0)), // début du premier jour : inclus
          ev("tetee", at(2026, 11, 3, 23, 59)), // fin du dernier jour : inclus
          ev("tetee", at(2026, 11, 4, 0, 0)), // lendemain : exclu
        ],
      }),
    );
    expect(model.quality).toMatchObject({ daysInPeriod: 3, daysWithEntries: 2 });
  });

  it("dernière semaine partielle : libellé et moyennes sur ses seuls jours", () => {
    const model = buildPediatricReport(
      input({ period: { from: at(2026, 11, 1), to: at(2026, 11, 10) }, events: [ev("tetee", at(2026, 11, 9))] }),
    );
    expect(model.weekly).toHaveLength(2);
    expect(model.weekly[1].label).toBe("8 nov. – 10 nov.");
    expect(model.weekly[1].teteesPerDay).toBe(1);
  });

  it("accepte des dates au format Timestamp ({ toDate })", () => {
    const ts = (d: Date) => ({ toDate: () => d });
    const model = buildPediatricReport(
      input({ child: { name: "Léo", birthDate: ts(at(2026, 9, 1, 0)), sex: "male" }, events: [ev("tetee", ts(at(2026, 11, 2)))] }),
    );
    expect(model.quality.feedingDays).toBe(1);
    expect(model.header.birthDate.getMonth()).toBe(8);
  });

  it("n'affiche que des rôles, jamais des noms ni des identifiants", () => {
    const model = buildPediatricReport(
      input({
        events: [ev("tetee", at(2026, 11, 3)), { type: "tetee", date: at(2026, 11, 3), userId: "u-nounou" }, { type: "tetee", date: at(2026, 11, 3), userId: "inconnu" }],
        authorRoles: { "u-parent": "parent", "u-nounou": "nounou" },
      }),
    );
    expect(model.header.authorRoles).toEqual(["nounou", "parent"]);
    expect(renderPediatricReportHtml(model)).not.toMatch(/u-parent|u-nounou|inconnu/);
  });

  it("croissance depuis la naissance : repère la naissance, plages et points ≤ 24 mois", () => {
    const model = buildPediatricReport(
      input({
        growthEvents: [
          { type: "croissance", date: at(2026, 9, 1), poidsKg: 3.4, tailleCm: 50 },
          { type: "croissance", date: at(2026, 11, 1), poidsKg: 5.6, tailleCm: 58, teteCm: 39 },
        ],
      }),
    );
    expect(model.growth.rows[0].isBirth).toBe(true);
    expect(model.growth.rows[1].bands.poids).toMatch(/^entre|^inférieur|^supérieur/);
    expect(model.growth.points.tete).toHaveLength(1);
    expect(model.summary[0].value).toMatch(/^5,6 kg le 1er novembre 2026$/);
  });

  it("enfant de 30 mois : mesure au tableau, sans point ni plage, mention hors repères", () => {
    const model = buildPediatricReport(
      input({
        child: { name: "Léo", birthDate: at(2024, 5, 1), sex: "male" },
        growthEvents: [{ type: "croissance", date: at(2026, 11, 1), poidsKg: 13 }],
      }),
    );
    expect(model.growth.rows).toHaveLength(1);
    expect(model.growth.points.poids).toEqual([]);
    expect(model.growth.rows[0].bands).toEqual({});
    expect(model.growth.beyondOmsRange).toBe(true);
    expect(renderPediatricReportHtml(model)).toContain("au-delà de 24 mois");
  });

  it("sexe « autre » ou absent : pas de plage, pas de courbe, pas de plantage", () => {
    const model = buildPediatricReport(
      input({
        child: { name: "Léo", birthDate: at(2026, 9, 1), sex: "other" },
        growthEvents: [{ type: "croissance", date: at(2026, 11, 1), poidsKg: 5.6 }],
      }),
    );
    expect(model.header.sex).toBeNull();
    expect(model.growth.rows[0].bands).toEqual({});
    const html = renderPediatricReportHtml(model);
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("undefined");
  });

  it("rapport vide : aucun plantage, « non renseigné », ni NaN ni undefined", () => {
    const model = buildPediatricReport(input());
    expect(model.quality.daysWithEntries).toBe(0);
    expect(model.summary.every((s) => s.value === "non renseigné")).toBe(true);
    const html = renderPediatricReportHtml(model);
    expect(html).not.toMatch(/NaN|undefined/);
  });

  it("détail des 7 jours : « non saisi » par domaine, jamais 0", () => {
    const model = buildPediatricReport(input({ events: [ev("tetee", at(2026, 11, 13))] }));
    expect(model.last7Days.find((d) => d.dayKey === "2026-11-13")?.feeding).not.toBeNull();
    expect(model.last7Days.find((d) => d.dayKey === "2026-11-14")?.feeding).toBeNull();
    expect(renderPediatricReportHtml(model)).toContain("non saisi");
  });

  it("ancien type « couche » : pipi / popo respectés, sinon compté à part (jamais supposé mouillé)", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("couche", at(2026, 11, 2, 8), { pipi: false, popo: true }),
          ev("couche", at(2026, 11, 2, 9), { pipi: true, popo: true }),
          ev("couche", at(2026, 11, 2, 10)),
        ],
      }),
    );
    expect(model.daily.find((d) => d.dayKey === "2026-11-02")?.diapers).toEqual({ mictions: 1, selles: 2, nonPrecisees: 1 });
    expect(renderPediatricReportHtml(model)).toContain("Couches sans détail");
  });

  it("biberon sans quantité : jamais 0 ml, compté parmi les saisies incomplètes ; eau affichée", () => {
    const model = buildPediatricReport(
      input({
        events: [
          ev("biberon", at(2026, 11, 2, 8), { typeBiberon: "lait_infantile" }),
          ev("biberon", at(2026, 11, 2, 9), { quantite: 30, typeBiberon: "eau" }),
        ],
      }),
    );
    expect(model.quality.excludedEntries).toBe(1);
    const html = renderPediatricReportHtml(model);
    expect(html).toContain("Autres biberons");
  });

  it("sommeil sans précision nuit / sieste : colonne dédiée, le total reste juste", () => {
    const model = buildPediatricReport(input({ events: [ev("sommeil", at(2026, 11, 2, 13), { duree: 60 })] }));
    expect(model.weekly[0].unspecifiedSleepMinutesPerDay).toBe(60);
    expect(renderPediatricReportHtml(model)).toContain("Nuit ou sieste non précisé");
  });

  it("mesure datée avant la naissance : écartée et comptée", () => {
    const model = buildPediatricReport(input({ growthEvents: [{ type: "croissance", date: at(2026, 8, 1), poidsKg: 3 }] }));
    expect(model.growth.rows).toHaveLength(0);
    expect(model.quality.excludedEntries).toBe(1);
  });

  it("sans repère OMS : libellé neutre, jamais « hors repères »", () => {
    const html = renderPediatricReportHtml(
      buildPediatricReport(input({ child: { name: "A", birthDate: at(2026, 9, 1), sex: null }, growthEvents: [{ type: "croissance", date: at(2026, 11, 1), poidsKg: 5 }] })),
    );
    expect(html).toContain("sans repère OMS");
    expect(html).not.toContain("hors repères");
  });

  it("borne les notes du parent à 2 000 caractères", () => {
    const model = buildPediatricReport(input({ parentNotes: "x".repeat(2500) }));
    expect(model.parentNotes).toHaveLength(2000);
  });
});

describe("courbes SVG", () => {
  const svg = buildGrowthSvg("female", "poids", [
    { ageDays: 0, value: 3.2 },
    { ageDays: 60, value: 5.1 },
  ]) as string;

  it("dessine les repères P3 à P97 étiquetés, les points de l'enfant, titre et description", () => {
    for (const lbl of ["P3", "P15", "P50", "P85", "P97"]) expect(svg).toContain(`>${lbl}<`);
    expect(svg).toContain("<title");
    expect(svg).toContain("<desc");
    expect(svg.match(/<rect[^>]*width="7"/g)).toHaveLength(2);
    expect(svg).toContain('stroke-dasharray="3 4"');
    expect(svg).not.toMatch(/#(?:f00|ff0000|0f0|00ff00|ef4444|22c55e)/i);
  });

  it("textes assez grands une fois réduits (≥ 12,5 unités ≈ 9,5 pt)", () => {
    const sizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12.5);
  });

  it("espace les étiquettes de droite d'au moins 13 unités", () => {
    const ys = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*font-weight="700"/g)].map((m) => Number(m[1]));
    expect(ys).toHaveLength(5);
    for (let i = 1; i < ys.length; i += 1) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(12.9);
  });

  it("graduations rondes sur l'axe des valeurs", () => {
    const ticks = [...svg.matchAll(/text-anchor="end"[^>]*>([\d,]+)</g)].map((m) => Number(m[1].replace(",", ".")));
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    for (const t of ticks) expect(Math.round(t * 2) / 2).toBeCloseTo(t, 5);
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
        { type: "medicament", date: at(2026, 11, 6), userId: "u", nomMedicament: "<img src=x onerror=alert(1)>", voie: "toString" },
        { type: "symptome", date: at(2026, 11, 6), userId: "u", symptomes: ["<script>"], intensite: "constructor" },
        { type: "temperature", date: at(2026, 11, 6), userId: "u", valeur: 38, modePrise: "<i>buccale</i>" },
      ],
      parentNotes: "Question : <a href='https://x'>lien</a>\nDeuxième ligne",
    }),
  );
  const html = renderPediatricReportHtml(model);

  it("échappe toute saisie libre : aucun script, aucune image autre que le logo, aucun lien", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html.match(/<img\b[^>]*>/gi)).toEqual([`<img src="${REPORT_BRAND_LOGO_DATA_URI}" alt="">`]);
    expect(html).not.toMatch(/<a\s/i);
    expect(html).not.toMatch(/<i>|<b>/);
    expect(html).toContain(escapeHtml(evil));
  });

  it("recopie une valeur de liste inconnue sans afficher de code (toString, constructor)", () => {
    expect(html).toContain("toString</td>");
    expect(html).toContain("constructor</td>");
    expect(html).not.toMatch(/function|\[native code\]/);
  });

  it("garde les retours à la ligne des notes", () => {
    expect(html).toContain("&lt;/a&gt;<br>Deuxième ligne");
  });

  it("déclare une CSP sans ressource distante, la langue et un titre sans prénom", () => {
    expect(html).toContain(`http-equiv="Content-Security-Policy"`);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/\b(?:src|href)\s*=\s*["']?https?:/i);
    expect(html).toContain(`<html lang="fr">`);
    expect(html).toMatch(/<title>Rapport pour le pédiatre<\/title>/);
  });

  it("porte l'avertissement, la mention OMS/carnet sous chaque courbe et aucun vocabulaire d'interprétation", () => {
    const withCurves = renderPediatricReportHtml(
      buildPediatricReport(input({ growthEvents: [{ type: "croissance", date: at(2026, 11, 1), poidsKg: 5.6, tailleCm: 58 }] })),
    );
    expect(withCurves).toContain(REPORT_DISCLAIMER);
    expect((withCurves.match(new RegExp(OMS_CARNET_NOTE.replace(/[().]/g, "\\$&"), "g")) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(withCurves).not.toMatch(/anormal|alerte|urgent|à surveiller|en retard|inquiétant/i);
  });

  it("le logo embarqué est la copie exacte de public/logo-72.png (PNG 72 × 72)", () => {
    const file = readFileSync(join(__dirname, "..", "public", "logo-72.png"));
    expect(REPORT_BRAND_LOGO_DATA_URI).toBe(`data:image/png;base64,${file.toString("base64")}`);
    expect(file.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([72, 72]);
    expect(file.length).toBeLessThan(16 * 1024);
  });

  it("porte la marque en émetteur (logo et nom en tête), la provenance et la mention en pied, sans lien", () => {
    const minimal = renderPediatricReportHtml(buildPediatricReport(input()));
    for (const doc of [html, minimal]) {
      const header = doc.slice(doc.indexOf("<header>"), doc.indexOf("</header>"));
      expect(header).toContain("<h1>Rapport pour le pédiatre</h1>");
      expect(header).toContain(`<img src="${REPORT_BRAND_LOGO_DATA_URI}" alt="">SuiviBaby</div>`);
      expect(header).toContain("Données saisies par les parents ou leurs proches dans l'application SuiviBaby, non vérifiées");
      const footer = doc.slice(doc.indexOf("<footer>"), doc.indexOf("</footer>"));
      expect(footer).toContain("saisies par les parents ou leurs proches, non vérifiées");
      expect(footer).toContain("Rapport créé avec l'application SuiviBaby");
      expect(footer).toContain("(suivibaby.com)");
      expect(footer.indexOf(REPORT_DISCLAIMER)).toBeLessThan(footer.indexOf(REPORT_MADE_WITH));
      expect(doc.match(/<img/gi)).toHaveLength(1);
      expect(doc).not.toMatch(/<a\s|<[^>]*\bhref\s*=|<[^>]*\bsrc\s*=\s*(?!["']?data:image\/png;base64,)|utm_|\?ref=/i);
    }
    expect(REPORT_PROVENANCE).toContain(REPORT_BRAND_NAME);
  });

  it("mentionne la prématurité seulement sous 37 SA", () => {
    const html34 = renderPediatricReportHtml(buildPediatricReport(input({ child: { name: "A", birthDate: at(2026, 9, 1), sex: "female", termWeeks: 34 } })));
    const html39 = renderPediatricReportHtml(buildPediatricReport(input({ child: { name: "A", birthDate: at(2026, 9, 1), sex: "female", termWeeks: 39 } })));
    expect(html34).toContain("naissance prématurée");
    expect(html34).toContain("34 semaines d'aménorrhée");
    expect(html39).not.toContain("prématurée");
    expect(html39).toContain("39 semaines d'aménorrhée");
  });

  it("structure les tableaux, utilise des tailles ≥ 10 pt et donne le fuseau", () => {
    expect(html).toContain("<thead>");
    expect(html).toContain('scope="col"');
    expect(html).toContain("<caption>");
    expect(html).toMatch(/font-size: 11pt/);
    const pts = [...html.matchAll(/font-size: ([\d.]+)pt/g)].map((m) => Number(m[1]));
    expect(Math.min(...pts)).toBeGreaterThanOrEqual(10);
    expect(html).toMatch(/UTC[+−]\d/);
  });
});
