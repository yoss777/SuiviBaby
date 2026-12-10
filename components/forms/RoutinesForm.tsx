// components/forms/RoutinesForm.tsx
import { defaultEndFor, exceedsMaxSession, lateNapMessage, MAX_SESSION_LABEL, napCrossesMidnight, unusualSessionMessage } from "@/utils/sessionLimits";
import { pressedOpacity, RIPPLE_CLIP, usePressRipple } from "@/components/ui/pressFeedback";
import { DateTimeSectionRow } from "@/components/ui/DateTimeSectionRow";
import { formatTemperatureFr } from "@/utils/frenchNumber";
import { SheetFooter } from "@/components/forms/SheetFooter";
import { useFormDirtyGuard } from "@/components/forms/formGuard";
import { useRepeatPress } from "@/components/forms/useRepeatPress";
import { NUMERIC_BOUNDS } from "@/utils/eventBounds";

const BAIN_DUREE_MAX = NUMERIC_BOUNDS.bain.duree.max;
import { getAccentColors } from "@/components/ui/accentColors";
import { getNeutralColors } from "@/constants/dashboardColors";
import { eventColors } from "@/constants/eventColors";
import { useBaby } from "@/contexts/BabyContext";
import { useSheetDeleteWithUndo } from "@/hooks/useSheetDeleteWithUndo";
import { useModal } from "@/contexts/ModalContext";
import { useSuccessAnimation } from "@/contexts/SuccessAnimationContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  ajouterEvenementOptimistic,
  EventType,
  modifierEvenementOptimistic,
  obtenirEvenements,
  supprimerEvenement,
} from "@/services/eventsService";
import { toDate } from "@/utils/date";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  Pressable,
  View,
} from "react-native";

// Helper to remove undefined values from objects (Firebase doesn't accept undefined)
function removeUndefined<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as T;
}

// ============================================
// TYPES
// ============================================

export type RoutineType = "sommeil" | "bain" | "nettoyage_nez";
export type SleepMode = "nap" | "night";
export type SleepLocation =
  | "lit"
  | "cododo"
  | "poussette"
  | "voiture"
  | "dans les bras"
  | "autre";
export type SleepQuality = "paisible" | "agité" | "mauvais";
export type NezMethode = "serum" | "mouche_bebe" | "coton" | "autre";
export type NezResultat =
  | "efficace"
  | "mucus_clair"
  | "mucus_epais"
  | "mucus_colore";

export type RoutinesEditData = {
  id: string;
  type: RoutineType;
  date: Date | { seconds: number } | { toDate: () => Date };
  // Sommeil fields
  heureDebut?: Date | { seconds: number } | { toDate: () => Date };
  heureFin?: Date | { seconds: number } | { toDate: () => Date } | null;
  isNap?: boolean;
  location?: SleepLocation;
  quality?: SleepQuality;
  duree?: number;
  // Bain fields
  temperatureEau?: number;
  produits?: string;
  // Nettoyage nez fields
  methode?: NezMethode;
  resultat?: NezResultat;
  // Common
  note?: string;
};

export type RoutinesFormProps = {
  initialType?: RoutineType;
  initialSleepMode?: SleepMode;
  onSuccess?: () => void;
  onCancel?: () => void;
  isSubmitting: boolean;
  setIsSubmitting: (value: boolean) => void;
  onFormStepChange?: (inPicker: boolean) => void;
  editData?: RoutinesEditData;
  onDelete?: () => void;
  // For checking if there's an ongoing sleep
  sommeilEnCours?: { id: string } | null;
  onSheetTypeChange?: (sheetType: "nap" | "night" | "bain" | "nez") => void;
};

// ============================================
// CONSTANTS
// ============================================

const LOCATION_OPTIONS: SleepLocation[] = [
  "lit",
  "cododo",
  "poussette",
  "voiture",
  "dans les bras",
  "autre",
];

const QUALITY_OPTIONS: SleepQuality[] = ["paisible", "agité", "mauvais"];

// Nouveau sommeil : lieu « lit » proposé par défaut (désélectionnable). La
// qualité reste au choix de l'utilisateur (inconnue au début d'un sommeil).
// Une modification garde ce qui a été enregistré, même vide.
const DEFAULT_SLEEP_LOCATION: SleepLocation = "lit";

const METHODE_NEZ_OPTIONS: { value: NezMethode; label: string }[] = [
  { value: "serum", label: "Sérum physiologique" },
  { value: "mouche_bebe", label: "Mouche-bébé" },
  { value: "coton", label: "Coton / mouchoir" },
  { value: "autre", label: "Autre" },
];

const RESULTAT_NEZ_OPTIONS: { value: NezResultat; label: string }[] = [
  { value: "efficace", label: "Efficace" },
  { value: "mucus_clair", label: "Mucus clair" },
  { value: "mucus_epais", label: "Mucus épais" },
  { value: "mucus_colore", label: "Mucus coloré" },
];

// ============================================
// HELPERS
// ============================================

function shouldForceChronoDirty(
  editData?: RoutinesEditData | null,
  sommeilEnCours?: { id: string } | null,
): boolean {
  return !!(
    editData?.type === "sommeil" &&
    editData.heureFin &&
    sommeilEnCours &&
    editData.id === sommeilEnCours.id
  );
}

const formatTime = (date: Date) =>
  date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

const formatDateLabel = (date: Date) =>
  date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

// ============================================
// COMPONENT
// ============================================

export const RoutinesForm: React.FC<RoutinesFormProps> = ({
  initialType = "sommeil",
  initialSleepMode = "nap",
  onSuccess,
  onCancel,
  isSubmitting,
  setIsSubmitting,
  onFormStepChange,
  editData,
  onDelete,
  sommeilEnCours,
  onSheetTypeChange,
}) => {
  const ripple = usePressRipple();
  const { activeChild } = useBaby();
  const { showAlert } = useModal();
  const deleteFromSheet = useSheetDeleteWithUndo();
  const { showSuccess } = useSuccessAnimation();
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);

  const isEditing = !!editData;
  const isEditingBain = isEditing && editData.type === "bain";
  const isEditingSommeil = isEditing && editData.type === "sommeil";

  const isEditingNez = isEditing && editData.type === "nettoyage_nez";

  // Determine initial sheet type
  const getInitialSheetType = (): "nap" | "night" | "bain" | "nez" => {
    if (editData) {
      if (editData.type === "bain") return "bain";
      if (editData.type === "nettoyage_nez") return "nez";
      return editData.isNap === false ? "night" : "nap";
    }
    if (initialType === "bain") return "bain";
    if (initialType === "nettoyage_nez") return "nez";
    return initialSleepMode === "night" ? "night" : "nap";
  };

  // Deux formulaires pour le parent : ouvert en sommeil, Sieste / Nuit ;
  // ouvert en bain ou nez, Bain / Nez. Les autres types n'ont pas de sens ici.
  const scope: "sleep" | "hygiene" = (() => {
    const t = getInitialSheetType();
    return t === "bain" || t === "nez" ? "hygiene" : "sleep";
  })();

  // Form state
  const [sheetType, setSheetType] = useState<"nap" | "night" | "bain" | "nez">(
    getInitialSheetType(),
  );
  const routineAccent =
    sheetType === "bain"
      ? eventColors.bain.dark
      : sheetType === "nez"
        ? eventColors.nettoyage_nez.dark
        : eventColors.sommeil.dark;
  const chipActiveColors = getAccentColors(routineAccent, colorScheme);

  // Bain state
  const [dateHeure, setDateHeure] = useState<Date>(
    editData && editData.type === "bain" ? toDate(editData.date) : new Date(),
  );
  const [dateHeureDirty, setDateHeureDirty] = useState(false);
  const [dureeBain, setDureeBain] = useState<number>(
    (editData as any)?.duree ?? 10,
  );
  const [temperatureEau, setTemperatureEau] = useState<number>(
    editData?.temperatureEau ?? 37,
  );
  const [produits, setProduits] = useState<string>(editData?.produits ?? "");
  const [noteBain, setNoteBain] = useState<string>(
    editData?.type === "bain" ? (editData.note ?? "") : "",
  );

  // Nettoyage nez state
  const [dateNez, setDateNez] = useState<Date>(
    editData && editData.type === "nettoyage_nez"
      ? toDate(editData.date)
      : new Date(),
  );
  const [dateNezDirty, setDateNezDirty] = useState(false);
  const [methodeNez, setMethodeNez] = useState<NezMethode | undefined>(
    editData?.methode ?? undefined,
  );
  const [resultatNez, setResultatNez] = useState<NezResultat | undefined>(
    editData?.resultat ?? undefined,
  );
  const [noteNez, setNoteNez] = useState<string>(
    editData?.type === "nettoyage_nez" ? (editData.note ?? "") : "",
  );

  // Sommeil state
  const [heureDebut, setHeureDebut] = useState<Date>(
    editData?.heureDebut
      ? toDate(editData.heureDebut)
      : editData?.date
        ? toDate(editData.date)
        : new Date(),
  );
  const [heureFin, setHeureFin] = useState<Date | null>(
    editData?.heureFin ? toDate(editData.heureFin) : null,
  );
  // Fin d'une sieste : 23:59 du jour du début au plus tard.
  // Même objet tant que le début ne change pas (un nouvel objet à chaque rendu
  // relançait le sélecteur natif).
  const napEndOfDay = useMemo(() => {
    const d = new Date(heureDebut);
    d.setHours(23, 59, 0, 0);
    return d;
  }, [heureDebut]);
  const [chronoDirty, setChronoDirty] = useState(() =>
    shouldForceChronoDirty(editData, sommeilEnCours),
  );
  const [isOngoing, setIsOngoing] = useState<boolean>(
    editData ? !editData.heureFin : false,
  );
  const [isNap, setIsNap] = useState<boolean>(editData?.isNap ?? true);
  const [location, setLocation] = useState<SleepLocation | undefined>(
    editData ? (editData.location ?? undefined) : DEFAULT_SLEEP_LOCATION,
  );
  const [quality, setQuality] = useState<SleepQuality | undefined>(
    editData?.quality ?? undefined,
  );
  const [noteSommeil, setNoteSommeil] = useState<string>(
    editData?.type === "sommeil" ? (editData.note ?? "") : "",
  );

  // +/− : un pas au relâchement, répétition accélérée à l'appui long.
  const repeatPress = useRepeatPress();

  const handleDateHeureChange = useCallback((nextDate: Date) => {
    setDateHeure(nextDate);
    setDateHeureDirty(true);
  }, []);

  const handleDateNezChange = useCallback((nextDate: Date) => {
    setDateNez(nextDate);
    setDateNezDirty(true);
  }, []);

  const handleHeureDebutChange = useCallback((nextDate: Date) => {
    setHeureDebut(nextDate);
    setChronoDirty(true);
  }, []);

  // Sieste dont la fin passe minuit : elle ne peut pas finir le lendemain.
  // On propose de l'enregistrer comme une nuit, avec les mêmes heures.
  // Appelé à la validation de la roulette (jamais pendant qu'elle est
  // affichée) ou à l'enregistrement. Une seule fenêtre à la fois (clé).
  const askNapPastMidnight = (pickedEnd: Date) => {
    const endNextDay = new Date(heureDebut);
    endNextDay.setDate(endNextDay.getDate() + 1);
    endNextDay.setHours(pickedEnd.getHours(), pickedEnd.getMinutes(), 0, 0);
    showAlert(
      "Cette sieste passe minuit",
      "On l'enregistre comme une nuit, avec les mêmes heures ?",
      [
        { text: "Corriger l'heure de fin", style: "cancel" },
        {
          text: "Enregistrer comme nuit",
          onPress: () => {
            handleSelectType("night");
            setHeureFin(endNextDay);
            setChronoDirty(true);
          },
        },
      ],
      { key: "nap-past-midnight-form" },
    );
  };

  const handleHeureFinChange = useCallback((nextDate: Date | null) => {
    setHeureFin(nextDate);
    setChronoDirty(true);
  }, []);

  const handleOngoingChange = useCallback((nextOngoing: boolean) => {
    setIsOngoing(nextOngoing);
    setChronoDirty(true);
    // Terminer : fin pré-remplie (sinon « Date fin » restait masquée et la fin
    // tombait forcément aujourd'hui, même pour une session d'un autre jour).
    if (!nextOngoing) {
      setHeureFin((prev) => {
        if (prev) return prev;
        const end = defaultEndFor(heureDebut);
        if (sheetType !== "nap") return end;
        // Sieste : même jour que le début (elle ne passe pas minuit).
        const endOfDay = new Date(heureDebut);
        endOfDay.setHours(23, 59, 0, 0);
        return new Date(Math.min(end.getTime(), endOfDay.getTime()));
      });
    }
  }, [heureDebut, sheetType]);

  // ============================================
  // TYPE SELECTION
  // ============================================

  const handleSelectType = (next: "nap" | "night" | "bain" | "nez") => {
    if ((scope === "sleep") !== (next === "nap" || next === "night")) return;
    if (isEditingBain && next !== "bain") return;
    if (isEditingNez && next !== "nez") return;
    if (isEditingSommeil && (next === "bain" || next === "nez")) return;

    if (next === "nez") {
      if (sheetType !== "nez") {
        setDateNez(new Date());
        setMethodeNez(undefined);
        setResultatNez(undefined);
        setNoteNez("");
      }
      setSheetType("nez");
      onSheetTypeChange?.("nez");
      return;
    }

    if (next === "bain") {
      if (sheetType !== "bain") {
        setDateHeure(new Date());
        setDureeBain(10);
        setTemperatureEau(37);
        setProduits("");
        setNoteBain("");
      }
      setSheetType("bain");
      onSheetTypeChange?.("bain");
      return;
    }

    if (sheetType === "bain" || sheetType === "nez") {
      // Reset sleep form
      setHeureDebut(new Date());
      setHeureFin(null);
      setIsOngoing(false);
      setLocation(DEFAULT_SLEEP_LOCATION);
      setQuality(undefined);
      setNoteSommeil("");
    }
    setSheetType(next);
    setIsNap(next === "nap");
    onSheetTypeChange?.(next);
  };

  // ============================================
  // HANDLERS
  // ============================================

  // Garde-fou : la feuille demande confirmation avant de fermer une saisie
  // modifiée. Seules les valeurs saisies comptent : le type (sieste, nuit,
  // bain, nez) n'en fait pas partie en création (en édition, sieste/nuit
  // change l'événement enregistré), et les heures remises à « maintenant »
  // par un changement de type ne comptent pas (on suit les drapeaux posés par
  // les sélecteurs d'heure, pas les dates elles-mêmes).
  useFormDirtyGuard({ dateHeureDirty, dureeBain, temperatureEau, produits, noteBain, dateNezDirty, methodeNez, resultatNez, noteNez, chronoDirty, location, quality, noteSommeil, isNap: isEditing ? isNap : undefined });

  const handleSubmit = async (confirmedUnusual = false) => {
    if (!activeChild?.id || isSubmitting) return;
    const isSleep = sheetType === "nap" || sheetType === "night";
    // Un sommeil ne dure jamais 24 h (le serveur refuserait la durée, sans message).
    if (isSleep && !isOngoing && heureFin && exceedsMaxSession(heureDebut, heureFin)) {
      showAlert("Durée impossible", `Un sommeil ne peut pas durer ${MAX_SESSION_LABEL} ou plus. Vérifiez la date et l'heure de fin.`);
      return;
    }
    // En modification, heures inchangées (note, lieu, qualité) : on n'interroge
    // pas sur une saisie déjà enregistrée.
    const timesTouched = !isEditing || chronoDirty;
    // Une sieste ne passe pas minuit : sinon c'est une nuit (ou une erreur de date).
    if (timesTouched && sheetType === "nap" && !isOngoing && heureFin && napCrossesMidnight(heureDebut, heureFin)) {
      askNapPastMidnight(heureFin);
      return;
    }
    // Durée inhabituelle (sieste > 6 h, nuit > 15 h), ou sieste démarrée
    // entre 20:00 et 5:00 (plutôt une nuit) : sans doute une erreur.
    if (isSleep && timesTouched && !confirmedUnusual) {
      const unusualDuration = unusualSessionMessage(sheetType, heureDebut, isOngoing ? null : heureFin);
      const lateNap = sheetType === "nap" ? lateNapMessage(heureDebut) : null;
      const message = unusualDuration ?? lateNap;
      if (message) {
        showAlert(
          unusualDuration ? "Durée inhabituelle" : "Plutôt une nuit ?",
          message,
          [
            { text: "Corriger", style: "cancel" },
            { text: "Enregistrer quand même", onPress: () => void handleSubmit(true) },
          ],
          { key: "sleep-unusual" },
        );
        return;
      }
    }

    setIsSubmitting(true);

    if (sheetType === "nez") {
      const data = removeUndefined({
        type: "nettoyage_nez" as const,
        date:
          !isEditing || editData?.type !== "nettoyage_nez" || dateNezDirty
            ? dateNez
            : undefined,
        methode: methodeNez ?? undefined,
        resultat: resultatNez ?? undefined,
        note: noteNez.trim() ? noteNez.trim() : undefined,
      });

      if (editData && editData.type === "nettoyage_nez") {
        modifierEvenementOptimistic(
          activeChild.id,
          editData.id,
          data,
          editData,
        );
        showSuccess("default", "Nettoyage nez modifié");
      } else {
        ajouterEvenementOptimistic(activeChild.id, data);
        showSuccess("default", "Nettoyage nez ajouté");
      }
    } else if (sheetType === "bain") {
      const data = removeUndefined({
        type: "bain" as const,
        date:
          !isEditing || editData?.type !== "bain" || dateHeureDirty
            ? dateHeure
            : undefined,
        duree: dureeBain > 0 ? dureeBain : undefined,
        temperatureEau: temperatureEau > 0 ? temperatureEau : undefined,
        produits: produits.trim() ? produits.trim() : undefined,
        note: noteBain.trim() ? noteBain.trim() : undefined,
      });

      if (editData && editData.type === "bain") {
        modifierEvenementOptimistic(
          activeChild.id,
          editData.id,
          data,
          editData,
        );
        showSuccess("bath", "Bain modifié");
      } else {
        ajouterEvenementOptimistic(activeChild.id, data);
        showSuccess("bath", "Bain ajouté");
      }
    } else {
      // Sommeil
      if (!isOngoing && heureFin && heureFin.getTime() < heureDebut.getTime()) {
        showAlert(
          "Attention",
          "La date de fin ne peut pas être antérieure à la date de début.",
        );
        setIsSubmitting(false);
        return;
      }

      // Prevent creating ongoing sleep if one already exists (unless editing the same sleep)
      if (isOngoing && !isEditing) {
        // If sommeilEnCours prop is provided, use it; otherwise query Firestore
        let hasOngoingSleep = !!sommeilEnCours;
        if (!sommeilEnCours && activeChild?.id) {
          // Lecture impossible (hors ligne…) : on continue, le serveur refuse
          // un second sommeil en cours et le signale (plus de bouton gelé).
          try {
            const recentSleeps = await obtenirEvenements(activeChild.id, {
              type: "sommeil" as EventType,
              limite: 5,
            });
            hasOngoingSleep = recentSleeps.some(
              (e: any) => e.heureDebut && !e.heureFin,
            );
          } catch {
            hasOngoingSleep = false;
          }
        }
        if (hasOngoingSleep) {
          showAlert(
            "Attention",
            "Un sommeil est déjà en cours. Terminez-le avant d'en commencer un nouveau.",
          );
          setIsSubmitting(false);
          return;
        }
      }
      const isEditingSameOngoingSleep =
        editData && sommeilEnCours && editData.id === sommeilEnCours.id;
      if (
        isOngoing &&
        sommeilEnCours &&
        isEditing &&
        !isEditingSameOngoingSleep
      ) {
        showAlert(
          "Attention",
          "Un sommeil est déjà en cours. Terminez-le avant d'en commencer un nouveau.",
        );
        setIsSubmitting(false);
        return;
      }

      const fin = isOngoing ? null : (heureFin ?? undefined);
      const duree =
        heureDebut && fin
          ? Math.max(
              1,
              Math.round((fin.getTime() - heureDebut.getTime()) / 60000),
            )
          : undefined;

      if (editData && editData.type === "sommeil") {
        const shouldSendChronoDate = chronoDirty;
        // For editing, we need to explicitly send null to delete fields
        const editDataToSend: any = {
          type: "sommeil" as const,
          date: shouldSendChronoDate ? heureDebut : undefined,
          heureDebut: shouldSendChronoDate ? heureDebut : undefined,
          heureFin: chronoDirty ? (isOngoing ? null : fin) : undefined, // null will trigger deleteField() in service
          duree: chronoDirty ? (isOngoing ? null : duree) : undefined, // null will trigger deleteField() in service
          isNap: sheetType === "nap",
          // Champ vidé (désélectionné, note effacée) : null = suppression côté
          // serveur. Avant, undefined était retiré et l'ancienne valeur restait.
          location: location ?? (editData.location ? null : undefined),
          quality: quality ?? (editData.quality ? null : undefined),
          note: noteSommeil.trim() ? noteSommeil.trim() : (editData.note ? null : undefined),
        };
        // Remove undefined but keep null values
        const cleanedEditData = Object.fromEntries(
          Object.entries(editDataToSend).filter(([, v]) => v !== undefined),
        );
        modifierEvenementOptimistic(
          activeChild.id,
          editData.id,
          cleanedEditData,
          editData,
        );
        showSuccess("sleep", "Sommeil modifié");
      } else {
        // For new entries, just remove undefined values
        const data = removeUndefined({
          type: "sommeil" as const,
          date: heureDebut,
          heureDebut: heureDebut,
          heureFin: fin ?? undefined,
          duree,
          isNap: sheetType === "nap",
          location: location ?? undefined,
          quality: quality ?? undefined,
          note: noteSommeil.trim() ? noteSommeil.trim() : undefined,
        });
        ajouterEvenementOptimistic(activeChild.id, data);
        showSuccess("sleep", "Sommeil ajouté");
      }
    }

    setIsSubmitting(false);
    onSuccess?.();
  };

  // Suppression immédiate + toast « Annuler » (8 s), comme dans les listes :
  // pas de modale « irréversible » (audit UI/UX V3, R-P1-12).
  const handleDelete = () => {
    if (!editData || !activeChild?.id || isSubmitting) return;
    const childId = activeChild.id;
    const id = editData.id;
    deleteFromSheet({
      id,
      message:
        editData.type === "nettoyage_nez"
          ? "Nettoyage nez supprimé"
          : editData.type === "bain"
            ? "Bain supprimé"
            : "Sommeil supprimé",
      run: () => supprimerEvenement(childId, id),
      close: onDelete,
    });
  };

  // ============================================
  // RENDER - TYPE PICKER
  // ============================================

  const renderTypePicker = () => (
    <View style={styles.typeRow}>
      {(scope === "sleep"
        ? [
            { key: "nap", label: "Sieste", icon: "sun", lib: "fa6" },
            { key: "night", label: "Nuit", icon: "moon", lib: "fa6" },
          ]
        : [
            { key: "bain", label: "Bain", icon: "bath", lib: "fa6" },
            { key: "nez", label: "Nez", icon: "eyedropper", lib: "mci" },
          ]
      ).map((item) => {
        const active = sheetType === item.key;
        const isDisabled = isEditingBain
          ? item.key !== "bain"
          : isEditingNez
            ? item.key !== "nez"
            : isEditingSommeil
              ? item.key === "bain" || item.key === "nez"
              : false;
        return (
          <Pressable
            android_ripple={ripple}
            key={item.key}
            style={({ pressed }) => [
              styles.typeChip,
              {
                backgroundColor: active ? chipActiveColors.bg : nc.background,
                borderColor: active ? chipActiveColors.border : nc.border,
              },
              isDisabled && styles.typeChipDisabled,
              pressedOpacity(pressed),
            ]}
            disabled={isDisabled || isSubmitting}
            onPress={() => handleSelectType(item.key as any)}
            accessibilityLabel={item.label}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled: isDisabled || isSubmitting }}
          >
            {item.lib === "mci" ? (
              <MaterialCommunityIcons name={item.icon as any} size={18} color={active ? chipActiveColors.text : nc.textLight} />
            ) : (
              <FontAwesome name={item.icon as any} size={15} color={active ? chipActiveColors.text : nc.textLight} />
            )}
            <Text
              style={[
                styles.typeChipText,
                { color: active ? chipActiveColors.text : nc.textLight },
                active && styles.typeChipTextActive,
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  // ============================================
  // RENDER - SOMMEIL FORM
  // ============================================

  const renderSommeilForm = () => (
    <>
      <View style={styles.chipSection}>
        <Text style={[styles.chipLabel, { color: nc.textLight }]}>Lieu</Text>
        <View style={styles.chipRow}>
          {LOCATION_OPTIONS.map((option) => (
            <Pressable
              android_ripple={ripple}
              key={option}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor:
                    location === option ? chipActiveColors.bg : nc.background,
                  borderColor:
                    location === option ? chipActiveColors.border : nc.border,
                },
                pressedOpacity(pressed, 0.2),
              ]}
              onPress={() =>
                setLocation(location === option ? undefined : option)
              }
              disabled={isSubmitting}
              accessibilityLabel={option}
              accessibilityRole="button"
              accessibilityState={{ selected: location === option }}
              hitSlop={8}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color:
                      location === option
                        ? chipActiveColors.text
                        : nc.textLight,
                  },
                ]}
              >
                {option}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.chipSection}>
        <Text style={[styles.chipLabel, { color: nc.textLight }]}>Qualité</Text>
        <View style={styles.chipRow}>
          {QUALITY_OPTIONS.map((option) => (
            <Pressable
              android_ripple={ripple}
              key={option}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor:
                    quality === option ? chipActiveColors.bg : nc.background,
                  borderColor:
                    quality === option ? chipActiveColors.border : nc.border,
                },
                pressedOpacity(pressed, 0.2),
              ]}
              onPress={() =>
                setQuality(quality === option ? undefined : option)
              }
              disabled={isSubmitting}
              accessibilityLabel={option}
              accessibilityRole="button"
              accessibilityState={{ selected: quality === option }}
              hitSlop={8}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color:
                      quality === option ? chipActiveColors.text : nc.textLight,
                  },
                ]}
              >
                {option}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>Note</Text>
        <TextInput
          value={noteSommeil}
          onChangeText={setNoteSommeil}
          placeholder="Ajouter une note"
          placeholderTextColor={nc.textMuted}
          maxLength={1000}
          multiline
          style={[
            styles.input,
            { borderColor: nc.border, color: nc.textStrong },
          ]}
          editable={!isSubmitting}
        />
      </View>

      {/* Horaires */}
      <DateTimeSectionRow
        chrono
        chronoLabel="Horaires"
        heureDebut={heureDebut}
        heureFin={heureFin}
        onHeureDebutChange={handleHeureDebutChange}
        onHeureFinChange={handleHeureFinChange}
        showStartDate
        startDateLabel="Date début"
        // Sieste : même jour que le début, fin entre le début et 23:59 (elle ne
        // passe pas minuit). Nuit : date de fin au choix (le lendemain).
        showEndDate={sheetType !== "nap"}
        endDateLabel="Date fin"
        heureFinMaximumDate={sheetType === "nap" ? napEndOfDay : undefined}
        onEndBeforeStart={sheetType === "nap" ? askNapPastMidnight : undefined}
        showOngoingToggle
        isOngoing={isOngoing}
        onOngoingChange={handleOngoingChange}
        ongoingLabel="En cours"
        ongoingActiveColors={chipActiveColors}
        showDuration
        colorScheme={colorScheme}
        disabled={isSubmitting}
        onPickerToggle={onFormStepChange}
      />
    </>
  );

  // ============================================
  // RENDER - NETTOYAGE NEZ FORM
  // ============================================

  const renderNezForm = () => (
    <>
      <View style={styles.chipSection}>
        <Text style={[styles.chipLabel, { color: nc.textLight }]}>Méthode</Text>
        <View style={styles.chipRow}>
          {METHODE_NEZ_OPTIONS.map((option) => (
            <Pressable
              android_ripple={ripple}
              key={option.value}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor:
                    methodeNez === option.value
                      ? chipActiveColors.bg
                      : nc.background,
                  borderColor:
                    methodeNez === option.value
                      ? chipActiveColors.border
                      : nc.border,
                },
                pressedOpacity(pressed, 0.2),
              ]}
              onPress={() =>
                setMethodeNez(
                  methodeNez === option.value ? undefined : option.value,
                )
              }
              disabled={isSubmitting}
              accessibilityLabel={option.label}
              accessibilityRole="button"
              accessibilityState={{ selected: methodeNez === option.value }}
              hitSlop={8}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color:
                      methodeNez === option.value
                        ? chipActiveColors.text
                        : nc.textLight,
                  },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.chipSection}>
        <Text style={[styles.chipLabel, { color: nc.textLight }]}>
          Résultat
        </Text>
        <View style={styles.chipRow}>
          {RESULTAT_NEZ_OPTIONS.map((option) => (
            <Pressable
              android_ripple={ripple}
              key={option.value}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor:
                    resultatNez === option.value
                      ? chipActiveColors.bg
                      : nc.background,
                  borderColor:
                    resultatNez === option.value
                      ? chipActiveColors.border
                      : nc.border,
                },
                pressedOpacity(pressed, 0.2),
              ]}
              onPress={() =>
                setResultatNez(
                  resultatNez === option.value ? undefined : option.value,
                )
              }
              disabled={isSubmitting}
              accessibilityLabel={option.label}
              accessibilityRole="button"
              accessibilityState={{ selected: resultatNez === option.value }}
              hitSlop={8}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color:
                      resultatNez === option.value
                        ? chipActiveColors.text
                        : nc.textLight,
                  },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>Note</Text>
        <TextInput
          value={noteNez}
          onChangeText={setNoteNez}
          placeholder="Ajouter une note"
          placeholderTextColor={nc.textMuted}
          maxLength={1000}
          multiline
          style={[
            styles.input,
            { borderColor: nc.border, color: nc.textStrong },
          ]}
          editable={!isSubmitting}
        />
      </View>

      <DateTimeSectionRow
        value={dateNez}
        onChange={handleDateNezChange}
        colorScheme={colorScheme}
        disabled={isSubmitting}
        onPickerToggle={onFormStepChange}
      />
    </>
  );

  // ============================================
  // RENDER - BAIN FORM
  // ============================================

  const renderBainForm = () => (
    <>
      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>
          Durée (minutes)
        </Text>
        <View style={styles.quantityPickerRow}>
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.quantityButton,
              { backgroundColor: nc.backgroundPressed },
              isSubmitting && styles.quantityButtonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            {...repeatPress(() =>
                setDureeBain((value) => Math.max(0, value - 5)))}
            disabled={isSubmitting}
            accessibilityLabel="Diminuer"
          >
            <Text maxFontSizeMultiplier={1.4}
              style={[styles.quantityButtonText,
                { color: nc.textStrong },
                isSubmitting && styles.quantityButtonTextDisabled,
              ]}
            >
              -
            </Text>
          </Pressable>
          <Text style={[styles.quantityPickerValue, { color: nc.textStrong }]}>
            {dureeBain} min
          </Text>
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.quantityButton,
              { backgroundColor: nc.backgroundPressed },
              isSubmitting && styles.quantityButtonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            {...repeatPress(() => setDureeBain((value) => Math.min(BAIN_DUREE_MAX, value + 5)))}
            disabled={isSubmitting}
            accessibilityLabel="Augmenter"
          >
            <Text maxFontSizeMultiplier={1.4}
              style={[styles.quantityButtonText,
                { color: nc.textStrong },
                isSubmitting && styles.quantityButtonTextDisabled,
              ]}
            >
              +
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>
          {`Température de l'eau (°C)`}
        </Text>
        <View style={styles.quantityPickerRow}>
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.quantityButton,
              { backgroundColor: nc.backgroundPressed },
              isSubmitting && styles.quantityButtonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            {...repeatPress(() =>
                // Borne UI 32-42°C : couvre les usages réels (chauffe-eau
                // bébé recommandé ~37°C, marge confort). CF accepte 20-45.
                setTemperatureEau((value) => Math.max(32, value - 0.5)))}
            disabled={isSubmitting}
            accessibilityLabel="Diminuer"
          >
            <Text maxFontSizeMultiplier={1.4}
              style={[styles.quantityButtonText,
                { color: nc.textStrong },
                isSubmitting && styles.quantityButtonTextDisabled,
              ]}
            >
              -
            </Text>
          </Pressable>
          <Text style={[styles.quantityPickerValue, { color: nc.textStrong }]}>
            {formatTemperatureFr(temperatureEau)}
          </Text>
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.quantityButton,
              { backgroundColor: nc.backgroundPressed },
              isSubmitting && styles.quantityButtonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            {...repeatPress(() =>
                setTemperatureEau((value) => Math.min(42, value + 0.5)))}
            disabled={isSubmitting}
            accessibilityLabel="Augmenter"
          >
            <Text maxFontSizeMultiplier={1.4}
              style={[styles.quantityButtonText,
                { color: nc.textStrong },
                isSubmitting && styles.quantityButtonTextDisabled,
              ]}
            >
              +
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>
          Produits
        </Text>
        <TextInput
          value={produits}
          onChangeText={setProduits}
          placeholder="Gel lavant, huile..."
          placeholderTextColor={nc.textMuted}
          style={[
            styles.input,
            { borderColor: nc.border, color: nc.textStrong },
          ]}
          editable={!isSubmitting}
        />
      </View>

      <View style={styles.inputGroup}>
        <Text style={[styles.inputLabel, { color: nc.textLight }]}>Note</Text>
        <TextInput
          value={noteBain}
          onChangeText={setNoteBain}
          placeholder="Ajouter une note"
          placeholderTextColor={nc.textMuted}
          maxLength={1000}
          multiline
          style={[
            styles.input,
            { borderColor: nc.border, color: nc.textStrong },
          ]}
          editable={!isSubmitting}
        />
      </View>

      <DateTimeSectionRow
        value={dateHeure}
        onChange={handleDateHeureChange}
        colorScheme={colorScheme}
        disabled={isSubmitting}
        onPickerToggle={onFormStepChange}
      />
    </>
  );

  // ============================================
  // RENDER
  // ============================================

  return (
    <View style={styles.sheetContent}>
      {renderTypePicker()}

      {sheetType === "nez"
        ? renderNezForm()
        : sheetType === "bain"
          ? renderBainForm()
          : renderSommeilForm()}

      {/* Action Buttons */}
      <View style={styles.buttonsContainer}>
        {/* Pied collant : Annuler / Ajouter toujours visibles dans la feuille. */}
        <SheetFooter>
        <View style={styles.primaryRow}>
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.cancelButton,
              { backgroundColor: nc.background, borderColor: nc.border },
              isSubmitting && styles.buttonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            onPress={onCancel}
            disabled={isSubmitting}
            accessibilityLabel="Annuler"
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={2} style={[styles.cancelText, { color: nc.textNormal }]}>
              Annuler
            </Text>
          </Pressable>

          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.validateButton,
              { backgroundColor: chipActiveColors.filledBg },
              isSubmitting && styles.buttonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            onPress={() => void handleSubmit()}
            disabled={isSubmitting}
            accessibilityLabel={isEditing ? "Enregistrer" : "Ajouter"}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={2}
              style={[styles.validateText,
                {
                  color: chipActiveColors.filledText,
                },
              ]}
            >
              {isEditing ? "Enregistrer" : "Ajouter"}
            </Text>
          </Pressable>
        </View>
        </SheetFooter>

        {isEditing && (
          <Pressable
            android_ripple={ripple}
            style={({ pressed }) => [
              styles.deleteButton, isSubmitting && styles.buttonDisabled,
              pressedOpacity(pressed, 0.2),
            ]}
            onPress={handleDelete}
            disabled={isSubmitting}
            accessibilityLabel="Supprimer"
          >
            <FontAwesome name="trash" size={14} color={nc.error} />
            <Text style={[styles.deleteText, { color: nc.errorText }]}>
              Supprimer
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
};

// ============================================
// STYLES - MATCHING OTHER FORMS
// ============================================

const styles = StyleSheet.create({
  sheetContent: {
    gap: 12,
  },
  // Type selector
  // Deux grands boutons, même gabarit que Repas / Change.
  typeRow: {
    flexDirection: "row",
    gap: 8,
    paddingBottom: 8,
  },
  typeChip: {
    ...RIPPLE_CLIP,
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  typeChipActive: {
    // backgroundColor and borderColor applied inline
  },
  typeChipDisabled: {
    opacity: 0.5,
  },
  typeChipText: {
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  typeChipTextActive: {
    fontWeight: "700",
  },
  // Input group
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 16,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  // Chip section
  chipSection: {
    gap: 8,
  },
  chipLabel: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 16,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    ...RIPPLE_CLIP,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: {
    // backgroundColor and borderColor applied inline
  },
  chipText: {
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  chipTextActive: {
    // color applied inline
  },
  // Quantity picker
  quantityPickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    marginBottom: 8,
  },
  quantityButton: {
    ...RIPPLE_CLIP,
    // Cible >= 44 pt (48 dp Android), utilisable d'une main.
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  quantityButtonDisabled: {
    opacity: 0.6,
  },
  quantityButtonText: {
    fontSize: 18,
    fontWeight: "700",
  },
  quantityButtonTextDisabled: {
    opacity: 0.5,
  },
  quantityPickerValue: {
    fontSize: 16,
    fontWeight: "600",
  },
  // Action buttons
  buttonsContainer: {
    gap: 12,
    marginTop: 16,
  },
  primaryRow: {
    flexDirection: "row",
    gap: 12,
  },
  cancelButton: {
    ...RIPPLE_CLIP,
    flex: 1,
    borderWidth: 1,
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 52,
  },
  cancelText: {
    fontSize: 16,
    fontWeight: "600",
  },
  validateButton: {
    ...RIPPLE_CLIP,
    flex: 1,
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 52,
  },
  validateText: {
    fontSize: 16,
    fontWeight: "700",
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  deleteButton: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 8,
  },
  deleteText: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
});
