// hooks/useVoiceCommand.ts
// Thin facade composing useAudioRecorder, useVoiceParser, and the voiceEventCreator service.
// Preserves the exact same public API so consumers need zero changes.

import { useEffect, useRef, useState } from "react";
import { auth } from "@/config/firebase";
import { useBaby } from "@/contexts/BabyContext";
import { useModal } from "@/contexts/ModalContext";
import { showTemperatureAlertDialog } from "@/utils/temperatureAlertDialog";
import type { Event as AppEvent } from "@/services/eventsService";
import type { ParsedCommandResult } from "@/services/voiceCommandService";
import VoiceCommandService from "@/services/voiceCommandService";
import { canManageEvents } from "@/utils/eventPermissions";
import { getUserChildAccess } from "@/utils/permissions";
import { useAudioRecorder } from "./useAudioRecorder";
import { buildEventDetails } from "@/utils/eventDisplay";
import { toDate } from "@/utils/date";
import {
  buildVoiceSummary,
  formatDurationMinutes,
  withTargetEvent,
  type VoiceEventSummary,
} from "@/utils/voiceSummary";
import {
  transcribeAudio,
  parseCommandsSmart,
  formatConfirmationMessage,
  formatEventDetails,
} from "./useVoiceParser";
import {
  findEventByIdentifier,
  lookupFailureMessage,
  executeCommand,
  executeMultipleCommands,
  isAmbiguous,
  type ModalFeedback,
} from "@/services/voiceEventCreator";

type ConfirmHandlerResult = void | boolean | Promise<void | boolean>;

export function useVoiceCommand(childId: string, useTestMode: boolean = false) {
  // --- Audio recorder ---
  const recorder = useAudioRecorder();

  // --- Alerte température (même décision que SoinsForm) ---
  const { activeChild } = useBaby();
  const { showAlert } = useModal();
  const healthOptions = {
    birthDate: activeChild?.birthDate,
    showTemperatureAlert: (alert: Parameters<typeof showTemperatureAlertDialog>[1]) =>
      showTemperatureAlertDialog(showAlert, alert),
  };

  // --- Processing / transcription state ---
  const [isProcessing, setIsProcessing] = useState(false);
  const [transcription, setTranscription] = useState<string>("");

  // --- Test mode ---
  const [testMode, setTestMode] = useState(useTestMode);
  const [testPromptVisible, setTestPromptVisible] = useState(false);
  const [testPromptText, setTestPromptText] = useState("");

  // --- Pending command / diaper state ---
  const [pendingCommand, setPendingCommand] = useState<ParsedCommandResult | null>(null);
  const [diaperChoice, setDiaperChoiceState] = useState(true);
  const diaperChoiceRef = useRef(true);
  const [excretionSelection, setExcretionSelectionState] = useState({
    pipi: false,
    popo: false,
  });
  const excretionSelectionRef = useRef({ pipi: false, popo: false });

  // --- Modal state ---
  const [infoModal, setInfoModal] = useState({
    visible: false,
    title: "",
    message: "",
  });
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    title: string;
    /** Texte brut : repli quand `items` est absent (messages système). */
    message: string;
    /** Événements à confirmer, rendus en cellules comme dans le journal. */
    items?: VoiceEventSummary[];
    /** Avertissement de troncature, affiché au-dessus des cellules. */
    notice?: string;
    onConfirm: null | (() => ConfirmHandlerResult);
  }>({
    visible: false,
    title: "",
    message: "",
    onConfirm: null,
  });
  const [permissionModal, setPermissionModal] = useState(false);
  const [transcriptionErrorModal, setTranscriptionErrorModal] = useState(false);

  // --- Session de commande : invalidée au changement d'enfant et au démontage ---
  // Toute commande en vol (transcription, analyse, confirmation) capture le
  // numéro de session au départ : si elle n'est plus courante, on abandonne
  // sans jamais créer d'événement pour l'enfant précédent.
  const runIdRef = useRef(0);
  const previousChildIdRef = useRef(childId);
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;

  useEffect(() => {
    if (previousChildIdRef.current === childId) return;
    previousChildIdRef.current = childId;
    runIdRef.current += 1;
    setPendingCommand(null);
    setDiaperChoiceState(true);
    diaperChoiceRef.current = true;
    setExcretionSelectionState({ pipi: false, popo: false });
    excretionSelectionRef.current = { pipi: false, popo: false };
    setConfirmModal((prev) =>
      prev.visible ? { ...prev, visible: false, onConfirm: null } : prev,
    );
    setTestPromptVisible(false);
    setTestPromptText("");
    setIsProcessing(false);
    if (recorderRef.current.isRecording) {
      void recorderRef.current.cancelRecording();
    }
  }, [childId]);

  // Démontage : plus aucune commande en cours ne doit aboutir.
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  // --- Feedback helper passed to event creator ---
  const feedback: ModalFeedback = {
    showInfo: (title: string, message: string) => {
      setInfoModal({ visible: true, title, message });
    },
  };

  // =========================================================================
  // Traite plusieurs événements détectés dans une seule phrase
  // =========================================================================
  const processMultipleCommands = async (
    commands: ParsedCommandResult[],
    truncated: boolean = false,
  ) => {
    const eventDescriptions = commands.map((cmd, index) => {
      const desc = formatConfirmationMessage(cmd);
      return `${index + 1}. ${desc}`;
    }).join("\n");

    const truncationNotice = truncated
      ? `\n\n⚠️ Phrase trop longue : seuls les ${commands.length} premiers événements ont été retenus.`
      : "";
    const confirmMessage = `${commands.length} événements détectés:${truncationNotice}\n\n${eventDescriptions}`;

    const runId = runIdRef.current;
    setConfirmModal({
      visible: true,
      title: "Confirmer les ajouts",
      message: confirmMessage,
      items: commands.map((cmd, index) => buildVoiceSummary(cmd, index, { multi: true })),
      notice: truncated
        ? `Phrase trop longue : seuls les ${commands.length} premiers événements ont été retenus.`
        : undefined,
      onConfirm: async () => {
        if (runIdRef.current !== runId) return false;
        const { successCount, errors, notices, alert } = await executeMultipleCommands(
          commands,
          childId,
          healthOptions,
        );

        const summary =
          errors.length === 0
            ? `${successCount} événement(s) ajouté(s) avec succès`
            : `${successCount} événement(s) ajouté(s)\n${errors.length} erreur(s): ${errors.join(", ")}` +
              (notices.length > 0 ? `\n\n${notices.join("\n")}` : "");

        if (alert) {
          // L'alerte santé remplace la fenêtre de résumé : une seule modale, le
          // résumé en tête, l'alerte jamais cachée dessous.
          setInfoModal((prev) => ({ ...prev, visible: false }));
          showTemperatureAlertDialog(showAlert, alert, summary);
        } else if (errors.length === 0) {
          setInfoModal({ visible: true, title: "Succès", message: summary });
        } else {
          setInfoModal({ visible: true, title: "Résultat partiel", message: summary });
        }

        setIsProcessing(false);
        return successCount > 0;
      },
    });
  };

  // =========================================================================
  // Traite la commande vocale transcrite
  // =========================================================================
  const processVoiceCommand = async (text: string) => {
    const runId = runIdRef.current;
    const isStale = () => runIdRef.current !== runId;
    try {
      setTranscription(text);

      const { commands, truncated, source } = await parseCommandsSmart(text);
      if (isStale()) return;
      if (__DEV__) console.log(`🧠 Analyse: ${source}`);

      if (commands.length === 0) {
        setInfoModal({
          visible: true,
          title: "Commande non reconnue",
          message:
            `Je n'ai pas compris: "${text}"\n\n` +
            `Exemples de commandes:\n\n` +
            `➕ AJOUTER:\n` +
            `🍼 "Biberon de 150ml"\n` +
            `🤱 "Tétée gauche 15 min"\n` +
            `🥣 "Purée au déjeuner"\n` +
            `🚼 "Pipi popo" ou "Selle liquide"\n` +
            `😴 "Dodo" ou "Sieste"\n` +
            `📏 "Poids 5.2kg taille 62cm"\n\n` +
            `✏️ MODIFIER:\n` +
            `"Modifie le dernier biberon pour 180ml"\n` +
            `"Corrige la selle de 15h20, c'était liquide"\n\n` +
            `🗑️ SUPPRIMER:\n` +
            `"Supprime le dernier pipi"\n` +
            `"Efface le biberon de 14h"\n\n` +
            `⏰ TEMPS:\n` +
            `"...il y a 15 min" ou "dans 30 min"\n\n` +
            `📝 PHRASES COMPOSÉES:\n` +
            `"Il a bu 150ml et fait un pipi"`,
        });
        setIsProcessing(false);
        return;
      }

      const commandsWithChildId = commands.map(cmd => ({ ...cmd, childId }));
      if (__DEV__) console.log(`✅ ${commandsWithChildId.length} événement(s) détecté(s):`, commandsWithChildId.map(c => c.type));

      // T3.4 — pre-check role to avoid silent server-side rejection.
      // Voice CFs (validateAndCreate/Update/deleteEventCascade) require
      // owner/admin. A contributor can satisfy firestore.rules but the CF
      // refuses → optimistic UI showed success while the write never
      // landed. Block here with an explicit message instead.
      const currentUid = auth?.currentUser?.uid;
      if (currentUid) {
        try {
          const access = await getUserChildAccess(childId, currentUid);
          if (isStale()) return;
          const role = access?.role;
          if (!canManageEvents(role)) {
            setInfoModal({
              visible: true,
              title: "Action non autorisée",
              message:
                "Les commandes vocales sont réservées au parent propriétaire ou administrateur. " +
                "Demandez à l'utilisateur principal de vous changer de rôle pour modifier les événements à la voix.",
            });
            setIsProcessing(false);
            return;
          }
        } catch (err) {
          console.warn("Voice role pre-check failed, letting CF gate decide:", err);
          // Ne pas bloquer si on n'arrive pas à lire le rôle — la CF reste
          // l'autorité finale. C'est juste un meilleur message UX quand possible.
        }
      }

      // Si plusieurs événements, utiliser le flow multi-événements
      if (commandsWithChildId.length > 1) {
        await processMultipleCommands(commandsWithChildId, truncated);
        return;
      }

      // Single-event truncation (input dépassait MAX_INPUT_TEXT_LENGTH ou
      // un seul segment a généré plus d'événements que le cap).
      if (truncated) {
        console.warn("⚠️ Commande vocale tronquée : seuil MAX_EVENTS_PER_COMMAND atteint");
      }

      // Flow single-event
      const commandWithChildId = commandsWithChildId[0];

      const action = commandWithChildId.action || "add";
      let confirmTitle = "Confirmer l'ajout";

      if (action === "modify") {
        confirmTitle = "Confirmer la modification";
      } else if (action === "delete") {
        confirmTitle = "Confirmer la suppression";
      }

      // Pour modification/suppression, rechercher l'événement cible
      let targetEvent: AppEvent | null = null;
      if ((action === "modify" || action === "delete") && commandWithChildId.eventIdentifier) {
        if (__DEV__) console.log("🔍 Recherche de l'événement cible...");
        let found: Awaited<ReturnType<typeof findEventByIdentifier>>;
        try {
          found = await findEventByIdentifier(commandWithChildId.eventIdentifier, childId);
        } catch (lookupError) {
          if (isStale()) return;
          // Réseau ou autre échec : surtout pas « événement non trouvé ».
          const { title, message } = lookupFailureMessage(lookupError);
          setInfoModal({ visible: true, title, message });
          setIsProcessing(false);
          return;
        }

        if (isStale()) return;

        if (!found) {
          setInfoModal({
            visible: true,
            title: "Événement non trouvé",
            message: `Impossible de trouver ${commandWithChildId.eventIdentifier.isLast
              ? "le dernier " + commandWithChildId.type
              : commandWithChildId.eventIdentifier.targetTime
                ? `le ${commandWithChildId.type} de ${commandWithChildId.eventIdentifier.targetTime.getHours()}h${commandWithChildId.eventIdentifier.targetTime.getMinutes().toString().padStart(2, "0")}`
                : `le ${commandWithChildId.type}`
            }.\n\nVérifiez que l'événement existe.`,
          });
          setIsProcessing(false);
          return;
        }

        // T2.5 — plusieurs candidats dans la fenêtre : ne pas deviner,
        // demander à l'utilisateur de préciser. Liste les heures pour l'aider.
        if (isAmbiguous(found)) {
          const times = found.candidates.map((c) => {
            const d = c.date instanceof Date
              ? c.date
              : (c.date as any).toDate?.() ?? new Date((c.date as any).seconds * 1000);
            return `${d.getHours()}h${d.getMinutes().toString().padStart(2, "0")}`;
          });
          setInfoModal({
            visible: true,
            title: "Précision requise",
            message: `Plusieurs ${commandWithChildId.type}s trouvés (${times.join(", ")}).\n\nPrécisez l'heure exacte ou utilisez l'écran de l'événement pour le modifier directement.`,
          });
          setIsProcessing(false);
          return;
        }

        targetEvent = found;
        if (__DEV__) console.log("✅ Événement trouvé:", targetEvent.id);
      }

      // Confirmation avant action
      let confirmMessage = formatConfirmationMessage(commandWithChildId);

      if (targetEvent && (action === "modify" || action === "delete")) {
        const eventDetails = formatEventDetails(targetEvent);
        if (action === "delete") {
          confirmMessage = `${confirmMessage}\n\n📋 Détails de l'événement à supprimer:\n${eventDetails}`;
        } else {
          confirmMessage = `${confirmMessage}\n\n📋 Valeurs actuelles:\n${eventDetails}`;
        }
      }

      setPendingCommand(commandWithChildId);
      if (
        commandWithChildId.type === "couche" ||
        commandWithChildId.type === "miction" ||
        commandWithChildId.type === "selle"
      ) {
        setDiaperChoiceState(true);
        diaperChoiceRef.current = true;
      }
      if (commandWithChildId.type === "couche") {
        const hasPipi = !!("pipi" in commandWithChildId && commandWithChildId.pipi);
        const hasPopo = !!("popo" in commandWithChildId && commandWithChildId.popo);
        const nextSelection = {
          pipi: hasPipi || (!hasPipi && !hasPopo),
          popo: hasPopo,
        };
        setExcretionSelectionState(nextSelection);
        excretionSelectionRef.current = nextSelection;
      }

      // Capturer targetEvent pour la closure
      const eventToTarget = targetEvent;

      let summary = buildVoiceSummary(commandWithChildId);
      if (targetEvent && (action === "modify" || action === "delete")) {
        summary = withTargetEvent(
          summary,
          toDate(targetEvent.date),
          buildEventDetails(targetEvent, { toDate, formatDuration: formatDurationMinutes }),
        );
      }

      setConfirmModal({
        visible: true,
        title: confirmTitle,
        message: confirmMessage,
        items: [summary],
        onConfirm: async () => {
          if (isStale()) return false;
          const success = await executeCommand(
            commandWithChildId,
            childId,
            feedback,
            diaperChoiceRef.current,
            excretionSelectionRef.current,
            eventToTarget,
            healthOptions,
          );
          setIsProcessing(false);
          return success;
        },
      });
    } catch (error) {
      if (isStale()) return;
      console.error("Erreur processing:", error);
      setInfoModal({
        visible: true,
        title: "Erreur",
        message: "Impossible de traiter la commande",
      });
      setIsProcessing(false);
    }
  };

  // =========================================================================
  // Start / Stop / Cancel voice command
  // =========================================================================

  const startVoiceCommand = async () => {
    try {
      if (recorder.isRecording || isProcessing) return;
      if (!childId) {
        setInfoModal({
          visible: true,
          title: "Erreur",
          message: "Aucun enfant sélectionné",
        });
        return;
      }

      if (testMode) {
        setIsProcessing(true);
        setTestPromptText("");
        setTestPromptVisible(true);
        return;
      }

      const result = await recorder.startRecording();
      if (result === "no-permission" || result === "permission-denied-permanent") {
        // T3.2 — same modal in both cases (it deep-links to Settings),
        // which is the correct path when canAskAgain is false. When
        // canAskAgain is true the system prompt has already been shown
        // by requestPermissions/startRecording, so the modal is just a
        // fallback explaining why nothing happened.
        setPermissionModal(true);
      } else if (result === "error") {
        setInfoModal({
          visible: true,
          title: "Erreur",
          message: "Impossible de démarrer l'enregistrement",
        });
      }
    } catch (error) {
      console.error("Erreur démarrage commande vocale:", error);
      setInfoModal({
        visible: true,
        title: "Erreur",
        message: "Impossible de démarrer l'enregistrement",
      });
    }
  };

  const stopVoiceCommand = async () => {
    const runId = runIdRef.current;
    try {
      if (!recorder.isRecording) {
        setIsProcessing(false);
        return;
      }
      if (testMode) {
        setTestPromptText("");
        setTestPromptVisible(true);
        return;
      }

      setIsProcessing(true);

      const audioUri = await recorder.stopRecording();
      if (!audioUri) {
        throw new Error("Pas d'enregistrement disponible");
      }
      if (runIdRef.current !== runId) {
        // Enfant changé ou écran quitté pendant l'arrêt : l'audio ne sert plus.
        await VoiceCommandService.deleteRecording(audioUri);
        return;
      }

      // MODE TEST (after recording — legacy path, kept for safety)
      if (testMode) {
        // Pas de transcription : l'audio n'est pas utilisé, on le supprime.
        await VoiceCommandService.deleteRecording(audioUri);
        setTestPromptText("");
        setTestPromptVisible(true);
        return;
      }

      // MODE PRODUCTION: AssemblyAI
      const result = await transcribeAudio(audioUri);
      if (runIdRef.current !== runId) return;

      if (result.error === "no-api-key") {
        setConfirmModal({
          visible: true,
          title: "Configuration requise",
          message:
            "L'API AssemblyAI n'est pas configurée.\n\nLe mode test va être activé.",
          onConfirm: () => {
            setTestMode(true);
            startVoiceCommand();
            return false;
          },
        });
        setIsProcessing(false);
        return;
      }

      if (result.error === "transcription-error") {
        setTranscriptionErrorModal(true);
        return;
      }

      if (result.error === "empty" || !result.text) {
        // T3.3 — couvre les 2 cas (audio trop court côté client/CF, OU
        // AssemblyAI a renvoyé un texte vide). UX uniforme : invite à
        // réessayer plus longtemps/plus fort, sans présenter ça comme un bug.
        setInfoModal({
          visible: true,
          title: "Aucun son détecté",
          message: "Réessayez en maintenant le bouton un peu plus longtemps et en parlant clairement.",
        });
        setIsProcessing(false);
        return;
      }

      await processVoiceCommand(result.text);
    } catch (error) {
      if (runIdRef.current !== runId) return;
      console.error("Erreur traitement commande vocale:", error);
      setInfoModal({
        visible: true,
        title: "Erreur",
        message: "Impossible de traiter la commande vocale",
      });
      setIsProcessing(false);
    }
  };

  const cancelRecording = async () => {
    await recorder.cancelRecording();
  };

  // =========================================================================
  // Test mode helpers
  // =========================================================================

  const toggleTestMode = () => {
    setTestMode(!testMode);
  };

  const cancelTestPrompt = () => {
    setTestPromptVisible(false);
    setTestPromptText("");
    setIsProcessing(false);
  };

  const submitTestPrompt = async () => {
    const text = testPromptText.trim();
    if (!text) {
      cancelTestPrompt();
      return;
    }

    try {
      setTestPromptVisible(false);
      await processVoiceCommand(text);
    } catch {
      setIsProcessing(false);
    }
  };

  // =========================================================================
  // Diaper / excretion helpers
  // =========================================================================

  const setDiaperChoice = (value: boolean) => {
    setDiaperChoiceState(value);
    diaperChoiceRef.current = value;
  };

  const setExcretionSelection = (next: { pipi: boolean; popo: boolean }) => {
    setExcretionSelectionState(next);
    excretionSelectionRef.current = next;
  };

  const clearPendingCommand = () => {
    setPendingCommand(null);
    setDiaperChoiceState(true);
    diaperChoiceRef.current = true;
    setExcretionSelectionState({ pipi: false, popo: false });
    excretionSelectionRef.current = { pipi: false, popo: false };
    setIsProcessing(false);
  };

  // =========================================================================
  // Public API — identical to the original
  // =========================================================================

  return {
    isRecording: recorder.isRecording,
    isProcessing,
    transcription,
    testMode,
    testPromptVisible,
    testPromptText,
    pendingCommand,
    diaperChoice,
    excretionSelection,
    infoModal,
    confirmModal,
    permissionModal,
    transcriptionErrorModal,
    startVoiceCommand,
    stopVoiceCommand,
    cancelRecording,
    toggleTestMode,
    setTestPromptText,
    cancelTestPrompt,
    submitTestPrompt,
    setDiaperChoice,
    setExcretionSelection,
    clearPendingCommand,
    setInfoModal,
    setConfirmModal,
    setPermissionModal,
    setTranscriptionErrorModal,
    processVoiceCommand, // Pour tester manuellement
  };
}
