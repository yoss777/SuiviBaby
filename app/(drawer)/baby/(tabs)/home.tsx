import {
  InsightCard,
  MilestoneTimelineCard,
  PromenadeWidget,
  RecentEventsList,
  SleepWidget,
  StatsGroup,
  TipsCarousel,
  type StatItem,
} from "@/components/suivibaby/dashboard";
import { clockMinutesBetween } from "@/utils/clockMinutes";
import { NursingInProgressBanner } from "@/components/suivibaby/dashboard/NursingInProgressBanner";
import { ReminderWarningWatcher } from "@/components/suivibaby/dashboard/ReminderWarningWatcher";
import { flatInDark } from "@/constants/theme";
import { FirstTrackGuide } from "@/components/suivibaby/FirstTrackGuide";
import {
  getCategoryColors,
  getNeutralColors,
  itemColors,
} from "@/constants/dashboardColors";
import {
  MOMENT_REPAS_LABELS,
  MOOD_EMOJIS,
  MOOD_LABELS,
} from "@/constants/dashboardConfig";
import { useBaby } from "@/contexts/BabyContext";
import { useSheet } from "@/contexts/SheetContext";
import { useToast } from "@/contexts/ToastContext";
import { useDeleteWithUndo } from "@/hooks/useDeleteWithUndo";
import { useSoftDeletedIds } from "@/hooks/useSoftDeletedIds";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useNightMode } from "@/hooks/useNightMode";
import { useDarkAtNightNotice } from "@/hooks/useDarkAtNightNotice";
import { softDeleteNow } from "@/utils/softDeleteNow";
import { useCanManageContentState } from "@/hooks/useCanManageContent";
import { useEventEditHandler } from "@/hooks/useEventEditHandler";
import { useForegroundServerRefresh } from "@/hooks/useForegroundServerRefresh";
import { useMergedOptimisticEvents } from "@/hooks/useMergedOptimisticEvents";
import { useCalendarDay } from "@/hooks/useMinuteTick";
import { useWeeklyInsightEvents, withLiveToday } from "@/hooks/useWeeklyInsightEvents";
import { useExamRemindersAllChildren } from "@/hooks/useExamRemindersAllChildren";
import { useReminderScheduler } from "@/hooks/useReminderScheduler";
import { pruneExamReminders } from "@/services/examReminderService";
import {
  setExamRemindersSetting,
  useExamRemindersSetting,
} from "@/services/examReminderSettingStore";
import { useSmartContent } from "@/hooks/useSmartContent";
import { getWeeklyEventsCache } from "@/services/weeklyEventsCache";
import { getOptimisticEntries, subscribe as subscribeOptimistic } from "@/services/optimisticEventsStore";
import { mergeOptimisticTemperatures } from "@/utils/mergeOptimisticTemperatures";
import { useStopTimedEventWithUndo } from "@/hooks/useStopTimedEventWithUndo";
import { MilestoneTimeline } from "@/components/suivibaby/MilestoneTimeline";
import { getAgeInWeeks } from "@/utils/ageUtils";
import { getDateTime, isValidDate, toDate } from "@/utils/date";
import { buildEventDetails, getDayLabel } from "@/utils/eventDisplay";
import { formatSleepLocationWithNote } from "@/utils/sleepDisplay";
import { suggestForgottenEnd } from "@/utils/forgottenSession";
import { ajouterEvenementOptimistic, ecouterEvenementsDuJour, ecouterSessionsOuvertes, obtenirEvenements, RUNNING_SESSION_WINDOW_MS, supprimerEvenement } from "@/services/eventsService";
import { captureServiceError } from "@/utils/errorReporting";
import { obtenirPreferencesNotifications } from "@/services/userPreferencesService";
import { getPreferencesCache } from "@/services/userPreferencesCache";
import {
  buildTodayEventsData,
  getTodayEventsCache,
  getTodayTypes,
  setTodayEventsCache,
} from "@/services/todayEventsCache";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "expo-router/react-navigation";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams } from "expo-router";
import { useGuardedNavigation } from "@/hooks/useGuardedNavigation";
import { useWidgetDeepLink, type WidgetDeepLinkAction } from "@/hooks/useWidgetDeepLink";
import { auth } from "@/config/firebase";
import { useModal } from "@/contexts/ModalContext";
import { useWidgetBackTimer } from "@/hooks/useWidgetBackTimer";
import { useWidgetActionGate, WIDGET_SMALL_CONFIRM_MESSAGE } from "@/hooks/useWidgetActionGate";
import { isNapHour } from "@/utils/sleepPeriod";
import { lateNapMessage } from "@/utils/sessionLimits";
import { loadNursingTimer, saveNursingTimer, toggleSide } from "@/components/forms/nursingTimer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Easing,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  Pressable,
  View,
} from "react-native";
import { HomeSkeleton } from "@/components/suivibaby/home/HomeSkeleton";
import { HomeSmartContent } from "@/components/suivibaby/home/HomeSmartContent";
import { HomeExamCard } from "@/components/suivibaby/home/HomeExamCard";
import { HomeMilestoneCelebration } from "@/components/suivibaby/home/HomeMilestoneCelebration";
import { homeStyles as styles } from "@/components/suivibaby/home/styles";
import { startLoop } from "@/utils/motion";
import { pressedOpacity, usePressRipple } from "@/components/ui/pressFeedback";
import { usePremium } from "@/contexts/PremiumContext";
import { useNowWidgetSync } from "@/hooks/useNowWidgetSync";

// ============================================
// SKELETON LOADING (P1)
// ============================================

// Instant render — no stagger animation (utilitaire dashboard, pas de delay)
function StaggeredCard({ children }: { index?: number; visible?: boolean; children: React.ReactNode }) {
  return <>{children}</>;
}

// ============================================
// CONSTANTS
// ============================================

const RECENT_EVENTS_CUTOFF_HOURS = 24;
const RECENT_EVENTS_MAX = 7;

// ============================================
// TYPES
// ============================================

interface DashboardData {
  tetees: any[];
  biberons: any[];
  solides: any[];
  pompages: any[];
  croissances: any[];
  sommeils: any[];
  bains: any[];
  mictions: any[];
  selles: any[];
  temperatures: any[];
  medicaments: any[];
  symptomes: any[];
  vitamines: any[];
  vaccins: any[];
  activites: any[];
  jalons: any[];
  nettoyagesNez: any[];
}

interface MealsStats {
  total: {
    count: number;
    quantity: number;
    lastTime?: string;
    lastTimestamp?: number;
  };
  seins: {
    count: number;
    lastTime?: string;
    lastTimestamp?: number;
  };
  biberons: {
    count: number;
    quantity: number;
    lastTime?: string;
    lastTimestamp?: number;
  };
  solides: {
    count: number;
    lastTime?: string;
    lastTimestamp?: number;
  };
  /** Last meal timestamp across all days (not just today) */
  lastAbsoluteTimestamp?: number;
}

interface TodayStats {
  meals: MealsStats;
  pompages: {
    count: number;
    quantity: number;
    lastTime?: string;
    lastTimestamp?: number;
    lastAbsoluteTimestamp?: number;
  };
  sommeil: {
    count: number;
    totalMinutes: number;
    /** Sommeils terminés seulement : le widget ajoute lui-même le sommeil en cours. */
    finishedMinutes: number;
    lastTime?: string;
    lastTimestamp?: number;
  };
  mictions: {
    count: number;
    lastTime?: string;
    lastTimestamp?: number;
    lastAbsoluteTimestamp?: number;
  };
  selles: {
    count: number;
    lastTime?: string;
    lastTimestamp?: number;
    lastAbsoluteTimestamp?: number;
  };
  vitamines: { count: number; lastTime?: string; lastTimestamp?: number; lastAbsoluteTimestamp?: number };
  vaccins: { count: number; lastTime?: string; lastTimestamp?: number };
}


// ============================================
// COMPONENT
// ============================================

export default function HomeDashboard() {
  const ripple = usePressRipple();
  const rippleBorderless = { ...ripple, borderless: true };
  const { push: guardedPush } = useGuardedNavigation();
  const { activeChild, reminderPreferences, children: babyChildren } = useBaby();
  const { firstTrack } = useLocalSearchParams<{ firstTrack?: string }>();
  const [showFirstTrackGuide, setShowFirstTrackGuide] = useState(firstTrack === "true");
  const colorScheme = useColorScheme() ?? "light";
  // La nuit (22 h – 7 h), l'Accueil va à l'essentiel : pas de conseils éditoriaux.
  const { isNightMode, animations: nightAnimations } = useNightMode();
  // 1.0.24 : prévient une fois les comptes en Clair du sombre la nuit.
  useDarkAtNightNotice();
  const nc = getNeutralColors(colorScheme);
  const cat = getCategoryColors(colorScheme);
  const headerOwnerId = useRef(`home-${Math.random().toString(36).slice(2)}`);
  const { openSheet: openSheetRaw } = useSheet();
  const { showToast, showActionToast } = useToast();
  const { showConfirm, showAlert } = useModal();
  const scheduleDelete = useDeleteWithUndo();
  // R7: Reminder prefs come from BabyContext's real-time listener (no extra Firestore read)
  const remindersEnabled = reminderPreferences.enabled;
  const reminderThresholds = reminderPreferences.thresholds;
  const [showRecentHint, setShowRecentHint] = useState(false);
  const {
    mergedEvents: mergedTodayEvents,
    setFirestoreEvents,
    refreshMerged,
  } = useMergedOptimisticEvents<any>({
    childId: activeChild?.id,
  });

  // Sessions ouvertes sur la fenêtre du serveur (24 h) : une session ouverte
  // avant hier restait invisible mais bloquait tout démarrage.
  const { mergedEvents: openSessionEvents, setFirestoreEvents: setOpenSessionEvents } = useMergedOptimisticEvents<any>({
    childId: activeChild?.id,
  });
  useEffect(() => {
    if (!activeChild?.id) return;
    setOpenSessionEvents([]);
    return ecouterSessionsOuvertes(activeChild.id, setOpenSessionEvents, (error) => {
      // Jamais silencieux : sans cette écoute, une session ouverte peut rester
      // invisible et bloquer un démarrage (« déjà en cours »).
      captureServiceError(error, { service: "home", operation: "ecouterSessionsOuvertes" });
      showToast("Sessions en cours indisponibles : vérifiez la connexion.", 5000);
    });
  }, [activeChild?.id, setOpenSessionEvents, showToast]);

  const [refreshTick, setRefreshTick] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dismissedInsightIds, setDismissedInsightIds] = useState<Set<string>>(new Set());
  const { canManage: canManageContent, known: canManageKnown } = useCanManageContentState();

  const [showMilestonesModal, setShowMilestonesModal] = useState(false);
  const lastBackPressRef = useRef(0);

  const [softDeletedIds, setSoftDeletedIds] = useSoftDeletedIds();
  const softDeletedIdsRef = useRef<Set<string>>(new Set());
  // Keep ref in sync with state for use in closures (scheduleMerge)
  softDeletedIdsRef.current = softDeletedIds;
  const prefsCached = getPreferencesCache();
  const [tipsEnabled, setTipsEnabled] = useState(prefsCached?.tips ?? true);
  // null tant que la préférence n'est pas lue : la carte ne planifie rien avant.
  // Réglage partagé avec l'écran des notifications : le réactiver là-bas
  // replanifie le rappel sans relancer l'app.
  const examRemindersEnabled = useExamRemindersSetting();
  const [insightsEnabled, setInsightsEnabled] = useState(prefsCached?.insights ?? true);
  const [correlationsEnabled, setCorrelationsEnabled] = useState(prefsCached?.correlations ?? true);

  // États des données — initialisés depuis le cache boot pour éviter le flash
  const emptyData: DashboardData = {
    tetees: [],
    biberons: [],
    solides: [],
    pompages: [],
    croissances: [],
    mictions: [],
    selles: [],
    sommeils: [],
    bains: [],
    temperatures: [],
    medicaments: [],
    symptomes: [],
    vitamines: [],
    vaccins: [],
    activites: [],
    jalons: [],
    nettoyagesNez: [],
  };
  const initialCache = activeChild?.id ? getTodayEventsCache(activeChild.id) : null;
  const [data, setData] = useState<DashboardData>(
    initialCache ? { ...emptyData, ...initialCache } : emptyData,
  );
  // Bébé à qui appartiennent `data` (cache ou réponse du serveur). Juste après
  // un changement de bébé, `activeChild` a déjà changé mais pas encore les
  // données : un lien du widget attend, sinon il agissait sur l'ancien bébé.
  const [dataChildId, setDataChildId] = useState<string | null>(initialCache ? activeChild?.id ?? null : null);
  // Bébé de la dernière réponse du serveur : ses données ne sont dans `data`
  // qu'après la fusion (anti-rebond de 50 ms), d'où le relais par l'effet de fusion.
  const serverChildRef = useRef<string | null>(null);
  // Enfant actif à l'instant (lu après une attente : changé entre-temps ?).
  const activeChildIdRef = useRef<string | undefined>(activeChild?.id);
  useEffect(() => {
    activeChildIdRef.current = activeChild?.id;
  }, [activeChild?.id]);

  const [todayStats, setTodayStats] = useState<TodayStats>({
    meals: {
      total: { count: 0, quantity: 0 },
      seins: { count: 0 },
      biberons: { count: 0, quantity: 0 },
      solides: { count: 0 },
    },
    pompages: { count: 0, quantity: 0 },
    sommeil: { count: 0, totalMinutes: 0, finishedMinutes: 0 },
    mictions: { count: 0 },
    selles: { count: 0 },
    vitamines: { count: 0 },
    vaccins: { count: 0 },
  });
  // Bébé pour lequel `todayStats` a été calculé (les rappels attendent qu'il
  // soit l'enfant actif : avant, ils partaient de statistiques vides ou de
  // celles de l'enfant précédent).
  const [statsChildId, setStatsChildId] = useState<string | null>(null);

  // S7.6 : l'accueil ne porte plus le tick à la minute (chaque widget qui
  // affiche l'heure a le sien) ; il ne suit que le changement de jour.
  const currentDay = useCalendarDay();
  const hasInitialCache = !!initialCache;
  const [loading, setLoading] = useState({
    tetees: !hasInitialCache,
    biberons: !hasInitialCache,
    solides: !hasInitialCache,
    pompages: !hasInitialCache,
    croissances: !hasInitialCache,
    sommeils: !hasInitialCache,
    bains: !hasInitialCache,
    mictions: !hasInitialCache,
    selles: !hasInitialCache,
    temperatures: !hasInitialCache,
    medicaments: !hasInitialCache,
    symptomes: !hasInitialCache,
    vitamines: !hasInitialCache,
    vaccins: !hasInitialCache,
    activites: !hasInitialCache,
    jalons: !hasInitialCache,
    nettoyagesNez: !hasInitialCache,
  });

  // Global loaded state for entrance animations
  const isDataLoaded = useMemo(() => {
    return (
      !loading.tetees &&
      !loading.biberons &&
      !loading.pompages &&
      !loading.mictions &&
      !loading.selles &&
      !loading.vitamines &&
      !loading.vaccins &&
      !loading.sommeils &&
      !loading.jalons
    );
  }, [loading]);

  const handleRefresh = useCallback(async () => {
    if (!activeChild?.id) return;
    setIsRefreshing(true);
    try {
      // Fetch one-shot depuis le serveur sans recréer le listener
      // Le listener existant continue de tourner et recevra les updates
      const freshEvents = await obtenirEvenements(activeChild.id, {
        type: getTodayTypes() as any,
        depuis: (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(0,0,0,0); return d; })(),
        jusqu: (() => { const d = new Date(); d.setDate(d.getDate() + 1); return new Date(d.getTime() - 1); })(),
      });
      setFirestoreEvents(freshEvents, { preserveExisting: true });
    } catch {
      // Le listener existant garde les données en cache
    } finally {
      setIsRefreshing(false);
    }
  }, [activeChild?.id, setFirestoreEvents]);

  useForegroundServerRefresh({
    enabled: !!activeChild?.id,
    childId: activeChild?.id,
    refresh: async () => {
      if (!activeChild?.id) return [];
      const depuis = new Date();
      depuis.setDate(depuis.getDate() - 1);
      depuis.setHours(0, 0, 0, 0);
      const jusqu = new Date();
      jusqu.setDate(jusqu.getDate() + 1);
      jusqu.setHours(0, 0, 0, 0);
      const jusquInclusive = new Date(jusqu.getTime() - 1);
      return obtenirEvenements(activeChild.id, {
        type: getTodayTypes() as any,
        depuis,
        jusqu: jusquInclusive,
        source: "server",
      });
    },
    apply: (freshEvents) => {
      setFirestoreEvents(freshEvents);
    },
  });

  const openSheet = useCallback(
    (props: Parameters<typeof openSheetRaw>[0]) => {
      openSheetRaw({
        ...props,
        onSuccess: () => {
          (props as any).onSuccess?.();
          showToast("Enregistré ✓");
        },
      });
    },
    [openSheetRaw],
  );

  const handleEventDelete = useCallback((event: any) => {
    if (event.id?.startsWith?.('__optimistic_')) {
      showToast('Enregistrement en cours...');
      return;
    }
    if (!activeChild?.id || !event?.id) return;
    // Suppression unitaire immédiate et annulable (toast « Annuler » 8 s), sans
    // modale préalable : rien n'est perdu tant que le toast est affiché.
    // La suppression part après le délai d'annulation, ou tout de suite si
    // l'app passe en arrière-plan ; « Réessayer » relance sans fermeture périmée.
    const eventId = event.id as string;
    const childId = activeChild.id;
    softDeleteNow({
      id: eventId,
      message: "Événement supprimé",
      run: () => supprimerEvenement(childId, eventId),
      setHiddenIds: setSoftDeletedIds,
      scheduleDelete,
    });
  }, [activeChild?.id, scheduleDelete, showToast]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") {
        return undefined;
      }

      const handleBackPress = () => {
        if (showMilestonesModal) {
          setShowMilestonesModal(false);
          return true;
        }

        const now = Date.now();
        if (now - lastBackPressRef.current < 2000) {
          BackHandler.exitApp();
          return true;
        }

        lastBackPressRef.current = now;
        showToast("Appuyez encore une fois pour fermer");
        return true;
      };

      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        handleBackPress,
      );

      return () => {
        subscription.remove();
        lastBackPressRef.current = 0;
      };
    }, [showMilestonesModal, showToast]),
  );

  const formatTime = useCallback((date: Date) => {
    if (!isValidDate(date)) return "--:--";
    return date.toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }, []);

  const formatDuration = useCallback((minutes?: number) => {
    if (!minutes || minutes <= 0) return "0 min";
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
  }, []);

  const buildDetails = useCallback(
    (event: any) => buildEventDetails(event, { toDate, formatDuration }),
    [formatDuration],
  );


  const handleViewAllPress = useCallback(() => {
    guardedPush("/baby/chrono" as any);
  }, [guardedPush]);

  const recentEvents = useMemo(() => {
    // Candidats triés du plus récent au plus ancien : la fenêtre des 24 h et la
    // limite sont appliquées par RecentEventsList (tick à la minute interne).
    const merged = [
      ...data.tetees,
      ...data.biberons,
      ...data.solides,
      ...data.pompages,
      ...data.croissances,
      ...data.sommeils,
      ...data.bains,
      ...data.mictions,
      ...data.selles,
      ...data.temperatures,
      ...data.medicaments,
      ...data.symptomes,
      ...data.vitamines,
      ...data.vaccins,
      ...data.activites,
      ...data.jalons,
      ...data.nettoyagesNez,
    ].map((event) => ({
      ...event,
      type: event.type,
      date: event.date,
    }));

    const filtered = merged
      .filter((event) => !softDeletedIds.has(event.id))
      .sort((a, b) => getDateTime(b.date) - getDateTime(a.date));
    return filtered;
  }, [
    data.biberons,
    data.solides,
    data.croissances,
    data.mictions,
    data.pompages,
    data.sommeils,
    data.bains,
    data.selles,
    data.temperatures,
    data.medicaments,
    data.symptomes,
    data.tetees,
    data.vaccins,
    data.vitamines,
    data.activites,
    data.jalons,
    data.nettoyagesNez,
    softDeletedIds,
  ]);

  // P3: detect empty state (no events at all today)
  const hasAnyTodayData = useMemo(() => {
    return (
      todayStats.meals.total.count > 0 ||
      todayStats.pompages.count > 0 ||
      todayStats.sommeil.count > 0 ||
      todayStats.mictions.count > 0 ||
      todayStats.selles.count > 0 ||
      recentEvents.length > 0
    );
  }, [todayStats, recentEvents]);

  // Schedule/cancel local reminder notifications based on prefs + last event timestamps
  useReminderScheduler(
    activeChild?.id,
    reminderPreferences,
    todayStats,
    isDataLoaded && activeChild?.id != null && dataChildId === activeChild.id && statsChildId === activeChild.id,
  );

  // Rappels d'examen des autres enfants dont on est Parent : relus et replanifiés
  // (la carte d'accueil ne suit que l'enfant affiché).
  useExamRemindersAllChildren({
    children: babyChildren,
    activeChildId: activeChild?.id,
    uid: auth.currentUser?.uid,
    enabled: examRemindersEnabled,
    quietHours: reminderPreferences.quietHours,
  });

  // Rappels d'examen des enfants qui ne sont plus accessibles : annulés.
  // Liste vide ignorée (chargement en cours ; la déconnexion annule tout).
  const childIdsKey = babyChildren.map((c) => c.id).sort().join(",");
  useEffect(() => {
    if (!childIdsKey) return;
    pruneExamReminders(childIdsKey.split(",")).catch((e) =>
      captureServiceError(e, { service: "examReminders", operation: "prune" }),
    );
  }, [childIdsKey]);

  // Load tips preference from notification settings (re-check on screen focus)
  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      obtenirPreferencesNotifications()
        .then((prefs) => {
          if (!mounted) return;
          setTipsEnabled((prev) => prev === prefs.tips ? prev : prefs.tips);
          setExamRemindersSetting(prefs.examReminders ?? true);
          setInsightsEnabled((prev) => prev === (prefs.insights ?? true) ? prev : (prefs.insights ?? true));
          setCorrelationsEnabled((prev) => prev === (prefs.correlations ?? true) ? prev : (prefs.correlations ?? true));
        })
        .catch((e) => {
          // Préférence illisible : on ne planifie rien et on n'annule rien (le
          // réglage reste « non lu ») ; nouvel essai au prochain affichage.
          captureServiceError(e, { service: "examReminders", operation: "readPreference" });
        });
      return () => { mounted = false; };
    }, []),
  );

  // Load dismissed insight IDs from storage
  useEffect(() => {
    AsyncStorage.getItem("@dismissed_insights")
      .then((raw) => {
        if (raw) setDismissedInsightIds(new Set(JSON.parse(raw)));
      })
      .catch(() => {});
  }, []);

  const handleDismissInsight = useCallback((insightId: string) => {
    setDismissedInsightIds((prev) => {
      const next = new Set(prev);
      next.add(insightId);
      AsyncStorage.setItem("@dismissed_insights", JSON.stringify([...next])).catch(() => {});
      return next;
    });
  }, []);

  // Smart Content : 7 derniers jours pour le moteur d'insights. Lecture
  // différée après le premier rendu, filtrée par type, en cache par jour
  // (voir hooks/useWeeklyInsightEvents.ts).
  const weeklyEvents = useWeeklyInsightEvents(activeChild?.id, refreshTick);

  // Températures optimistes ou en file hors ligne : elles comptent pour l'alerte
  // santé dès la saisie (lecture seule de l'API publique du store optimiste).
  const [optimisticTick, setOptimisticTick] = useState(0);
  useEffect(() => subscribeOptimistic(() => setOptimisticTick((t) => t + 1)), []);
  const allEventsForInsights = useMemo(
    () =>
      activeChild?.id
        ? mergeOptimisticTemperatures(
            withLiveToday(weeklyEvents, mergedTodayEvents as any[]),
            getOptimisticEntries(activeChild.id),
            toDate,
          )
        : weeklyEvents,
    // optimisticTick : le store n'est pas réactif par lui-même.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weeklyEvents, mergedTodayEvents, activeChild?.id, optimisticTick],
  );

  // Semaine chargée (cache rempli) : condition pour évaluer série et nuits longues.
  const weeklyLoaded = useMemo(
    () => (activeChild?.id ? getWeeklyEventsCache(activeChild.id) !== null : false),
    // weeklyEvents : le cache n'est pas réactif, son remplissage change cette référence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weeklyEvents, activeChild?.id],
  );

  const smartContent = useSmartContent({
    events: allEventsForInsights,
    childId: activeChild?.id ?? null,
    babyBirthDate: activeChild?.birthDate ?? null,
    babyName: activeChild?.name ?? "",
    tipsEnabled,
    insightsEnabled,
    correlationsEnabled,
  });

  const todayJalons = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return data.jalons.filter((item) => {
      if (softDeletedIds.has(item.id)) return false;
      const date = toDate(item.date);
      return date >= today && date < tomorrow;
    });
  }, [data.jalons, softDeletedIds]);

  const todayMoodEvent = useMemo(() => {
    const moods = todayJalons
      .filter((item) => item.typeJalon === "humeur")
      .sort((a, b) => getDateTime(b.date) - getDateTime(a.date));
    return moods[0] ?? null;
  }, [todayJalons]);

  const handleSetMood = useCallback(
    (value: 1 | 2 | 3 | 4 | 5) => {
      if (!activeChild?.id) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ajouterEvenementOptimistic(activeChild.id, {
        type: "jalon",
        typeJalon: "humeur",
        humeur: value,
        titre: "Humeur du jour",
        date: new Date(),
      });
      showToast("Humeur enregistrée");
    },
    [activeChild?.id, showToast],
  );
  const sommeilEnCours = useMemo(() => {
    // « En cours » = ouverte depuis moins de 24 h, comme le serveur (au-delà,
    // oubliée : elle ne bloque plus un démarrage, ni ici ni côté serveur).
    const open = (item: any) =>
      !softDeletedIds.has(item.id) &&
      !item.heureFin &&
      !!item.heureDebut &&
      isValidDate(toDate(item.heureDebut)) &&
      Date.now() - toDate(item.heureDebut).getTime() < RUNNING_SESSION_WINDOW_MS;
    return (
      data.sommeils.find(open) ??
      // Ouverte avant hier (hors des événements chargés) : la même que voit le serveur.
      (openSessionEvents as any[]).find((e) => e.type === "sommeil" && open(e))
    );
  }, [data.sommeils, softDeletedIds, openSessionEvents]);

  // Promenade en cours detection (same pattern as sommeil)
  const promenadeEnCours = useMemo(() => {
    const open = (item: any) =>
      !softDeletedIds.has(item.id) &&
      item.typeActivite === "promenade" &&
      !!item.heureDebut &&
      !item.heureFin &&
      isValidDate(toDate(item.heureDebut)) &&
      Date.now() - toDate(item.heureDebut).getTime() < RUNNING_SESSION_WINDOW_MS;
    return (
      data.activites.find(open) ??
      // Ouverte avant hier (hors des événements chargés) : la même que voit le serveur.
      (openSessionEvents as any[]).find((e) => e.type === "activite" && open(e))
    );
  }, [data.activites, softDeletedIds, openSessionEvents]);

  const handleEventEdit = useEventEditHandler(
    openSheet,
    toDate,
    headerOwnerId,
    sommeilEnCours,
    promenadeEnCours,
    showToast,
  );

  const stableOnEventPress = useMemo(
    () => (canManageContent ? handleEventEdit : undefined),
    [canManageContent, handleEventEdit],
  );
  const stableOnEventDelete = useMemo(
    () => (canManageContent ? handleEventDelete : undefined),
    [canManageContent, handleEventDelete],
  );

  // Début des activités en cours (ms) : les widgets calculent eux-mêmes la durée.
  const sleepStartTs = useMemo(() => {
    if (!sommeilEnCours?.heureDebut) return undefined;
    const start = toDate(sommeilEnCours.heureDebut);
    return isValidDate(start) ? start.getTime() : undefined;
  }, [sommeilEnCours]);
  const promenadeStartTs = useMemo(() => {
    if (!promenadeEnCours?.heureDebut) return undefined;
    const start = toDate(promenadeEnCours.heureDebut);
    return isValidDate(start) ? start.getTime() : undefined;
  }, [promenadeEnCours]);

  // Widget d'écran d'accueil « Bébé maintenant » : mêmes données que l'Accueil.
  const { isPremium } = usePremium();
  // Fil du jour du widget : tout ce qui n’est ni repas ni change (jalons compris, comme le fil du home).
  const widgetOthers = useMemo(
    () => [
      ...data.vitamines,
      ...data.medicaments,
      ...data.temperatures,
      ...data.symptomes,
      ...data.vaccins,
      ...data.bains,
      ...data.nettoyagesNez,
      ...data.pompages,
      ...data.croissances,
      ...data.activites,
      ...data.sommeils,
      ...data.jalons,
    ],
    [
      data.vitamines,
      data.medicaments,
      data.temperatures,
      data.symptomes,
      data.vaccins,
      data.bains,
      data.nettoyagesNez,
      data.pompages,
      data.croissances,
      data.activites,
      data.sommeils,
      data.jalons,
    ],
  );
  // Dernier repas / change sur tout l'historique (fiche de l'enfant, tenue par
  // le serveur) : null = aucun jamais, absent = inconnu (cache, ancienne fiche).
  const childLastEventAt = (activeChild as { lastEventAt?: Record<string, unknown> } | null)?.lastEventAt;
  const widgetLastEventAt = useMemo(() => {
    if (!childLastEventAt || typeof childLastEventAt !== "object") return undefined;
    const ms = (v: unknown): number | null | undefined => {
      if (v === null) return null;
      if (v === undefined) return undefined;
      const d = toDate(v as any);
      return isValidDate(d) ? d.getTime() : undefined;
    };
    return { repas: ms(childLastEventAt.repas), changes: ms(childLastEventAt.changes) };
  }, [childLastEventAt]);
  // Valeurs simples (pas les objets session) : un nouvel objet à contenu égal
  // ne relance pas le calcul du widget (jalon 4).
  const sleepIsNap = sommeilEnCours?.isNap;
  const sleepChildId = (sommeilEnCours as { childId?: string } | undefined)?.childId;
  const walkChildId = (promenadeEnCours as { childId?: string } | undefined)?.childId;
  const widgetParams = useMemo(
    () => ({
      childId: activeChild?.id,
      childName: activeChild?.name ?? "",
      ready: isDataLoaded,
      toMs: (value: unknown) => toDate(value as any).getTime(),
      tetees: data.tetees,
      biberons: data.biberons,
      solides: data.solides,
      mictions: data.mictions,
      selles: data.selles,
      others: widgetOthers,
      sleepStartMs: sleepStartTs,
      sleepIsNap,
      sleepChildId,
      walkChildId,
      walkStartMs: promenadeStartTs,
      sleepTotalMinutes: todayStats.sommeil.finishedMinutes,
      lastAbsoluteMealMs: todayStats.meals.lastAbsoluteTimestamp,
      lastEventAt: widgetLastEventAt,
      isPremium,
      // Droits pas encore connus : comme avant (vrai), le widget se corrige au chargement.
      canWrite: canManageContent || !canManageKnown,
      reminders: { enabled: remindersEnabled, thresholds: reminderThresholds },
    }),
    [
      activeChild?.id,
      activeChild?.name,
      isDataLoaded,
      data.tetees,
      data.biberons,
      data.solides,
      data.mictions,
      data.selles,
      widgetOthers,
      sleepStartTs,
      sleepIsNap,
      sleepChildId,
      walkChildId,
      promenadeStartTs,
      todayStats.sommeil.finishedMinutes,
      todayStats.meals.lastAbsoluteTimestamp,
      widgetLastEventAt,
      isPremium,
      canManageContent,
      canManageKnown,
      remindersEnabled,
      reminderThresholds,
    ],
  );
  useNowWidgetSync(widgetParams);

  // Shared pulse animation for all active widgets (sleep + promenade sync)
  const sharedPulseAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const hasActiveWidget = !!sommeilEnCours || !!promenadeEnCours;
    // Respiration décorative : coupée la nuit et avec « Réduire les animations ».
    if (hasActiveWidget && nightAnimations.decorative) {
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(sharedPulseAnim, {
            toValue: 1.02,
            duration: 1500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sharedPulseAnim, {
            toValue: 1,
            duration: 1500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      startLoop(pulse);
      return () => pulse.stop();
    } else {
      sharedPulseAnim.setValue(1);
    }
  }, [!!sommeilEnCours, !!promenadeEnCours, sharedPulseAnim, nightAnimations.decorative]);

  // ============================================
  // STATS GROUPS DATA
  // ============================================

  // Alimentation Group
  const alimentationGroup = useMemo((): {
    summary: string;
    timeSinceTimestamp?: number;
    timeSinceLabel?: string;
    lastTime?: string;
    warnings: { timestamp?: number; thresholdMs: number | null }[];
    items: StatItem[];
  } => {
    const biberonQty = todayStats.meals.biberons.quantity;
    const pompageQty = todayStats.pompages.quantity;

    // Check for meal warning — threshold "repas" covers biberon, tétée, solide
    const repasThresholdMs =
      remindersEnabled && reminderThresholds.repas > 0
        ? reminderThresholds.repas * 60 * 60 * 1000
        : null;
    const mealsLastTs =
      todayStats.meals.total.lastTimestamp ??
      todayStats.meals.lastAbsoluteTimestamp;

    // Check for pompage warning
    const pompagesThresholdMs =
      remindersEnabled && reminderThresholds.pompages > 0
        ? reminderThresholds.pompages * 60 * 60 * 1000
        : null;
    const pompageLastTs = todayStats.pompages.lastTimestamp;
    // Les dépassements sont évalués par StatsGroup (tick à la minute interne).
    const warnings = [
      { timestamp: mealsLastTs, thresholdMs: repasThresholdMs },
      { timestamp: pompageLastTs, thresholdMs: pompagesThresholdMs },
    ];

    // Count unique meals: events within 30 min = 1 meal
    const MEAL_GROUP_MS = 30 * 60 * 1000;
    const today = new Date();
    const startOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const endOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + 1,
    );
    // Only count lait maternel/infantile biberons as meals (not eau, jus, autre)
    const mealBiberons = data.biberons.filter(
      (e: any) => !e.typeBiberon || e.typeBiberon === "lait_maternel" || e.typeBiberon === "lait_infantile",
    );
    const allMealTimestamps = [
      ...data.tetees,
      ...mealBiberons,
      ...data.solides,
    ]
      .map((e) => toDate(e.date).getTime())
      .filter((t) => t >= startOfToday.getTime() && t < endOfToday.getTime())
      .sort((a, b) => a - b);
    let mealCount = 0;
    let lastMealGroupTs = -Infinity;
    for (const ts of allMealTimestamps) {
      if (ts - lastMealGroupTs > MEAL_GROUP_MS) {
        mealCount++;
        lastMealGroupTs = ts;
      }
    }

    // Use only meals timestamp (not pompages) for "il y a" display
    const mealsTimestampToday = todayStats.meals.total.lastTimestamp;
    const displayTimestamp =
      mealsTimestampToday ?? todayStats.meals.lastAbsoluteTimestamp;
    const lastTime =
      displayTimestamp !== undefined
        ? formatTime(new Date(displayTimestamp))
        : undefined;

    const summaryParts = [`${mealCount} repas`];
    if (biberonQty > 0) summaryParts.push(`${biberonQty}\u00A0ml biberon`);
    if (pompageQty > 0) summaryParts.push(`${pompageQty}\u00A0ml tiré`);
    const summaryNode = summaryParts.join(" · ");

    return {
      summary: summaryNode,
      timeSinceTimestamp: displayTimestamp,
      lastTime,
      warnings,
      items: [
        {
          key: "seins",
          label: "Tétées",
          value: todayStats.meals.seins.count,
          unit: "fois",
          icon: "person-breastfeeding",
          color: itemColors.tetee,
          lastTimestamp: todayStats.meals.seins.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/stats?tab=tetees&returnTo=home" as any)
            : undefined,
        },
        {
          key: "biberons",
          label: "Biberons",
          value:
            todayStats.meals.biberons.count > 0
              ? `${todayStats.meals.biberons.count} • ${todayStats.meals.biberons.quantity}ml`
              : "0",
          icon: "baby-bottle",
          iconType: "mc" as const,
          color: itemColors.biberon,
          lastTimestamp: todayStats.meals.biberons.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/stats?tab=biberons&returnTo=home" as any)
            : undefined,
        },
        {
          key: "solides",
          label: "Solides",
          value: todayStats.meals.solides.count,
          unit: "fois",
          icon: "bowl-food",
          color: itemColors.solide,
          lastTimestamp: todayStats.meals.solides.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/stats?tab=solides&returnTo=home" as any)
            : undefined,
        },
        {
          key: "pompages",
          label: "Tire-lait",
          value:
            todayStats.pompages.count > 0
              ? `${todayStats.pompages.count} • ${todayStats.pompages.quantity}ml`
              : "0",
          icon: "pump-medical",
          color: itemColors.pompage,
          lastTimestamp: todayStats.pompages.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/stats?tab=pompages&returnTo=home" as any)
            : undefined,
        },
      ],
    };
  }, [guardedPush, 
    todayStats,
    data.tetees,
    data.biberons,
    data.solides,
    formatTime,
    canManageContent,
    remindersEnabled,
    reminderThresholds.repas,
    reminderThresholds.pompages,
  ]);

  // Santé Group (Couches + Vitamines + Vaccins)
  const santeGroup = useMemo((): {
    summary: string;
    timeSinceTimestamp?: number;
    timeSinceLabel?: string;
    lastTime?: string;
    warnings: { timestamp?: number; thresholdMs: number | null }[];
    items: StatItem[];
  } => {
    const mictionCount = todayStats.mictions.count;
    const selleCount = todayStats.selles.count;
    const vitamineCount = todayStats.vitamines.count;
    const vaccinCount = todayStats.vaccins.count;

    // Check for warnings — based on most recent change (miction OR selle)
    const changesThresholdMs =
      remindersEnabled && reminderThresholds.changes > 0
        ? reminderThresholds.changes * 60 * 60 * 1000
        : null;

    const lastChangeTimestamp = Math.max(
      todayStats.mictions.lastTimestamp ?? 0,
      todayStats.selles.lastTimestamp ?? 0,
    );
    const warnings = [
      {
        timestamp: lastChangeTimestamp > 0 ? lastChangeTimestamp : undefined,
        thresholdMs: changesThresholdMs,
      },
    ];

    // Use only changes (mictions/selles) timestamp for "il y a" display (not vitamines/vaccins)
    const changesTimestampsToday = [
      todayStats.mictions.lastTimestamp,
      todayStats.selles.lastTimestamp,
    ].filter((t): t is number => !!t);
    const mostRecentChangeToday =
      changesTimestampsToday.length > 0
        ? Math.max(...changesTimestampsToday)
        : undefined;

    // Use absolute timestamp for mictions/selles if no activity today
    const absoluteTimestamps = [
      todayStats.mictions.lastAbsoluteTimestamp,
      todayStats.selles.lastAbsoluteTimestamp,
    ].filter((t): t is number => !!t);
    const mostRecentAbsolute =
      absoluteTimestamps.length > 0
        ? Math.max(...absoluteTimestamps)
        : undefined;

    const displayTimestamp = mostRecentChangeToday ?? mostRecentAbsolute;
    const lastTime =
      displayTimestamp !== undefined
        ? formatTime(new Date(displayTimestamp))
        : undefined;

    // Count unique changes: miction + selle within 2 min = 1 change
    const CHANGE_GROUP_MS = 2 * 60 * 1000;
    const today = new Date();
    const startOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const endOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + 1,
    );
    const allChangeTimestamps = [...data.mictions, ...data.selles]
      .map((e) => toDate(e.date).getTime())
      .filter((t) => t >= startOfToday.getTime() && t < endOfToday.getTime())
      .sort((a, b) => a - b);
    let changeCount = 0;
    let lastChangeGroupTs = -Infinity;
    for (const ts of allChangeTimestamps) {
      if (ts - lastChangeGroupTs > CHANGE_GROUP_MS) {
        changeCount++;
        lastChangeGroupTs = ts;
      }
    }

    const summaryParts = [`${changeCount} change${changeCount > 1 ? "s" : ""}`];
    if (vitamineCount > 0)
      summaryParts.push(
        `${vitamineCount} vitamine${vitamineCount > 1 ? "s" : ""}`,
      );
    if (vaccinCount > 0)
      summaryParts.push(`${vaccinCount} vaccin${vaccinCount > 1 ? "s" : ""}`);

    return {
      summary: summaryParts.join(" · "),
      timeSinceTimestamp: displayTimestamp,
      lastTime,
      warnings,
      items: [
        {
          key: "mictions",
          label: "Mictions",
          value: mictionCount,
          unit: "fois",
          icon: "water",
          color: itemColors.miction,
          lastTimestamp: todayStats.mictions.lastTimestamp,
          onPress: canManageContent
            ? () =>
                guardedPush("/baby/diapers?tab=mictions&returnTo=home" as any)
            : undefined,
        },
        {
          key: "selles",
          label: "Selles",
          value: selleCount,
          unit: "fois",
          icon: "poop",
          color: itemColors.selle,
          lastTimestamp: todayStats.selles.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/diapers?tab=selles&returnTo=home" as any)
            : undefined,
        },
        {
          key: "vitamines",
          label: "Vitamines",
          value: vitamineCount,
          unit: vitamineCount > 1 ? "prises" : "prise",
          icon: "pills",
          color: itemColors.vitamine,
          lastTimestamp: todayStats.vitamines.lastTimestamp,
          onPress: canManageContent
            ? () =>
                guardedPush("/baby/soins?type=vitamine&returnTo=home" as any)
            : undefined,
        },
        {
          key: "vaccins",
          label: "Vaccins",
          value: vaccinCount,
          unit: vaccinCount > 1 ? "reçus" : "reçu",
          icon: "syringe",
          color: itemColors.vaccin,
          lastTimestamp: todayStats.vaccins.lastTimestamp,
          onPress: canManageContent
            ? () => guardedPush("/baby/soins?type=vaccin&returnTo=home" as any)
            : undefined,
        },
      ],
    };
  }, [guardedPush, 
    todayStats,
    data.mictions,
    data.selles,
    formatTime,
    remindersEnabled,
    reminderThresholds.changes,
    canManageContent,
  ]);

  // Démarrage en vol : l'événement optimiste n'apparaît dans sommeilEnCours /
  // promenadeEnCours qu'après le prochain rendu. Sans ce verrou, deux appuis
  // rapprochés (ou un lien du widget traité deux fois) créaient deux sessions.
  // Rangé par bébé : un démarrage chez un bébé ne bloque pas l'autre.
  const startingRef = useRef<Record<string, number>>({});
  const START_LOCK_MS = 10_000;
  const startLocked = (childId: string, kind: "sleep" | "walk") =>
    Date.now() - (startingRef.current[`${childId}:${kind}`] ?? 0) < START_LOCK_MS;
  const lockStart = (childId: string, kind: "sleep" | "walk") => {
    startingRef.current[`${childId}:${kind}`] = Date.now();
  };

  // Sieste démarrée entre 20:00 et 5:00 : c'est plutôt une nuit, on demande.
  const askLateNap = useCallback((startNap: () => void, startNight: () => void) => {
    const late = lateNapMessage(new Date());
    if (!late) {
      startNap();
      return;
    }
    showAlert(
      "Plutôt une nuit ?",
      late,
      [
        { text: "Démarrer une nuit", onPress: startNight },
        { text: "Démarrer une sieste", onPress: startNap },
        { text: "Annuler", style: "cancel" },
      ],
      { key: "late-nap" },
    );
  }, [showAlert]);

  const handleStartSleep = useCallback(
    (isNap: boolean, fromWidget = false) => {
      if (!activeChild?.id || sommeilEnCours) return false;
      if (startLocked(activeChild.id, "sleep")) return false;
      lockStart(activeChild.id, "sleep");
      const childId = activeChild.id;
      ajouterEvenementOptimistic(
        childId,
        {
          type: "sommeil" as const,
          heureDebut: new Date(),
          date: new Date(),
          isNap,
          // Mesure de l'usage des boutons du widget (décision du 2026-11-15).
          ...(fromWidget ? { source: "widget" } : {}),
        },
        {
          // Lancée entre-temps sur un autre appareil : rien de créé, on le dit.
          onAlreadyRunning: () => {
            startingRef.current[`${childId}:sleep`] = 0;
            showToast(isNap ? "Sieste déjà en cours" : "Nuit déjà en cours");
          },
          // Échec : un nouvel appui doit pouvoir réessayer tout de suite.
          onFailed: () => {
            startingRef.current[`${childId}:sleep`] = 0;
          },
        },
      );
      if (!fromWidget) showToast(isNap ? "Sieste démarrée" : "Nuit démarrée");
      return true;
    },
    [activeChild?.id, sommeilEnCours, showToast],
  );

  // Session de plus de 24 h : formulaire pour l'heure de fin réelle (déclarés plus bas).
  const editSleepRef = useRef<(suggestedEnd?: Date) => void>(() => {});
  const editWalkRef = useRef<(suggestedEnd?: Date) => void>(() => {});
  // Sessions en cours lues au moment d'une réponse (sieste passée minuit).
  const runningIdsRef = useRef<(string | undefined)[]>([]);
  runningIdsRef.current = [sommeilEnCours?.id, promenadeEnCours?.id];
  const isStillRunning = useCallback((id: string) => runningIdsRef.current.includes(id), []);
  const stopTimedEventWithUndo = useStopTimedEventWithUndo<any>({
    childId: activeChild?.id,
    isStillRunning,
    onTooLong: (event, suggestedEnd) =>
      event.type === "sommeil" ? editSleepRef.current(suggestedEnd) : editWalkRef.current(suggestedEnd),
    getSuccessLabel: (event, { isUnderOneMinute }) => {
      const shortSuffix = isUnderOneMinute ? " (moins d'1 min)" : "";
      if (event.type === "sommeil") {
        return `${event.isNap ? "Sieste terminée" : "Nuit terminée"}${shortSuffix}`;
      }
      return `Balade terminée${shortSuffix}`;
    },
  });

  // Tap direct — écrit heureFin/duree immédiatement, sans passer par la sheet.
  // Toast Annuler (5 s demandées, 8 s au minimum : ACTION_TOAST_MIN_MS) : rouvre l'event via 2ᵉ écriture (heureFin/duree → null).
  const handleStopSleep = useCallback(() => {
    stopTimedEventWithUndo(sommeilEnCours);
  }, [sommeilEnCours, stopTimedEventWithUndo]);

  // `suggestedEnd` : fin proposée par l'arrêt (sieste passée minuit). Appelé
  // aussi comme onPress : un argument qui n'est pas une Date est ignoré.
  const handleEditSleepInSheet = useCallback((suggestedEnd?: unknown) => {
    if (!activeChild?.id || !sommeilEnCours?.id) return;
    if (sommeilEnCours.id.startsWith('__optimistic_')) {
      showToast('Enregistrement en cours...');
      return;
    }
    const start = toDate(sommeilEnCours.heureDebut);
    // Session oubliée (sieste > 6 h, nuit > 15 h) : le formulaire s'ouvre en
    // mode terminé, heure de fin plausible pré-remplie (à ajuster), sinon
    // l'heure saisie partait dans le début et la session restait ouverte.
    const forgottenEnd =
      suggestedEnd instanceof Date
        ? suggestedEnd
        : suggestForgottenEnd(start, sommeilEnCours.isNap === false ? "night" : "nap");

    openSheet({
      ownerId: headerOwnerId.current,
      formType: "routines",
      routineType: "sommeil",
      sleepMode: sommeilEnCours.isNap ? "nap" : "night",
      editData: {
        id: sommeilEnCours.id,
        type: "sommeil",
        date: start,
        heureDebut: start,
        ...(forgottenEnd ? { heureFin: forgottenEnd } : {}),
        isNap: sommeilEnCours.isNap,
        location: sommeilEnCours.location,
        quality: sommeilEnCours.quality,
        note: sommeilEnCours.note,
      },
      sommeilEnCours,
    });
  }, [activeChild?.id, sommeilEnCours, openSheet, showToast]);

  // Reprise de la tétée en cours : la feuille Repas reprend le brouillon du chrono.
  const handleResumeNursing = useCallback(() => {
    openSheetRaw({
      ownerId: headerOwnerId.current,
      formType: "meals",
      mealType: "tetee",
    });
  }, [openSheetRaw]);

  // Appui sur une zone du widget : formulaire de la catégorie.

  // Promenade start/stop handlers
  const handleStartPromenade = useCallback((fromWidget = false) => {
    if (!activeChild?.id || promenadeEnCours) return false;
    if (startLocked(activeChild.id, "walk")) return false;
    lockStart(activeChild.id, "walk");
    const childId = activeChild.id;
    ajouterEvenementOptimistic(
      childId,
      {
        type: "activite" as const,
        typeActivite: "promenade",
        heureDebut: new Date(),
        date: new Date(),
        ...(fromWidget ? { source: "widget" } : {}),
      },
      {
        onAlreadyRunning: () => {
          startingRef.current[`${childId}:walk`] = 0;
          showToast("Balade déjà en cours");
        },
        onFailed: () => {
          startingRef.current[`${childId}:walk`] = 0;
        },
      },
    );
    if (!fromWidget) showToast("Balade démarrée");
    return true;
  }, [activeChild?.id, promenadeEnCours, showToast]);

  const handleStopPromenade = useCallback(() => {
    stopTimedEventWithUndo(promenadeEnCours);
  }, [promenadeEnCours, stopTimedEventWithUndo]);

  // Session démarrée depuis le widget : « Annuler » la supprime. Lue au
  // moment de l'appui sur Annuler (l'événement optimiste a pu recevoir son id),
  // mais seulement si c'est bien celle de cet appui : même bébé, marquée
  // « widget », démarrée à cet instant. Sinon (bébé changé entre-temps) on ne
  // supprime rien : la session d'un autre bébé ne doit jamais partir.
  const runningRef = useRef({ childId: activeChild?.id, sommeilEnCours, promenadeEnCours });
  runningRef.current = { childId: activeChild?.id, sommeilEnCours, promenadeEnCours };
  const undoWidgetStart = useCallback(
    (kind: "sleep" | "walk", childId: string, startedAtMs: number) => {
      cancelWidgetBack();
      // Annulé : un nouvel appui sur le widget doit pouvoir redémarrer.
      startingRef.current[`${childId}:${kind}`] = 0;
      const running = runningRef.current;
      const event = kind === "sleep" ? running.sommeilEnCours : running.promenadeEnCours;
      const sameStart =
        !!event?.heureDebut && Math.abs(toDate(event.heureDebut).getTime() - startedAtMs) < 60_000;
      // Créée par cet utilisateur : jamais la session lancée par l'autre parent.
      const mine = !!event?.userId && event.userId === auth.currentUser?.uid;
      if (running.childId !== childId || !event?.id || event.source !== "widget" || !sameStart || !mine) {
        showToast("Rien à annuler pour ce bébé");
        return;
      }
      if (String(event.id).startsWith("__optimistic_")) {
        showToast("Enregistrement en cours, réessayez dans un instant");
        return;
      }
      const eventId = event.id as string;
      softDeleteNow({
        id: eventId,
        message: kind === "sleep" ? "Sommeil annulé" : "Balade annulée",
        run: () => supprimerEvenement(childId, eventId),
        setHiddenIds: setSoftDeletedIds,
        scheduleDelete,
      });
    },
    // cancelWidgetBack (useCallback sans dépendance) et setSoftDeletedIds
    // (setter d'état) sont stables ; cancelWidgetBack est déclaré plus bas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleDelete, showToast],
  );

  // Android : retour auto à l'Accueil après une action du widget (hooks/useWidgetBackTimer.ts).
  const { schedule: scheduleWidgetBack, cancel: cancelWidgetBack } = useWidgetBackTimer();

  const runWidgetAction = useCallback(
    (action: WidgetDeepLinkAction, opts?: { nap?: boolean }) => {
      // Proche (lecture seule) : pas de formulaire, l'Accueil suffit.
      if (!canManageContent) {
        showToast("Seuls les parents peuvent faire une saisie");
        return;
      }
      // Démarrer / arrêter depuis le widget : même effet que les boutons de
      // l'Accueil (arrêt avec « Annuler » pendant 8 s au minimum).
      // Démarrage depuis le widget : message « … démarrée · Annuler » avec
      // vibration, marqué source "widget" (mesure), puis retour à l'écran
      // d'accueil après 8,5 s sans toucher l'écran (Android).
      if (action === "sleep-start") {
        if (sommeilEnCours) showToast(sommeilEnCours.isNap ? "Sieste déjà en cours" : "Nuit déjà en cours");
        else {
          const startWith = (nap: boolean) => {
            const childId = activeChild?.id;
            const startedAt = Date.now();
            if (childId && handleStartSleep(nap, true)) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              showActionToast(
                nap ? "Sieste démarrée" : "Nuit démarrée",
                "Annuler",
                () => undoWidgetStart("sleep", childId, startedAt),
                5000, // durée demandée ; le minimum de 8 s (ACTION_TOAST_MIN_MS) s'applique
              );
              scheduleWidgetBack();
            } else if (childId) showToast("Démarrage déjà en cours");
          };
          const nap = opts?.nap ?? isNapHour(new Date());
          // Widget pas encore passé en « Nuit » : une sieste entre 20:00 et
          // 5:00 est plutôt une nuit (règle de Yoss).
          if (nap) askLateNap(() => startWith(true), () => startWith(false));
          else startWith(false);
        }
        return;
      }
      if (action === "sleep-stop") {
        if (sommeilEnCours) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          // Retour auto seulement si l'arrêt est écrit : une question (sieste
          // passée minuit) ou le formulaire (plus de 24 h) attend une réponse.
          if (stopTimedEventWithUndo(sommeilEnCours, { endSource: "widget" }, { onUndo: cancelWidgetBack })) {
            scheduleWidgetBack();
          }
        } else showToast("Aucun sommeil en cours");
        return;
      }
      if (action === "walk-start") {
        if (promenadeEnCours) showToast("Balade déjà en cours");
        else {
          const childId = activeChild?.id;
          const startedAt = Date.now();
          if (childId && handleStartPromenade(true)) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showActionToast("Balade démarrée", "Annuler", () => undoWidgetStart("walk", childId, startedAt), 5000); // minimum de 8 s appliqué
            scheduleWidgetBack();
          } else if (childId) showToast("Démarrage déjà en cours");
        }
        return;
      }
      if (action === "walk-stop") {
        if (promenadeEnCours) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          // Retour auto seulement si l'arrêt est écrit : une question (sieste
          // passée minuit) ou le formulaire (plus de 24 h) attend une réponse.
          if (stopTimedEventWithUndo(promenadeEnCours, { endSource: "widget" }, { onUndo: cancelWidgetBack })) {
            scheduleWidgetBack();
          }
        } else showToast("Aucune balade en cours");
        return;
      }
      // Arrêter la tétée : le chrono s'arrête à l'instant de l'appui, puis la
      // feuille Repas s'ouvre pour l'enregistrer (côtés et durées à vérifier).
      if (action === "nursing-stop") {
        const childId = activeChild?.id;
        if (!childId) return;
        void (async () => {
          const now = Date.now();
          const state = await loadNursingTimer(childId, now);
          if (state?.runningSide) {
            await saveNursingTimer(childId, toggleSide(state, state.runningSide, now));
          }
          // Bébé changé pendant l'attente : la feuille Repas ne s'ouvre pas pour
          // un autre enfant (le chrono de celui-ci est bien arrêté).
          if (activeChildIdRef.current !== childId) return;
          handleResumeNursing();
        })();
        return;
      }
      // Ligne « sommeil » du widget : le sommeil en cours à modifier, sinon
      // un nouveau sommeil (sieste ou nuit selon l'heure, comme l'Accueil).
      if (action === "sleep") {
        if (sommeilEnCours) handleEditSleepInSheet();
        else
          openSheetRaw({
            ownerId: headerOwnerId.current,
            formType: "routines",
            routineType: "sommeil",
            sleepMode: isNapHour(new Date()) ? "nap" : "night",
          });
        return;
      }
      if (action === "diaper") {
        openSheetRaw({ ownerId: headerOwnerId.current, formType: "diapers", diapersType: "miction" });
      } else if (action === "nursing") {
        handleResumeNursing();
      } else {
        // Même type de repas que le dernier noté (tétée, biberon ou solide).
        const latest = (list: { date: unknown }[]) =>
          list.reduce((max, e) => Math.max(max, toDate(e.date as any).getTime() || 0), 0);
        const candidates = [
          ["tetee", latest(data.tetees)],
          ["biberon", latest(data.biberons)],
          ["solide", latest(data.solides)],
        ] as const;
        const [mealType] = candidates.reduce((best, c) => (c[1] > best[1] ? c : best), ["biberon", 0] as const);
        openSheetRaw({ ownerId: headerOwnerId.current, formType: "meals", mealType });
      }
    },
    [
      askLateNap,
      canManageContent,
      showToast,
      activeChild?.id,
      sommeilEnCours,
      promenadeEnCours,
      handleStartSleep,
      handleStartPromenade,
      stopTimedEventWithUndo,
      showActionToast,
      undoWidgetStart,
      scheduleWidgetBack,
      cancelWidgetBack,
      openSheetRaw,
      handleResumeNursing,
      handleEditSleepInSheet,
      data.tetees,
      data.biberons,
      data.solides,
    ],
  );
  // Démarrer / arrêter depuis un lien : clé de l'appareil, sinon confirmation
  // (hooks/useWidgetActionGate.ts, testé à part).
  const openFromWidget = useWidgetActionGate({
    run: runWidgetAction,
    canManageContent,
    activeChildId: activeChild?.id,
    confirm: showConfirm,
  });
  // Petit widget iPhone avec plusieurs sessions (un seul lien) : on demande
  // laquelle arrêter ; chaque choix fait l'arrêt habituel (avec « Annuler »).
  // Dernière version de runWidgetAction : un choix fait dans une boîte restée
  // ouverte agit sur l'état actuel, pas sur celui de son ouverture.
  const runWidgetActionRef = useRef(runWidgetAction);
  runWidgetActionRef.current = runWidgetAction;
  // Choix confirmé dans une boîte native : seulement si le bébé n'a pas changé.
  const runPicked = useCallback((childId: string, action: WidgetDeepLinkAction) => {
    if (activeChildIdRef.current !== childId) return;
    runWidgetActionRef.current(action);
  }, []);
  // Choix depuis le petit widget : fenêtre de l'app (boutons empilés au-delà
  // de deux), « Annuler » toujours en dernier, une seule question à la fois.
  const askNative = useCallback((title: string, buttons: { text: string; onPress: () => void }[]) => {
    showAlert(
      title,
      WIDGET_SMALL_CONFIRM_MESSAGE,
      [...buttons, { text: "Annuler", style: "cancel" }],
      { key: `widget-ask:${title}` },
    );
  }, [showAlert]);

  // Petit widget iPhone avec plusieurs sessions (un seul lien) : on demande
  // laquelle arrêter ; chaque choix fait l'arrêt habituel (avec « Annuler »).
  const pickStopFromWidget = useCallback(async () => {
    const childId = activeChild?.id;
    if (!childId) return;
    if (!canManageContent) {
      showToast("Seuls les parents peuvent faire une saisie");
      return;
    }
    const nursing = await loadNursingTimer(childId, Date.now()).catch(() => null);
    if (activeChildIdRef.current !== childId) return;
    const choices: { text: string; action: WidgetDeepLinkAction }[] = [];
    if (sommeilEnCours) choices.push({ text: sommeilEnCours.isNap ? "Arrêter la sieste" : "Arrêter la nuit", action: "sleep-stop" });
    if (promenadeEnCours) choices.push({ text: "Arrêter la balade", action: "walk-stop" });
    if (nursing?.runningSide) choices.push({ text: "Arrêter la tétée", action: "nursing-stop" });
    if (choices.length === 0) {
      showToast("Aucune session en cours");
      return;
    }
    askNative(
      choices.length === 1 ? `${choices[0].text} ?` : "Arrêter quelle session ?",
      choices.map((c) => ({ text: c.text, onPress: () => runPicked(childId, c.action) })),
    );
  }, [activeChild?.id, canManageContent, sommeilEnCours, promenadeEnCours, showToast, askNative, runPicked]);

  // Petit widget iPhone, tétée : un appui sert aussi à changer de côté, d'où
  // « Voir la tétée » (feuille Repas, sans rien arrêter).
  const askNursingStopFromWidget = useCallback(async () => {
    const childId = activeChild?.id;
    if (!childId) return;
    const nursing = await loadNursingTimer(childId, Date.now()).catch(() => null);
    if (activeChildIdRef.current !== childId) return;
    if (!nursing?.runningSide) {
      // Widget pas encore à jour : rien à arrêter, on ouvre la tétée.
      runPicked(childId, "nursing");
      return;
    }
    askNative("Arrêter la tétée ?", [
      { text: "Arrêter et enregistrer", onPress: () => runPicked(childId, "nursing-stop") },
      { text: "Voir la tétée", onPress: () => runPicked(childId, "nursing") },
    ]);
  }, [activeChild?.id, askNative, runPicked]);

  const openWidgetLink = useCallback(
    (action: WidgetDeepLinkAction, opts?: { nap?: boolean; linkKey?: string; fromSmall?: boolean }) => {
      if (action === "stop-pick") void pickStopFromWidget();
      else if (action === "nursing-stop" && opts?.fromSmall && canManageContent) void askNursingStopFromWidget();
      else openFromWidget(action, opts);
    },
    [pickStopFromWidget, askNursingStopFromWidget, openFromWidget, canManageContent],
  );
  useWidgetDeepLink({
    ready: isDataLoaded && canManageKnown && dataChildId != null && dataChildId === activeChild?.id,
    open: openWidgetLink,
  });

  const handleEditPromenadeInSheet = useCallback((suggestedEnd?: unknown) => {
    if (!activeChild?.id || !promenadeEnCours?.id) return;
    if (promenadeEnCours.id.startsWith('__optimistic_')) {
      showToast('Enregistrement en cours...');
      return;
    }
    const start = toDate(promenadeEnCours.heureDebut);
    const forgottenEnd = suggestedEnd instanceof Date ? suggestedEnd : suggestForgottenEnd(start, "walk");

    openSheet({
      ownerId: headerOwnerId.current,
      formType: "activities",
      activiteType: "promenade",
      editData: {
        id: promenadeEnCours.id,
        typeActivite: "promenade",
        date: start,
        heureDebut: start,
        ...(forgottenEnd ? { heureFin: forgottenEnd } : {}),
        description: promenadeEnCours.description ?? promenadeEnCours.note,
      },
      promenadeEnCours,
    });
  }, [activeChild?.id, promenadeEnCours, openSheet, showToast]);
  editSleepRef.current = handleEditSleepInSheet;
  editWalkRef.current = handleEditPromenadeInSheet;

  // ============================================
  // EFFECTS
  // ============================================

  useEffect(() => {
    let cancelled = false;
    const HINT_STORAGE_KEY = "home:recentHintCount";
    const MAX_HINT_SHOWS = 3;

    const loadHintState = async () => {
      try {
        const raw = await AsyncStorage.getItem(HINT_STORAGE_KEY);
        if (cancelled) return;
        const current = raw ? Number.parseInt(raw, 10) : 0;
        if (Number.isNaN(current) || current >= MAX_HINT_SHOWS) return;
        setShowRecentHint(true);
        await AsyncStorage.setItem(HINT_STORAGE_KEY, String(current + 1));
      } catch {
        if (!cancelled) setShowRecentHint(true);
      }
    };

    loadHintState();
    return () => {
      cancelled = true;
    };
  }, []);

  // R7: Reminder prefs are now read from BabyContext (real-time, no extra Firestore read)

  // ============================================
  // EFFECTS - DATA LISTENERS
  // ============================================

  // Écoute en temps réel de toutes les données
  // Re-subscribe when day changes to get fresh "today" range
  useEffect(() => {
    if (!activeChild?.id) return;
    setLoadError(false);

    const handleListenerError = () => {
      setLoadError(true);
      setLoading({
        tetees: false,
        biberons: false,
        solides: false,
        pompages: false,
        croissances: false,
        sommeils: false,
        bains: false,
        mictions: false,
        selles: false,
        temperatures: false,
        medicaments: false,
        symptomes: false,
        vitamines: false,
        vaccins: false,
        activites: false,
        jalons: false,
        nettoyagesNez: false,
      });
      setIsRefreshing(false);
    };

    const cached = getTodayEventsCache(activeChild.id);
    serverChildRef.current = null;
    // Même bébé (relance au changement de jour) : ses données restent les
    // siennes, le lien n'attend pas. Autre bébé sans cache : on attend.
    const childId = activeChild.id;
    setDataChildId((prev) => (cached || prev === childId ? childId : null));

    // Si on a le cache, l'utiliser immédiatement sans afficher de loading
    if (cached) {
      setData((prev) => ({ ...prev, ...cached }));
      // La fusion part du cache, pas d'une liste vide : une re-fusion avant la
      // réponse du serveur (waitForServer, focus de l'onglet) remplaçait les
      // données du cache par « 0 repas / 0 change », écrit aussi dans le widget.
      setFirestoreEvents(Object.values(cached).flat());
      setLoading({
        tetees: false,
        biberons: false,
        solides: false,
        pompages: false,
        croissances: false,
        sommeils: false,
        bains: false,
        mictions: false,
        selles: false,
        temperatures: false,
        medicaments: false,
        symptomes: false,
        vitamines: false,
        vaccins: false,
        activites: false,
        jalons: false,
        nettoyagesNez: false,
      });
    } else {
      // Pas de cache, afficher le loading
      setLoading({
        tetees: true,
        biberons: true,
        solides: true,
        pompages: true,
        croissances: true,
        sommeils: true,
        bains: true,
        mictions: true,
        selles: true,
        temperatures: true,
        medicaments: true,
        symptomes: true,
        vitamines: true,
        vaccins: true,
        activites: true,
        jalons: true,
        nettoyagesNez: true,
      });
    }

    let loadingSet = false;

    const unsubscribe = ecouterEvenementsDuJour(
      activeChild.id,
      (events) => {
        setFirestoreEvents(events);
        serverChildRef.current = activeChild.id;
        // Journée vide : rien à fusionner, les données (vides) sont déjà justes.
        if (events.length === 0) setDataChildId(activeChild.id);
        // Cache du jour tenu à jour (il amorce la fusion au prochain retour
        // sur cet enfant) : seulement les évènements d'aujourd'hui, l'écouteur
        // couvrant aussi hier.
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        setTodayEventsCache(
          activeChild.id,
          buildTodayEventsData(events.filter((e: any) => toDate(e.date).getTime() >= startOfToday.getTime())),
        );
        if (!loadingSet) {
          loadingSet = true;
          setLoading({
            tetees: false,
            biberons: false,
            solides: false,
            pompages: false,
            croissances: false,
            sommeils: false,
            bains: false,
            mictions: false,
            selles: false,
            temperatures: false,
            medicaments: false,
            symptomes: false,
            vitamines: false,
            vaccins: false,
            activites: false,
            jalons: false,
            nettoyagesNez: false,
          });
        }
      },
      { waitForServer: true },
      handleListenerError,
    );


    return () => {
      unsubscribe();
    };
    // Note: refreshTick retiré des deps — le refresh utilise un fetch one-shot
    // (handleRefresh) au lieu de recréer le listener, ce qui évitait un flash vide.
  }, [activeChild?.id, currentDay, setFirestoreEvents]);

  useEffect(() => {
    const todayData = buildTodayEventsData(mergedTodayEvents as any[]);
    setData((prev) => ({ ...prev, ...todayData }));
    if (serverChildRef.current) setDataChildId(serverChildRef.current);
    setSoftDeletedIds((prev) => {
      if (prev.size === 0) return prev;
      const dataIds = new Set((mergedTodayEvents as any[]).map((e: any) => e.id));
      const next = new Set<string>();
      prev.forEach((id) => {
        if (id && dataIds.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [mergedTodayEvents]);

  // Re-merge on tab focus — frozen tabs miss state updates
  useFocusEffect(
    useCallback(() => {
      refreshMerged();
    }, [refreshMerged]),
  );

  useEffect(() => {
    if (!activeChild?.id) return;
    const cached = getTodayEventsCache(activeChild.id);
    setData(cached ? { ...emptyData, ...cached } : emptyData);
    setSoftDeletedIds(new Set());
    // Note: pas de setFirestoreEvents([]) ici — le hook useMergedOptimisticEvents
    // se reset déjà quand childId change (useEffect interne ligne 106-123).
    // Un reset explicite ici créait un état vide transitoire.
  }, [activeChild?.id]);

  // ============================================
  // EFFECTS - STATS CALCULATION
  // ============================================

  // Calcul des statistiques du jour
  useEffect(() => {
    const today = new Date();
    const startOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const endOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + 1,
    );

    // Filtrer les entrées pour ne garder que celles d'aujourd'hui
    // (exclut aussi les events en cours de soft-delete pour cohérence avec la timeline)
    const filterToday = (items: any[]) =>
      items.filter((item) => {
        if (softDeletedIdsRef.current.has(item.id)) return false;
        const itemDate = toDate(item.date);
        return itemDate >= startOfToday && itemDate < endOfToday;
      });

    // Exclure les events optimistic des calculs de timestamps pour les notifications
    const excludeOptimistic = (items: any[]) =>
      items.filter((item) => !item.id?.startsWith?.('__optimistic_'));

    // Filtre spécial pour le sommeil : inclure les sessions qui chevauchent aujourd'hui
    // (ex: nuit commencée hier à 21h et terminée aujourd'hui à 6h)
    const filterTodaySleep = (items: any[]) =>
      items.filter((item) => {
        if (softDeletedIdsRef.current.has(item.id)) return false;
        const start = item.heureDebut
          ? toDate(item.heureDebut)
          : toDate(item.date);
        const end = item.heureFin ? toDate(item.heureFin) : new Date();
        // Inclure si le sommeil chevauche aujourd'hui
        return start < endOfToday && end >= startOfToday;
      });

    const todayTetees = filterToday(data.tetees);
    const todayBiberons = filterToday(data.biberons);
    const todaySolides = filterToday(data.solides);
    const todayPompages = filterToday(data.pompages);
    const todaySommeils = filterTodaySleep(data.sommeils);
    const todayMictions = filterToday(data.mictions);
    const todaySelles = filterToday(data.selles);
    const todayVitamines = filterToday(data.vitamines);
    const todayVaccins = filterToday(data.vaccins);

    // Repas - Seins (OLD: type="seins" ou pas de type, NEW: type="tetee")
    const seinsToday = todayTetees.filter(
      (t) => !t.type || t.type === "seins" || t.type === "tetee",
    );

    // Repas - Biberons
    const biberonsToday = todayBiberons;

    // Calculer les statistiques pour les repas seins
    const lastSeins =
      seinsToday.length > 0
        ? seinsToday.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer les statistiques pour les repas biberons
    const biberonsQuantity = biberonsToday.reduce(
      (sum, b) => sum + (b.quantite || 0),
      0,
    );
    const lastBiberons =
      biberonsToday.length > 0
        ? biberonsToday.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer les statistiques pour les solides
    const lastSolide =
      todaySolides.length > 0
        ? todaySolides.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer les statistiques totales pour tous les repas
    const allMeals = [...todayTetees, ...todayBiberons, ...todaySolides];
    const totalMealsQuantity = biberonsQuantity; // Seuls les biberons ont une quantité mesurable
    const confirmedMeals = excludeOptimistic(allMeals);
    const lastMealOverall =
      confirmedMeals.length > 0
        ? confirmedMeals.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer les statistiques pour les pompages
    const pompagesQuantity = todayPompages.reduce(
      (sum, p) => sum + ((p.quantiteDroite || 0) + (p.quantiteGauche || 0)),
      0,
    );
    const confirmedPompages = excludeOptimistic(todayPompages);
    const lastPompage =
      confirmedPompages.length > 0
        ? confirmedPompages.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer le sommeil total en ne comptant que la portion d'aujourd'hui
    const totalSleepMinutes = todaySommeils.reduce((sum, item) => {
      const start = item.heureDebut
        ? toDate(item.heureDebut)
        : toDate(item.date);
      const end = item.heureFin ? toDate(item.heureFin) : new Date();

      // Ne compter que la portion qui tombe aujourd'hui
      const effectiveStart = Math.max(start.getTime(), startOfToday.getTime());
      const effectiveEnd = Math.min(end.getTime(), endOfToday.getTime());
      // Sommeil en cours : minutes « à la pendule », comme le widget.
      const todayMinutes = item.heureFin
        ? Math.round((effectiveEnd - effectiveStart) / 60000)
        : clockMinutesBetween(effectiveStart, effectiveEnd);

      return sum + Math.max(0, todayMinutes);
    }, 0);
    // Même calcul sans les sommeils en cours (pour le widget, qui ajoute le
    // sommeil en cours lui-même : sinon il était compté deux fois).
    const finishedSleepMinutes = todaySommeils.reduce((sum, item) => {
      if (!item.heureFin) return sum;
      const start = (item.heureDebut ? toDate(item.heureDebut) : toDate(item.date)).getTime();
      const end = toDate(item.heureFin).getTime();
      const todayMinutes = Math.round(
        (Math.min(end, endOfToday.getTime()) - Math.max(start, startOfToday.getTime())) / 60000,
      );
      return sum + Math.max(0, todayMinutes);
    }, 0);

    const lastSommeil =
      todaySommeils.length > 0
        ? todaySommeils.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer les dernières activités (aujourd'hui)
    const confirmedMictions = excludeOptimistic(todayMictions);
    const lastMiction =
      confirmedMictions.length > 0
        ? confirmedMictions.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    const confirmedSelles = excludeOptimistic(todaySelles);
    const lastSelle =
      confirmedSelles.length > 0
        ? confirmedSelles.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Calculer le dernier événement absolu (tous jours confondus) pour alimentation et santé
    const allMealsAbsolute = excludeOptimistic([
      ...data.tetees,
      ...data.biberons,
      ...data.solides,
    ]);
    const lastMealAbsolute =
      allMealsAbsolute.length > 0
        ? allMealsAbsolute.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    const lastMictionAbsolute =
      excludeOptimistic(data.mictions).length > 0
        ? excludeOptimistic(data.mictions).reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    const lastSelleAbsolute =
      excludeOptimistic(data.selles).length > 0
        ? excludeOptimistic(data.selles).reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Pompages et vitamines : dernier événement tous jours confondus, pour les
    // rappels (après minuit, aucun événement du jour ≠ jamais fait).
    const lastOf = (items: any[]) =>
      items.length > 0
        ? items.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date) ? current : latest,
          )
        : null;
    const lastPompageAbsolute = lastOf(excludeOptimistic(data.pompages));
    const lastVitamineAbsolute = lastOf(excludeOptimistic(data.vitamines));

    const confirmedVitamines = excludeOptimistic(todayVitamines);
    const lastVitamine =
      confirmedVitamines.length > 0
        ? confirmedVitamines.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    const lastVaccin =
      todayVaccins.length > 0
        ? todayVaccins.reduce((latest, current) =>
            getDateTime(current.date) > getDateTime(latest.date)
              ? current
              : latest,
          )
        : null;

    // Helpers pour formater le temps
    const formatTime = (item: any) => {
      if (!item?.date) return undefined;
      const dateObj = toDate(item.date);
      return dateObj.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
      });
    };

    const getTimestamp = (item: any) => {
      if (!item?.date) return undefined;
      return toDate(item.date).getTime();
    };

    setTodayStats({
      meals: {
        total: {
          count: allMeals.length,
          quantity: totalMealsQuantity,
          lastTime: formatTime(lastMealOverall),
          lastTimestamp: getTimestamp(lastMealOverall),
        },
        seins: {
          count: seinsToday.length,
          lastTime: formatTime(lastSeins),
          lastTimestamp: getTimestamp(lastSeins),
        },
        biberons: {
          count: biberonsToday.length,
          quantity: biberonsQuantity,
          lastTime: formatTime(lastBiberons),
          lastTimestamp: getTimestamp(lastBiberons),
        },
        solides: {
          count: todaySolides.length,
          lastTime: formatTime(lastSolide),
          lastTimestamp: getTimestamp(lastSolide),
        },
        lastAbsoluteTimestamp: getTimestamp(lastMealAbsolute),
      },
      pompages: {
        count: todayPompages.length,
        quantity: pompagesQuantity,
        lastTime: formatTime(lastPompage),
        lastTimestamp: getTimestamp(lastPompage),
        lastAbsoluteTimestamp: getTimestamp(lastPompageAbsolute),
      },
      sommeil: {
        count: todaySommeils.length,
        totalMinutes: totalSleepMinutes,
        finishedMinutes: finishedSleepMinutes,
        lastTime: formatTime(lastSommeil),
        lastTimestamp: getTimestamp(lastSommeil),
      },
      mictions: {
        count: todayMictions.length,
        lastTime: formatTime(lastMiction),
        lastTimestamp: getTimestamp(lastMiction),
        lastAbsoluteTimestamp: getTimestamp(lastMictionAbsolute),
      },
      selles: {
        count: todaySelles.length,
        lastTime: formatTime(lastSelle),
        lastTimestamp: getTimestamp(lastSelle),
        lastAbsoluteTimestamp: getTimestamp(lastSelleAbsolute),
      },
      vitamines: {
        count: todayVitamines.length,
        lastTime: formatTime(lastVitamine),
        lastTimestamp: getTimestamp(lastVitamine),
        lastAbsoluteTimestamp: getTimestamp(lastVitamineAbsolute),
      },
      vaccins: {
        count: todayVaccins.length,
        lastTime: formatTime(lastVaccin),
        lastTimestamp: getTimestamp(lastVaccin),
      },
    });
    setStatsChildId(dataChildId);
  }, [data, softDeletedIds, dataChildId]);

  // ============================================
  // HELPERS - UI
  // ============================================

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 6) return "Bonne nuit";
    if (hour < 12) return "Bonjour";
    if (hour < 18) return "Bon après-midi";
    return "Bonsoir";
  };

  const showSleep = canManageContent || !!sommeilEnCours;
  const showPromenade = canManageContent || !!promenadeEnCours;
  const showMood = canManageContent;

  // ============================================
  // RENDER
  // ============================================

  // Loading state - skeleton shimmer (P1)
  if (!isDataLoaded) {
    return <HomeSkeleton colorScheme={colorScheme} />;
  }

  return (
    <View style={styles.screen} onTouchStart={cancelWidgetBack}>
      <ReminderWarningWatcher
        childId={activeChild?.id}
        remindersEnabled={remindersEnabled}
        thresholds={reminderThresholds}
        lastMictionTs={todayStats.mictions.lastTimestamp}
        lastSelleTs={todayStats.selles.lastTimestamp}
        mealsLastTs={
          todayStats.meals.total.lastTimestamp ??
          todayStats.meals.lastAbsoluteTimestamp
        }
        lastPompageTs={todayStats.pompages.lastTimestamp}
        showToast={showToast}
      />
      <ScrollView
        style={[styles.container, { backgroundColor: nc.background }]}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={cat.alimentation.primary}
          />
        }
      >
        {/* En-tête avec salutation */}
        <View style={styles.headerRow}>
          <View style={styles.header}>
            <Text
              style={[styles.greeting, { color: nc.textStrong }]}
              accessibilityRole="header"
            >
              {getGreeting()}
            </Text>
            <Text style={[styles.date, { color: nc.textLight }]}>
              {new Date().toLocaleDateString("fr-FR", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </Text>
          </View>
        </View>

        {/* Guide premier tracking (onboarding J0) */}
        {showFirstTrackGuide && (
          <FirstTrackGuide onDismiss={() => setShowFirstTrackGuide(false)} />
        )}

        {/* Tétée en cours (brouillon du chrono) : un appui la reprend */}
        {canManageContent && (
          <NursingInProgressBanner
            childId={activeChild?.id}
            onResume={handleResumeNursing}
            colorScheme={colorScheme}
          />
        )}

        {/* Résumé du jour */}
        <View style={styles.section}>
          <View>
            <Text
              style={[styles.sectionTitle, { color: nc.textStrong }]}
              accessibilityRole="header"
            >{`Résumé d'aujourd'hui`}</Text>
          </View>

          {/* Alimentation Group */}
          <StaggeredCard>
            <View style={styles.statsGroupContainer}>
              <StatsGroup
                title="Alimentation"
                icon="utensils"
                color={cat.alimentation.primary}
                backgroundColor={cat.alimentation.background}
                borderColor={cat.alimentation.border}
                summary={alimentationGroup.summary}
                lastActivity={alimentationGroup.lastTime}
                timeSinceTimestamp={alimentationGroup.timeSinceTimestamp}
                timeSinceLabel={alimentationGroup.timeSinceLabel}
                warnings={alimentationGroup.warnings}
                items={alimentationGroup.items}
                colorScheme={colorScheme}
              />
            </View>
          </StaggeredCard>

          {/* Santé Group (Couches + Vitamines + Vaccins) */}
          <StaggeredCard>
            <View style={styles.statsGroupContainer}>
              <StatsGroup
                title="Santé & Hygiène"
                icon="heart-pulse"
                color={cat.sante.primary}
                backgroundColor={cat.sante.background}
                borderColor={cat.sante.border}
                summary={santeGroup.summary}
                lastActivity={santeGroup.lastTime}
                timeSinceTimestamp={santeGroup.timeSinceTimestamp}
                timeSinceLabel={santeGroup.timeSinceLabel}
                warnings={santeGroup.warnings}
                items={santeGroup.items}
                colorScheme={colorScheme}
              />
            </View>
          </StaggeredCard>

          {/* Sommeil Section */}
          {showSleep && (
            <StaggeredCard>
              <View style={styles.statsGroupContainer}>
                <SleepWidget
                  isActive={!!sommeilEnCours}
                  isNap={sommeilEnCours?.isNap}
                  startTimestamp={sleepStartTs}
                  startTime={
                    sommeilEnCours?.heureDebut
                      ? formatTime(toDate(sommeilEnCours.heureDebut))
                      : undefined
                  }
                  onStartSleep={(isNap: boolean) =>
                    isNap
                      ? askLateNap(() => void handleStartSleep(true), () => void handleStartSleep(false))
                      : handleStartSleep(false)
                  }
                  onStopSleep={handleStopSleep}
                  onEditSleep={handleEditSleepInSheet}
                  showStopButton={canManageContent}
                  colorScheme={colorScheme}
                  sharedPulseAnim={sharedPulseAnim}
                />
              </View>
            </StaggeredCard>
          )}

          {/* Promenade Section */}
          {showPromenade && (
            <StaggeredCard>
              <View style={styles.statsGroupContainer}>
                <PromenadeWidget
                  isActive={!!promenadeEnCours}
                  startTimestamp={promenadeStartTs}
                  startTime={
                    promenadeEnCours?.heureDebut
                      ? formatTime(toDate(promenadeEnCours.heureDebut))
                      : undefined
                  }
                  onStart={() => handleStartPromenade()}
                  onStop={handleStopPromenade}
                  onEdit={handleEditPromenadeInSheet}
                  showStopButton={canManageContent}
                  colorScheme={colorScheme}
                  sharedPulseAnim={sharedPulseAnim}
                />
              </View>
            </StaggeredCard>
          )}

          {/* Humeur du jour */}
          {showMood && (
            <StaggeredCard>
              <View style={styles.statsGroupContainer}>
                <View
                  style={[
                    styles.moodCard, flatInDark(colorScheme),
                    {
                      backgroundColor: cat.moments.background,
                      borderColor: cat.moments.border,
                    },
                  ]}
                >
                  <Text style={[styles.moodLabel, { color: nc.textLight }]}>
                    Humeur du jour
                  </Text>
                  <View
                    style={styles.moodEmojisRow}
                    accessibilityRole="radiogroup"
                    accessibilityLabel="Humeur du jour"
                  >
                    {Object.entries(MOOD_EMOJIS).map(([key, emoji]) => {
                      const moodValue = Number(key) as 1 | 2 | 3 | 4 | 5;
                      const isSelected = todayMoodEvent?.humeur === moodValue;
                      return (
                        <Pressable
                          android_ripple={ripple}
                          key={key}
                          style={({ pressed }) => [
                            styles.moodEmojiButton,
                            { backgroundColor: nc.backgroundCard },
                            isSelected && [
                              styles.moodEmojiSelected,
                              {
                                backgroundColor: `${cat.moments.primary}20`,
                                borderColor: cat.moments.primary,
                              },
                            ],
                            pressedOpacity(pressed),
                          ]}
                          onPress={() => handleSetMood(moodValue)}
                          accessibilityRole="radio"
                          accessibilityLabel={MOOD_LABELS[moodValue]}
                          accessibilityState={{ checked: isSelected }}
                        >
                          <Text
                            style={styles.moodEmojiText}
                            maxFontSizeMultiplier={1.5}
                          >
                            {emoji}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            </StaggeredCard>
          )}
        </View>

        {/* Conseils : sous le résumé du jour (la question de 3 h du matin est
            « à quelle heure était le dernier repas ? »), masqués la nuit. Pas de
            squelette réservé : il disparaissait sans conseil et décalait l'écran. */}
        {isDataLoaded &&
          !isNightMode &&
          !smartContent.isLoading &&
          smartContent.availableTips.length > 0 && (
            <View style={{ paddingHorizontal: 20, marginBottom: 16 }}>
              <TipsCarousel
                tips={smartContent.availableTips}
                bookmarkedIds={smartContent.userContent.bookmarks}
                onRead={(tip) => {
                  openSheetRaw({
                    ownerId: activeChild?.id ?? "",
                    formType: "content" as const,
                    tipId: tip.id,
                  });
                }}
                onDismiss={smartContent.dismissTip}
                onBookmark={(tipId) => {
                  if (smartContent.userContent.bookmarks.includes(tipId)) {
                    smartContent.removeBookmark(tipId);
                  } else {
                    smartContent.bookmarkTip(tipId);
                  }
                }}
                colorScheme={colorScheme}
              />
            </View>
          )}

        {/* Calendrier des examens : de J-7 à la fin de la période (texte neutre) */}
        {isDataLoaded && activeChild?.id ? (
          <HomeExamCard
            childId={activeChild.id}
            birthDate={activeChild.birthDate}
            isParent={canManageKnown && canManageContent}
            colorScheme={colorScheme}
            remindersEnabled={examRemindersEnabled}
            quietHours={reminderPreferences.quietHours}
          />
        ) : null}

        {/* Smart Content: Insights + Correlations + Milestones */}
        {isDataLoaded && !smartContent.isLoading && (
          <HomeSmartContent
            smartContent={smartContent}
            dismissedInsightIds={dismissedInsightIds}
            hasAnyTodayData={hasAnyTodayData}
            activeChildBirthDate={activeChild?.birthDate}
            onOpenInsightTip={(tipId) =>
              openSheetRaw({
                ownerId: activeChild?.id ?? "",
                formType: "content" as const,
                tipId,
              })
            }
            onDismissInsight={handleDismissInsight}
            onShowMilestonesModal={() => setShowMilestonesModal(true)}
            colorScheme={colorScheme}
            StaggeredCard={StaggeredCard}
          />
        )}

        {/* Chronologie récente */}
        <StaggeredCard>
          <RecentEventsList
            events={recentEvents}
            loading={!isDataLoaded}
            showHint={showRecentHint && canManageContent}
            colorScheme={colorScheme}
            cutoffHours={RECENT_EVENTS_CUTOFF_HOURS}
            maxEvents={RECENT_EVENTS_MAX}
            onEventPress={stableOnEventPress}
            onEventDelete={stableOnEventDelete}
            onViewAllPress={handleViewAllPress}
            toDate={toDate}
            formatTime={formatTime}
            formatDuration={formatDuration}
            buildDetails={buildDetails}
            getDayLabel={getDayLabel}
          />
        </StaggeredCard>
      </ScrollView>
      {/* Célébration d'un jalon : une par jour et par enfant, jamais sur l'alerte fièvre ni une feuille */}
      <HomeMilestoneCelebration
        childId={activeChild?.id}
        childName={activeChild?.name}
        events={allEventsForInsights}
        weeklyLoaded={weeklyLoaded}
        blocked={showFirstTrackGuide || showMilestonesModal}
      />

      {/* Milestones Timeline Modal */}
      <Modal
        visible={showMilestonesModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowMilestonesModal(false)}
      >
        <View style={[styles.screen, { backgroundColor: nc.background }]}>
          <View style={styles.milestonesModalHeader}>
            <Text style={[styles.milestonesModalTitle, { color: nc.textStrong }]}>
              {"Jalons de développement"}
            </Text>
            <Pressable
              android_ripple={rippleBorderless}
              style={({ pressed }) => pressedOpacity(pressed, 0.2)}
              onPress={() => setShowMilestonesModal(false)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="Fermer"
            >
              <Ionicons name="close" size={24} color={nc.textStrong} />
            </Pressable>
          </View>
          <MilestoneTimeline
            milestones={smartContent.allMilestones}
            ageWeeks={activeChild?.birthDate ? getAgeInWeeks(activeChild.birthDate) : 0}
            milestoneStatuses={smartContent.userContent.milestoneStatuses ?? {}}
            onStatusChange={canManageContent ? smartContent.updateMilestoneStatus : undefined}
            colorScheme={colorScheme}
          />
        </View>
      </Modal>
    </View>
  );
}
