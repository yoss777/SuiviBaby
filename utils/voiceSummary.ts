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
  SOLIDE_TYPE_LABELS,
} from "@/constants/dashboardConfig";
import type { CommandAction, ParsedCommandResult } from "@/services/voice/types";
import { formatEventClock } from "@/utils/date";

export interface VoiceEventSummary {
  key: string;
  /** Clé de EVENT_CONFIG (icône, couleur) ; « autre » n'y figure pas. */
  type: string;
  action: CommandAction;
  title: string;
  /** « Maintenant », « Il y a 10 min », « Dans 30 min », « À 17h45 »… */
  timeLabel: string;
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
      return c.quantite ? `${c.quantite} ml` : undefined;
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
      return c.humeur && c.humeur >= 1 && c.humeur <= 5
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
      return join([
        SOLIDE_TYPE_LABELS[c.typeSolide || "autre"] ?? "Autre",
        !!c.momentRepas && MOMENT_REPAS_LABELS[c.momentRepas],
        !!c.quantiteSolide && (QUANTITE_SOLIDE_LABELS[c.quantiteSolide] ?? c.quantiteSolide),
      ]);
    case "bain":
      return c.duree ? formatDurationMinutes(c.duree) : undefined;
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

export function buildVoiceSummary(
  command: ParsedCommandResult,
  index = 0,
  now: Date = new Date(),
): VoiceEventSummary {
  const action: CommandAction = command.action ?? "add";
  const warning = command.ignoredFields?.length
    ? `Valeur ignorée (hors limites) : ${command.ignoredFields
        .map((f) => IGNORED_FIELD_LABELS[f] ?? f)
        .join(", ")}`
    : undefined;
  return {
    key: `${index}-${command.type}`,
    type: command.type,
    action,
    title: commandTitle(command),
    timeLabel: voiceTimeLabel(command, now),
    details: commandDetails(command),
    target: action === "add" ? undefined : targetLabel(command),
    warning,
    needsExcretionChoice: action === "add" && command.type === "couche" ? true : undefined,
    needsDiaperChoice:
      action === "add" && (command.type === "miction" || command.type === "selle") ? true : undefined,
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
    details,
    s.timeLabel.toLowerCase(),
    s.warning,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Modifier / supprimer : l'événement retrouvé est décrit avec le même format
 * que le journal. Suppression : son détail remplace celui de la commande.
 * Modification : « Actuel : … » puis « Nouveau : … ».
 */
export function withTargetEvent(
  summary: VoiceEventSummary,
  eventDate: Date,
  eventDetails: string | undefined,
  now: Date = new Date(),
): VoiceEventSummary {
  const when = `Enregistré ${formatEventClock(eventDate, now).replace(/^À /, "à ").replace(/^Hier/, "hier").replace(/^Le /, "le ")}`;
  if (summary.action === "delete") {
    return { ...summary, target: when, details: eventDetails };
  }
  const details = [
    eventDetails && `Actuel : ${eventDetails}`,
    summary.details && `Nouveau : ${summary.details}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { ...summary, target: when, details: details || summary.details };
}

export function voiceSummarySubtitle(count: number): string {
  return count > 1 ? `${count} événements détectés` : "Vérifiez avant d'enregistrer";
}
