// utils/voiceSummary.ts
//
// Résumé structuré d'une commande vocale, affiché dans la fenêtre « Confirmer
// les ajouts » sous forme de cellules, comme les événements du journal :
// même titre (EVENT_CONFIG), mêmes libellés et formats de détail que
// buildEventDetails (« 150 ml », « G 6 min • D 6 min », « 37.8°C »).
// Aucun emoji : l'icône et la couleur viennent de EVENT_CONFIG au rendu.
//
// Module à part (et non dans hooks/useVoiceParser) : les tests du hook
// remplacent tout useVoiceParser par un mock.

import {
  ACTIVITY_TYPE_LABELS,
  EVENT_CONFIG,
  JALON_TYPE_LABELS,
  MOMENT_REPAS_LABELS,
  MOOD_LABELS,
} from "@/constants/dashboardConfig";
import type { CommandAction, ParsedCommandResult } from "@/services/voice/types";
import { formatEventClock, isValidDate } from "@/utils/date";
import { BIBERON_TYPE_LABELS } from "@/utils/eventDisplay";

export interface VoiceEventSummary {
  key: string;
  /** Clé de EVENT_CONFIG (icône, couleur) ; « autre » n'y figure pas. */
  type: string;
  action: CommandAction;
  title: string;
  /**
   * Ajout : « Maintenant », « Il y a 10 min », « Dans 30 min », « À 17h45 ».
   * Modifier / supprimer : heure de l'événement retrouvé, sinon rien.
   */
  timeLabel?: string;
  /** « 150 ml », « Gauche + Droit · 12 min »… */
  details?: string;
  /** Modifier / supprimer : « Le dernier enregistré », « Celui de 14h05 ». */
  target?: string;
  warning?: string;
  /** Couche : Pipi et/ou Popo à choisir dans la fenêtre. */
  needsExcretionChoice?: boolean;
  /** Miction / selle : « Dans une couche ? ». */
  needsDiaperChoice?: boolean;
}

/** Champs renvoyés par functions/lib/voiceParse.js → mots compréhensibles. */
const IGNORED_FIELD_LABELS: Record<string, string> = {
  quantiteMl: "quantité",
  quantiteGaucheMl: "quantité gauche",
  quantiteDroiteMl: "quantité droite",
  temperatureC: "température",
  poidsKg: "poids",
  tailleCm: "taille",
  perimetreCranienCm: "périmètre crânien",
  humeur: "humeur",
  dureeMin: "durée",
};

// Mêmes libellés que le journal (buildEventDetails).
const SOLIDE_JOURNAL_LABELS: Record<string, string> = {
  puree: "Purée",
  compote: "Compote",
  cereales: "Céréales",
  yaourt: "Yaourt",
  morceaux: "Morceaux",
  autre: "Autre",
};

const QUANTITE_SOLIDE_LABELS: Record<string, string> = {
  peu: "Un peu",
  moyen: "Moyen",
  beaucoup: "Beaucoup",
};

const FALLBACK_TITLES: Record<string, string> = {
  couche: "Couche",
  autre: "Autre",
};

/** Même format que le journal (home.tsx, formatDuration) : « 45 min », « 1h30 », « 2h ». */
export function formatDurationMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h${m.toString().padStart(2, "0")}`;
}

export function voiceTimeLabel(command: ParsedCommandResult, now: Date = new Date()): string {
  const offset = command.timeOffset ?? 0;
  if (offset <= 0) return "Maintenant";
  if (command.isFuture) return `Dans ${formatDurationMinutes(offset)}`;
  if (offset >= 60) return formatEventClock(new Date(command.timestamp), now);
  return `Il y a ${offset} min`;
}

function targetLabel(command: ParsedCommandResult): string | undefined {
  const id = command.eventIdentifier;
  if (!id) return undefined;
  if (id.isLast) return "Le dernier enregistré";
  if (id.targetTime) {
    const t = id.targetTime;
    return `Celui de ${t.getHours()}h${t.getMinutes().toString().padStart(2, "0")}`;
  }
  if (id.relativeTime) return `Celui d'il y a ${id.relativeTime} min`;
  return undefined;
}

function join(parts: (string | null | undefined | false)[]): string | undefined {
  const kept = parts.filter((p): p is string => typeof p === "string" && p.length > 0);
  return kept.length > 0 ? kept.join(" · ") : undefined;
}

function commandTitle(c: ParsedCommandResult): string {
  if (c.type === "activite" && c.typeActivite) {
    return ACTIVITY_TYPE_LABELS[c.typeActivite] ?? EVENT_CONFIG.activite.label;
  }
  if (c.type === "jalon" && c.typeJalon) {
    return JALON_TYPE_LABELS[c.typeJalon] ?? EVENT_CONFIG.jalon.label;
  }
  if (c.type === "couche") return FALLBACK_TITLES.couche;
  return EVENT_CONFIG[c.type]?.label ?? FALLBACK_TITLES.autre;
}

function commandDetails(c: ParsedCommandResult): string | undefined {
  switch (c.type) {
    case "biberon":
      return join([
        !!c.typeBiberon && BIBERON_TYPE_LABELS[c.typeBiberon],
        !!c.quantite && `${c.quantite} ml`,
      ]);
    case "couche":
      // Liste de plusieurs événements : enregistré tel que dit (pas de choix).
      return c.pipi && c.popo ? "Pipi + Popo" : c.pipi ? "Pipi" : c.popo ? "Popo" : undefined;
    case "tetee": {
      // Même format que le journal (buildEventDetails) : la durée dite est
      // répartie entre les côtés, comme à l'enregistrement (voiceEventCreator).
      const both = !!c.coteGauche && !!c.coteDroit;
      const per = c.quantite ? (both ? c.quantite / 2 : c.quantite) : undefined;
      if (per) {
        return [c.coteGauche && `G ${per} min`, c.coteDroit && `D ${per} min`]
          .filter(Boolean)
          .join(" • ") || undefined;
      }
      const cotes = [c.coteGauche && "Gauche", c.coteDroit && "Droit"].filter(Boolean);
      return cotes.length > 0 ? cotes.join(" + ") : undefined;
    }
    case "pompage": {
      const g = c.quantiteGauche ?? 0;
      const d = c.quantiteDroite ?? 0;
      return [g > 0 && `G ${g} ml`, d > 0 && `D ${d} ml`].filter(Boolean).join(" • ") || undefined;
    }
    case "vitamine":
      return c.nomVitamine || "Vitamine D";
    case "sommeil":
      return c.quantite ? formatDurationMinutes(c.quantite) : "Début du sommeil";
    case "activite":
      return c.duree ? formatDurationMinutes(c.duree) : undefined;
    case "jalon":
      return c.typeJalon === "humeur" && c.humeur && c.humeur >= 1 && c.humeur <= 5
        ? `Humeur : ${MOOD_LABELS[c.humeur as 1 | 2 | 3 | 4 | 5]}`
        : undefined;
    case "croissance":
      return (
        join([
          !!c.poids && `${c.poids} kg`,
          !!c.taille && `${c.taille} cm`,
          !!c.perimetreCranien && `PC ${c.perimetreCranien} cm`,
        ]) ?? "Mesures à compléter"
      );
    case "solide":
      // Ordre et libellés du journal : moment · type · « Qté : … ».
      return join([
        !!c.momentRepas && MOMENT_REPAS_LABELS[c.momentRepas],
        !!c.typeSolide && SOLIDE_JOURNAL_LABELS[c.typeSolide],
        !!c.quantiteSolide &&
          !!QUANTITE_SOLIDE_LABELS[c.quantiteSolide] &&
          `Qté : ${QUANTITE_SOLIDE_LABELS[c.quantiteSolide]}`,
      ]);
    case "bain":
      return c.duree ? `${c.duree} min` : undefined;
    case "temperature":
      return c.valeurTemperature ? `${c.valeurTemperature}°C` : "À compléter";
    case "medicament":
      return join([c.nomMedicament || "Médicament", c.dosage]);
    case "symptome":
      return c.descriptionSymptome || undefined;
    case "vaccin":
      return c.nomVaccin || undefined;
    default:
      return undefined;
  }
}

/**
 * Modifier : seuls les champs que executeModify (voiceEventCreator) écrit
 * vraiment. Rien d'autre n'est montré, pour ne pas promettre un changement
 * qui ne sera pas enregistré.
 */
function modificationDetails(c: ParsedCommandResult): string | undefined {
  const m = c.modifications ?? {};
  const isDuration = c.type === "tetee" || c.type === "sommeil" || c.type === "activite" || c.type === "bain";
  return join([
    !!m.typeBiberon && BIBERON_TYPE_LABELS[m.typeBiberon],
    m.quantite !== undefined && (isDuration ? `${m.quantite} min` : `${m.quantite} ml`),
    m.quantiteGauche !== undefined && `G ${m.quantiteGauche} ml`,
    m.quantiteDroite !== undefined && `D ${m.quantiteDroite} ml`,
    m.duree !== undefined && (c.type === "bain" ? `${m.duree} min` : formatDurationMinutes(m.duree)),
    m.valeurTemperature !== undefined && `${m.valeurTemperature}°C`,
    !!m.consistance && m.consistance,
    !!m.couleur && m.couleur,
    !!m.dosage && m.dosage,
  ]);
}

export interface BuildVoiceSummaryOptions {
  now?: Date;
  /**
   * Plusieurs événements dans la phrase : aucun choix n'est proposé, la
   * couche est enregistrée telle que dite et pipi / popo « avec couche »
   * (executeMultipleCommands).
   */
  multi?: boolean;
}

export function buildVoiceSummary(
  command: ParsedCommandResult,
  index = 0,
  { now = new Date(), multi = false }: BuildVoiceSummaryOptions = {},
): VoiceEventSummary {
  const action: CommandAction = command.action ?? "add";
  const modifyDetails = action === "modify" ? modificationDetails(command) : undefined;
  const warnings = [
    command.ignoredFields?.length
      ? `Valeur ignorée (hors limites) : ${command.ignoredFields
          .map((f) => IGNORED_FIELD_LABELS[f] ?? f)
          .join(", ")}`
      : undefined,
    action === "modify" && !modifyDetails ? "Aucune valeur modifiable n'a été comprise" : undefined,
  ].filter(Boolean);
  const warning = warnings.length > 0 ? warnings.join("\n") : undefined;
  let details: string | undefined;
  if (action === "modify") details = modifyDetails;
  else if (action === "add") details = commandDetails(command);
  if (multi && action === "add" && (command.type === "miction" || command.type === "selle")) {
    details = join([details, "Avec couche"]);
  }
  return {
    key: `${index}-${command.type}`,
    type: command.type,
    action,
    title: commandTitle(command),
    // Modifier / supprimer : l'heure dite n'est pas celle de l'événement ;
    // withTargetEvent la remplace par l'heure de l'événement retrouvé.
    timeLabel: action === "add" ? voiceTimeLabel(command, now) : undefined,
    details,
    target: action === "add" ? undefined : targetLabel(command),
    warning,
    needsExcretionChoice: !multi && action === "add" && command.type === "couche" ? true : undefined,
    needsDiaperChoice:
      !multi && action === "add" && (command.type === "miction" || command.type === "selle")
        ? true
        : undefined,
  };
}

const ACTION_WORDS: Record<CommandAction, string> = {
  add: "Ajouter",
  modify: "Modifier",
  delete: "Supprimer",
};

/** Libellé lu par VoiceOver / TalkBack pour une cellule. */
export function summaryAccessibilityLabel(s: VoiceEventSummary, details = s.details): string {
  return [
    `${ACTION_WORDS[s.action]} : ${s.title}`,
    s.target,
    details?.replace(/\n/g, ". "),
    s.timeLabel &&
      (s.action === "add" ? s.timeLabel.toLowerCase() : `enregistré ${s.timeLabel.toLowerCase()}`),
    s.warning,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Modifier / supprimer : l'événement retrouvé est décrit avec le même format
 * que le journal, avec son heure. Suppression : son détail est affiché.
 * Modification : « Actuel : … » puis « Nouveau : … ».
 */
export function withTargetEvent(
  summary: VoiceEventSummary,
  eventDate: Date,
  eventDetails: string | undefined,
  now: Date = new Date(),
): VoiceEventSummary {
  // L'heure de l'événement retrouvé remplace « Le dernier enregistré ».
  const located = isValidDate(eventDate)
    ? { timeLabel: formatEventClock(eventDate, now), target: undefined }
    : {};
  if (summary.action === "delete") {
    return { ...summary, ...located, details: eventDetails };
  }
  const details = [
    eventDetails && `Actuel : ${eventDetails}`,
    summary.details && `Nouveau : ${summary.details}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { ...summary, ...located, details: details || summary.details };
}

export function voiceSummarySubtitle(count: number): string {
  return count > 1 ? `${count} événements détectés` : "Vérifiez avant d'enregistrer";
}
