import { parseEmailActionUrl } from "@/utils/passwordResetLink";
import { applyEmailVerificationLink } from "@/utils/emailVerification";
import * as Sentry from "@sentry/react-native";
import { getNeutralColors } from "@/constants/dashboardColors";
import { Colors } from "@/constants/theme";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider } from "@/contexts/AuthContext";
import { BabyProvider, useBaby } from "@/contexts/BabyContext";
import { captureServiceError } from "@/utils/errorReporting";
import {
  completeNotificationTap,
  peekNotificationTap,
  queueNotificationTap,
  subscribeNotificationTaps,
  TAP_CHILD_WAIT_MS,
} from "@/services/notificationTapStore";
import { ModalHost, ModalProvider, showAppAlert } from "@/contexts/ModalContext";
import { MomentsNotificationProvider } from "@/contexts/MomentsNotificationContext";
import { ThemeProvider as AppThemeProvider } from "@/contexts/ThemeContext";
import { PremiumProvider } from "@/contexts/PremiumContext";
import { SheetProvider } from "@/contexts/SheetContext";
import { SuccessAnimationProvider } from "@/contexts/SuccessAnimationContext";
import { ToastProvider, useToast } from "@/contexts/ToastContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { composeProviders } from "@/utils/composeProviders";
import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from "expo-router/react-navigation";
import { Stack, useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { type ReactNode, useEffect, useRef } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PortalProvider } from "@gorhom/portal";
import { GlobalSheetManager } from "@/components/ui/GlobalSheetManager";
import { InvitationListener } from "@/components/ui/InvitationListener";
import { WidgetOrphanGuard } from "@/components/widget/WidgetOrphanGuard";
import { AppUpdateManager } from "@/components/ui/AppUpdateManager";

import { setupNotificationHandler } from "@/services/localNotificationService";
import { cleanupStaleExports } from "@/services/tempShareService";
import { setOnQueueFailure, startAutoSync } from "@/services/offlineQueueService";
import { retryFailedOptimistic } from "@/services/eventsService";
import { registerLiveNursingSync } from "@/services/liveNursingService";
// iPhone : tâche d'arrière-plan du widget, déclarée au démarrage (y compris
// quand iOS réveille l'app pour une notification silencieuse).
import "@/services/widgetPushIos";
import { setOnFailure as setOptimisticOnFailure } from "@/services/optimisticEventsStore";
import { auth, ensureFirebaseAppCheck } from "@/config/firebase";
import { applyActionCode } from "firebase/auth";
import { getSentryEnvironment } from "@/config/firebaseEnv";
import {
  filterBreadcrumb,
  filterEvent,
  filterTransaction,
  isTransientNetworkNoise,
} from "@/utils/sentryFilters";

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN || "",
  enabled: !__DEV__,
  // Never send health data, e-mails, names or transcripts (audit A6):
  // console breadcrumbs dropped, HTTP bodies removed, sensitive keys scrubbed.
  sendDefaultPii: false,
  beforeBreadcrumb: (breadcrumb) => filterBreadcrumb(breadcrumb),
  beforeSend: (event) => (isTransientNetworkNoise(event) ? null : filterEvent(event)),
  beforeSendTransaction: (event) => filterTransaction(event),
  // production / staging selon APP_ENV du build (config/firebaseEnv.ts).
  environment: getSentryEnvironment(__DEV__),
  // Performance monitoring
  tracesSampleRate: 0.2,
  enableAutoSessionTracking: true,
  sessionTrackingIntervalMillis: 30_000,
  // Breadcrumbs pour contexte des erreurs
  enableAutoPerformanceTracing: true,
  attachStacktrace: true,
  // Release / dist: set by the native SDK from the bundle id, version and
  // build number — the names the source maps upload uses.
  enableCaptureFailedRequests: true,
});

// Configurer le handler de notifications locales (rappels)
setupNotificationHandler();

// Initialiser App Check avant tout appel Functions, y compris ceux de la file.
void ensureFirebaseAppCheck();

// Démarrer la synchronisation automatique de la queue offline
startAutoSync();

// Purge les anciens fichiers d'export (données de santé) restés dans le cache.
void cleanupStaleExports();

export const unstable_settings = {
  anchor: "(drawer)",
};

// Wrapper pour GestureHandlerRootView (nécessite style prop)
// Tétée en cours partagée par le foyer (document Firestore children/{id}/live/nursing).
registerLiveNursingSync();

function GestureWrapper({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {children}
    </GestureHandlerRootView>
  );
}

/**
 * Provider stack — ordre important (premier = outermost).
 * Dépendances :
 *   Auth dépend de Modal
 *   Theme dépend de Auth
 *   Baby dépend de Auth
 *   MomentsNotification dépend de Auth + Baby
 *   Migration dépend de Auth + Modal
 */
// Fenêtres affichées par <ModalHost /> dans RootLayout, sous le thème de l'app
// (le provider reste au-dessus : l'authentification en a besoin).
const ModalProviderThemedHost = ({ children }: { children: React.ReactNode }) => (
  <ModalProvider renderHost={false}>{children}</ModalProvider>
);

const AppProviders = composeProviders([
  ErrorBoundary,
  GestureWrapper,
  SafeAreaProvider,
  PortalProvider,
  ToastProvider,
  ModalProviderThemedHost,
  AuthProvider,
  AppThemeProvider,
  PremiumProvider,
  BabyProvider,
  MomentsNotificationProvider,
  SheetProvider,
  SuccessAnimationProvider,
]);

function RootLayout() {
  return (
    <AppProviders>
      <OptimisticFailureToastBridge />
      <AppNavigation />
      <GlobalSheetManager />
      <InvitationListener />
      <WidgetOrphanGuard />
      <AppUpdateManager />
      <ModalHost />
    </AppProviders>
  );
}

export default Sentry.wrap(RootLayout);

function OptimisticFailureToastBridge() {
  const { showToast, showActionToast } = useToast();

  useEffect(() => {
    // Échec d'une saisie : on dit laquelle, et on propose « Réessayer » avec
    // les données conservées (sauf si un nouvel envoi ne peut pas réussir).
    setOptimisticOnFailure((message, failure) => {
      if (failure?.retryable) {
        showActionToast(message, "Réessayer", () => retryFailedOptimistic(failure), 8000);
      } else {
        showToast(message, 5000);
      }
    });
    // Saisies hors ligne abandonnées par la file : message, détail dans la bannière.
    setOnQueueFailure(({ message }) => showToast(message, 6000));
    return () => {
      setOptimisticOnFailure(null);
      setOnQueueFailure(null);
    };
  }, [showToast, showActionToast]);

  return null;
}

function AppNavigation() {
  const colorScheme = useColorScheme() ?? "light";
  const router = useRouter();

  // Enfants connus (refs : l'écouteur n'est pas réabonné à chaque mise à jour).
  const { children: babyChildren, activeChild, setActiveChild } = useBaby();
  const babyRef = useRef({ babyChildren, activeChild, setActiveChild });
  useEffect(() => {
    babyRef.current = { babyChildren, activeChild, setActiveChild };
  }, [babyChildren, activeChild, setActiveChild]);

  // Nouvelle tentative quand la liste des enfants change (enfant arrivé après le toucher).
  const applyTapRef = useRef<() => void>(() => {});
  useEffect(() => {
    applyTapRef.current();
  }, [babyChildren]);

  // Toucher de notification : mis en attente, puis appliqué quand le démarrage
  // est arrivé sur l'accueil (après biométrie et consentement, sans être écrasé).
  useEffect(() => {
    const apply = () => {
      const tap = peekNotificationTap();
      if (!tap) return;
      // Les rappels n'affichent plus le prénom (E6) : le toucher ouvre
      // l'enfant concerné, pas l'enfant actif du moment.
      const { babyChildren: list, activeChild: current, setActiveChild: select } = babyRef.current;
      if (tap.childId && tap.childId !== current?.id) {
        const target = list.find((c) => c.id === tap.childId);
        if (!target) {
          // Enfant pas encore chargé : on attend la prochaine mise à jour de la
          // liste. Toujours inconnu après le délai (supprimé, autre compte) : on
          // reste sur l'accueil plutôt que d'ouvrir l'écran d'un autre enfant.
          if (Date.now() - (tap.queuedAt ?? 0) > TAP_CHILD_WAIT_MS) completeNotificationTap(tap.key);
          return;
        }
        select(target);
      }
      completeNotificationTap(tap.key);
      if (tap.route) router.push(tap.route as any);
    };
    applyTapRef.current = apply;
    const handle = (response: Notifications.NotificationResponse) => {
      const data = (response.notification.request.content.data ?? {}) as { route?: string; childId?: string };
      if (!data.route && !data.childId) return;
      queueNotificationTap({
        key: `${response.notification.request.identifier}:${response.notification.date}`,
        childId: data.childId,
        route: data.route,
      });
    };
    const unsubscribeStore = subscribeNotificationTaps(apply);
    // App lancée par le toucher : la réponse est arrivée avant l'écouteur.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) handle(response);
      })
      .catch((e) => captureServiceError(e, { service: "notifications", operation: "lastResponse" }));
    const subscription = Notifications.addNotificationResponseReceivedListener(handle);
    return () => {
      subscription.remove();
      unsubscribeStore();
    };
  }, [router]);

  // Intercepter les deep links Firebase (reset password)
  useEffect(() => {
    const handleUrl = (event: { url: string }) => {
      const url = event.url;
      // Liens d'action Firebase (mode=resetPassword ou verifyEmail, même page)
      // et deep links suivibaby://reset-password?oobCode=xxx
      // Le code est validé (forme et mode) avant d'atteindre le routeur.
      const action = parseEmailActionUrl(url);
      if (action?.mode === "resetPassword") {
        router.replace({
          pathname: "/(auth)/reset-password",
          params: { oobCode: action.oobCode },
        });
      } else if (action?.mode === "verifyEmail") {
        // Lien de vérification : même page d'action que la réinitialisation
        // (réglage Firebase) ; il ne doit jamais ouvrir l'écran du mot de passe.
        void applyEmailVerificationLink(action.oobCode, {
          applyCode: (code) => applyActionCode(auth, code),
          currentUser: () => auth.currentUser,
        }).then((result) => {
          if (result === "verified") {
            showAppAlert("Adresse e-mail vérifiée", "Merci, votre adresse est confirmée.");
            if (auth.currentUser) router.replace("/boot");
          } else {
            showAppAlert(
              "Lien expiré",
              "Ce lien de vérification n'est plus valide. Demandez un nouvel e-mail depuis l'application.",
            );
          }
        });
      }
    };

    // Gérer l'URL initiale (app ouverte via deep link)
    Linking.getInitialURL().then((url) => {
      if (url) handleUrl({ url });
    });

    // Gérer les URLs reçues pendant que l'app est ouverte
    const subscription = Linking.addEventListener("url", handleUrl);
    return () => subscription.remove();
  }, [router]);

  const baseTheme = colorScheme === "dark" ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      // Une seule couleur de fond pour l'en-tête et l'écran (nc.background) :
      // plus de ligne de couture #fff / #f9fafb en clair.
      background: getNeutralColors(colorScheme).background,
      card: getNeutralColors(colorScheme).background,
      text: Colors[colorScheme].text,
      primary: Colors[colorScheme].tint,
      border: Colors[colorScheme].tabIconDefault + "30",
    },
  };

  return (
    <NavigationThemeProvider value={navigationTheme}>
      {/* En-tête commun des écrans de la pile racine (paramètres, partage…) :
          bouton retour et titre dans la couleur du texte, comme les écrans du
          menu, au lieu de la couleur primaire du thème (bleu/sarcelle). */}
      <Stack
        screenOptions={{
          headerTintColor: Colors[colorScheme].text,
          headerTitleStyle: { color: Colors[colorScheme].text },
          headerStyle: { backgroundColor: Colors[colorScheme].background },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: Colors[colorScheme].background },
        }}
      >
        <Stack.Screen
          name="(auth)"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="(drawer)"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="boot"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="child-picker"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="index"
          options={{ headerShown: false }}
        />
      </Stack>
      <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
    </NavigationThemeProvider>
  );
}
