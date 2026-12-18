import {
  buildVoiceSummary,
  formatDurationMinutes,
  summaryAccessibilityLabel,
  voiceSummarySubtitle,
  voiceTimeLabel,
  withTargetEvent,
} from "@/utils/voiceSummary";
import type { ParsedCommandResult } from "@/services/voice/types";

const NOW = new Date(2026, 11, 18, 19, 30);

function cmd(partial: Partial<ParsedCommandResult>): ParsedCommandResult {
  return {
    type: "biberon",
    rawText: "",
    timestamp: NOW,
    childId: "c1",
    ...partial,
  } as ParsedCommandResult;
}

const EMOJI = /\p{Extended_Pictographic}/u;

function allText(s: ReturnType<typeof buildVoiceSummary>): string {
  return [s.title, s.timeLabel, s.details, s.target, s.warning].filter(Boolean).join(" ");
}

describe("buildVoiceSummary", () => {
  it("biberon : titre du journal et quantité", () => {
    const s = buildVoiceSummary(cmd({ type: "biberon", quantite: 150 }), 0, { now: NOW });
    expect(s).toMatchObject({ type: "biberon", action: "add", title: "Biberon", details: "150 ml", timeLabel: "Maintenant" });
  });

  it("miction et selle demandent « Dans une couche ? »", () => {
    expect(buildVoiceSummary(cmd({ type: "miction" }), 1, { now: NOW })).toMatchObject({ title: "Miction", needsDiaperChoice: true, key: "1-miction" });
    expect(buildVoiceSummary(cmd({ type: "selle" }), 0, { now: NOW }).needsDiaperChoice).toBe(true);
  });

  it("couche : choix Pipi / Popo à faire", () => {
    const s = buildVoiceSummary(cmd({ type: "couche" }), 0, { now: NOW });
    expect(s.title).toBe("Couche");
    expect(s.needsExcretionChoice).toBe(true);
  });

  it("tétée : format du journal, durée répartie, sans auteur", () => {
    const s = buildVoiceSummary(cmd({ type: "tetee", coteGauche: true, coteDroit: true, quantite: 12 }), 0, { now: NOW });
    expect(s.details).toBe("G 6 min • D 6 min");
    expect(buildVoiceSummary(cmd({ type: "tetee", coteGauche: true, quantite: 12 }), 0, { now: NOW }).details).toBe("G 12 min");
    expect(buildVoiceSummary(cmd({ type: "tetee", coteDroit: true }), 0, { now: NOW }).details).toBe("Droit");
    expect(allText(s)).not.toMatch(/par |nounou|auteur/i);
  });

  it("pompage : format du journal", () => {
    expect(buildVoiceSummary(cmd({ type: "pompage", quantiteGauche: 60, quantiteDroite: 50 }), 0, { now: NOW }).details).toBe(
      "G 60 ml • D 50 ml",
    );
    expect(buildVoiceSummary(cmd({ type: "pompage", quantiteGauche: 60 }), 0, { now: NOW }).details).toBe("G 60 ml");
  });

  it("croissance et température : format du journal", () => {
    expect(buildVoiceSummary(cmd({ type: "croissance", poids: 5.2, taille: 62, perimetreCranien: 41 }), 0, { now: NOW }).details).toBe("5.2 kg · 62 cm · PC 41 cm");
    expect(buildVoiceSummary(cmd({ type: "temperature", valeurTemperature: 37.8 }), 0, { now: NOW }).details).toBe("37.8°C");
    expect(buildVoiceSummary(cmd({ type: "croissance" }), 0, { now: NOW }).details).toBe("Mesures à compléter");
  });

  it("activité et jalon reprennent les libellés du journal", () => {
    expect(buildVoiceSummary(cmd({ type: "activite", typeActivite: "promenade", duree: 45 }), 0, { now: NOW })).toMatchObject({ title: "Balade", details: "45 min" });
    expect(buildVoiceSummary(cmd({ type: "jalon", typeJalon: "humeur", humeur: 4 }), 0, { now: NOW })).toMatchObject({ title: "Humeur du jour", details: "Humeur : Content" });
  });

  it("sommeil : durée lisible ou début", () => {
    expect(buildVoiceSummary(cmd({ type: "sommeil", quantite: 90 }), 0, { now: NOW }).details).toBe("1h30");
    expect(buildVoiceSummary(cmd({ type: "sommeil" }), 0, { now: NOW }).details).toBe("Début du sommeil");
  });

  it("valeur ignorée : avertissement en mots", () => {
    const s = buildVoiceSummary(cmd({ type: "biberon", ignoredFields: ["quantiteMl"] }), 0, { now: NOW });
    expect(s.warning).toBe("Valeur ignorée (hors limites) : quantité");
  });

  it("modifier / supprimer : cible, pas de choix couche", () => {
    const last = buildVoiceSummary(
      cmd({ type: "miction", action: "delete", eventIdentifier: { type: "miction", isLast: true } }),
      0,
      { now: NOW },
    );
    expect(last).toMatchObject({ action: "delete", target: "Le dernier enregistré" });
    expect(last.needsDiaperChoice).toBeUndefined();
    const at = buildVoiceSummary(
      cmd({ type: "biberon", action: "modify", quantite: 180, modifications: { quantite: 180 }, eventIdentifier: { type: "biberon", targetTime: new Date(2026, 11, 18, 14, 5) } }),
      0,
      { now: NOW },
    );
    expect(at.target).toBe("Celui de 14h05");
    // L'heure dite (« maintenant ») n'est pas celle de l'événement visé.
    expect(last.timeLabel).toBeUndefined();
    expect(at.timeLabel).toBeUndefined();
  });

  it("modifier : seulement les champs vraiment enregistrés", () => {
    const poids = buildVoiceSummary(
      cmd({ type: "croissance", action: "modify", poids: 5.2, modifications: { poids: 5.2 } }),
      0,
      { now: NOW },
    );
    expect(poids.details).toBeUndefined();
    expect(poids.warning).toBe("Aucune valeur modifiable n'a été comprise");
    const tetee = buildVoiceSummary(
      cmd({ type: "tetee", action: "modify", coteGauche: true, modifications: { duree: 15 } }),
      0,
      { now: NOW },
    );
    expect(tetee.details).toBe("15 min");
    const vit = buildVoiceSummary(cmd({ type: "vitamine", action: "modify" }), 0, { now: NOW });
    expect(vit.details).toBeUndefined();
  });

  it("plusieurs événements : pas de choix, couche et miction telles qu'enregistrées", () => {
    const couche = buildVoiceSummary(cmd({ type: "couche", pipi: true, popo: true }), 0, { now: NOW, multi: true });
    expect(couche).toMatchObject({ details: "Pipi + Popo" });
    expect(couche.needsExcretionChoice).toBeUndefined();
    const pipi = buildVoiceSummary(cmd({ type: "miction" }), 1, { now: NOW, multi: true });
    expect(pipi).toMatchObject({ details: "Avec couche" });
    expect(pipi.needsDiaperChoice).toBeUndefined();
  });

  it("formats du journal : biberon, solide, bain, jalon", () => {
    expect(buildVoiceSummary(cmd({ type: "biberon", typeBiberon: "lait_maternel", quantite: 150 }), 0, { now: NOW }).details).toBe("Lait maternel · 150 ml");
    expect(buildVoiceSummary(cmd({ type: "solide", typeSolide: "morceaux", momentRepas: "dejeuner", quantiteSolide: "peu" }), 0, { now: NOW }).details).toBe("Déjeuner · Morceaux · Qté : Un peu");
    expect(buildVoiceSummary(cmd({ type: "bain", duree: 90 }), 0, { now: NOW }).details).toBe("90 min");
    expect(buildVoiceSummary(cmd({ type: "jalon", typeJalon: "dent", humeur: 4 }), 0, { now: NOW }).details).toBeUndefined();
  });

  it("aucun emoji dans les textes, pour tous les types", () => {
    const types = ["biberon", "tetee", "couche", "miction", "selle", "vitamine", "sommeil", "pompage", "activite", "jalon", "croissance", "solide", "bain", "temperature", "medicament", "symptome", "vaccin", "nettoyage_nez", "autre"];
    for (const type of types) {
      expect(allText(buildVoiceSummary(cmd({ type } as Partial<ParsedCommandResult>), 0, { now: NOW }))).not.toMatch(EMOJI);
    }
  });
});

describe("voiceTimeLabel", () => {
  it("maintenant, il y a, dans, heure résolue", () => {
    expect(voiceTimeLabel(cmd({}), NOW)).toBe("Maintenant");
    expect(voiceTimeLabel(cmd({ timeOffset: 10 }), NOW)).toBe("Il y a 10 min");
    expect(voiceTimeLabel(cmd({ timeOffset: 30, isFuture: true }), NOW)).toBe("Dans 30 min");
    expect(voiceTimeLabel(cmd({ timeOffset: 90, isFuture: true }), NOW)).toBe("Dans 1h30");
    expect(voiceTimeLabel(cmd({ timeOffset: 120, timestamp: new Date(2026, 11, 18, 17, 30) }), NOW)).toBe("À 17h30");
  });
});

describe("withTargetEvent", () => {
  const base = buildVoiceSummary(
    cmd({ type: "biberon", action: "modify", quantite: 180, modifications: { quantite: 180 }, eventIdentifier: { type: "biberon", isLast: true } }),
    0,
    { now: NOW },
  );
  it("modification : heure de l'événement, actuel puis nouveau", () => {
    const s = withTargetEvent(base, new Date(2026, 11, 18, 14, 5), "Lait infantile · 150 ml", NOW);
    expect(s.timeLabel).toBe("À 14h05");
    expect(s.target).toBeUndefined();
    expect(s.details).toBe("Actuel : Lait infantile · 150 ml\nNouveau : 180 ml");
    expect(summaryAccessibilityLabel(s)).toBe(
      "Modifier : Biberon, Actuel : Lait infantile · 150 ml. Nouveau : 180 ml, enregistré à 14h05",
    );
  });
  it("suppression : le détail de l'événement retrouvé", () => {
    const del = { ...base, action: "delete" as const };
    expect(withTargetEvent(del, new Date(2026, 11, 17, 23, 40), "150 ml", NOW)).toMatchObject({
      timeLabel: "Hier à 23h40",
      details: "150 ml",
    });
  });
  it("date invalide : on garde la cible dite, sans heure", () => {
    const s = withTargetEvent(base, new Date(NaN), "150 ml", NOW);
    expect(s.timeLabel).toBeUndefined();
    expect(s.target).toBe("Le dernier enregistré");
  });
});

describe("textes d'accompagnement", () => {
  it("sous-titre et libellé lu", () => {
    expect(voiceSummarySubtitle(2)).toBe("2 événements détectés");
    expect(voiceSummarySubtitle(1)).toBe("Vérifiez avant d'enregistrer");
    const s = buildVoiceSummary(cmd({ type: "biberon", quantite: 150 }), 0, { now: NOW });
    expect(summaryAccessibilityLabel(s)).toBe("Ajouter : Biberon, 150 ml, maintenant");
  });
  it("durées", () => {
    expect(formatDurationMinutes(45)).toBe("45 min");
    expect(formatDurationMinutes(120)).toBe("2h");
  });
});
