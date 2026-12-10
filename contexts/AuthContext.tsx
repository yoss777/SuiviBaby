// contexts/AuthContext.tsx
import { auth } from "@/config/firebase";
import { useModal } from "@/contexts/ModalContext";
import { cancelAllExamReminders } from "@/services/examReminderService";
import { setExamRemindersSetting } from "@/services/examReminderSettingStore";
import { clearNotificationTaps } from "@/services/notificationTapStore";
import { cancelAllReminders } from "@/services/localNotificationService";
import {
  registerPushToken,
  removePushTokens,
  resetPushSession,
  retryPendingPushUnregister,
  startTokenRevocationRetry,
  stopPushAfterSessionEnd,
} from "@/services/pushTokenService";
import { clearNowWidget, resumeWidgetWrites } from "@/services/widgetSync";
import { rotateWidgetLinkKey } from "@/services/widgetLinkKey";
import { onSignOut as onOfflineQueueSignOut, startAutoSync } from "@/services/offlineQueueService";
import { clearTodayEventsCache } from "@/services/todayEventsCache";
import { clearWeeklyEventsCache } from "@/services/weeklyEventsCache";
import { resetChildPermissionsStore } from "@/hooks/useChildPermissions";
import { signOutGoogle } from "@/services/socialAuthService";
import { cleanupStaleExports } from "@/services/tempShareService";
import { captureServiceError } from "@/utils/errorReporting";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  disableBiometric,
  purgeLegacyBiometricCredentials,
} from "@/services/biometricAuthService";
import { clearPreferencesCache, clearPermissionsCache } from "@/services/userPreferencesCache";
import {
  canUserAccessApp,
  createPatientUser,
  updateLastLogin,
} from "@/services/userService";
import type { User, UserType } from "@/types/user";
import Constants from "expo-constants";
import {
  User as FirebaseUser,
  signOut as firebaseSignOut,
  onAuthStateChanged,
} from "firebase/auth";
import { getUserDoc } from "@/services/userRepository";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
} from "react";
import { Platform } from "react-native";

interface AuthContextType {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  userName: string | null;
  email: string | null;
  userType: UserType | null;
  loading: boolean;
  status: "loading" | "ready" | "degraded";
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  firebaseUser: null,
  user: null,
  userName: null,
  email: null,
  userType: null,
  loading: true,
  status: "loading",
  signOut: async () => {},
  refreshUser: async () => {},
});

interface AuthState {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  userName: string | null;
  email: string | null;
  userType: UserType | null;
  loading: boolean;
  status: "loading" | "ready" | "degraded";
}

type AuthAction =
  | { type: "SET_FIREBASE_USER"; payload: FirebaseUser }
  | { type: "SET_USER_DATA"; payload: { firebaseUser: FirebaseUser; user: User } }
  | { type: "CLEAR_USER" }
  | { type: "SET_LOADING"; payload: boolean }
  | { type: "SET_DEGRADED"; payload: FirebaseUser | null };

const initialState: AuthState = {
  firebaseUser: null,
  user: null,
  userName: null,
  email: null,
  userType: null,
  loading: true,
  status: "loading",
};

function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case "SET_FIREBASE_USER": {
      // Token refresh re-fires onAuthStateChanged with the same uid.
      // Keep loading=false if we already have user data — flipping it back
      // to true causes downstream contexts (BabyContext) to clear and reload.
      const sameUid = state.firebaseUser?.uid === action.payload.uid;
      const alreadyReady = state.user != null && !state.loading;
      if (sameUid && alreadyReady) {
        return { ...state, firebaseUser: action.payload };
      }
      return {
        ...state,
        firebaseUser: action.payload,
        loading: true,
        status: "loading",
      };
    }
    case "SET_USER_DATA":
      return {
        ...state,
        firebaseUser: action.payload.firebaseUser,
        user: action.payload.user,
        userName: action.payload.user.userName || null,
        email: action.payload.user.email || null,
        userType: action.payload.user.userType,
        loading: false,
        status: "ready",
      };
    case "CLEAR_USER":
      return { ...initialState, loading: false, status: "ready" };
    case "SET_LOADING":
      return {
        ...state,
        loading: action.payload,
        status: action.payload ? "loading" : "ready",
      };
    case "SET_DEGRADED":
      return {
        ...state,
        firebaseUser: action.payload,
        loading: false,
        status: "degraded",
      };
    default:
      return state;
  }
}

const AUTH_LOADING_TIMEOUT_MS = 8000;

// Caches mémoire liés à la session : ne doivent pas survivre à la déconnexion
// (appareil partagé, changement de compte). Les écouteurs de permissions sont
// fermés et les consommateurs montés notifiés.
function clearSessionCaches() {
  // Widget d'écran d'accueil vidé EN PREMIER (avant tout appel réseau qui
  // pourrait échouer), écritures suspendues jusqu'à la prochaine connexion, et
  // clé des liens renouvelée. Aussi à la déconnexion forcée (session révoquée).
  clearNowWidget({ suspend: true });
  void rotateWidgetLinkKey();
  clearTodayEventsCache();
  clearWeeklyEventsCache();
  clearPreferencesCache();
  clearPermissionsCache();
  resetChildPermissionsStore();
}

export function AuthProvider({
  children: childrenProp,
}: {
  children: React.ReactNode;
}) {
  const [state, dispatch] = useReducer(authReducer, initialState);
  const isMountedRef = useRef(true);
  const stateRef = useRef(state);
  stateRef.current = state;
  const { showAlert: showAlertFromContext } = useModal();
  // Lu par ref : un changement du contexte modal ne doit pas recréer loadUserData
  // (donc ne pas réabonner l'écouteur d'auth).
  const showAlertRef = useRef(showAlertFromContext);
  showAlertRef.current = showAlertFromContext;
  const showAlert = useCallback<typeof showAlertFromContext>(
    (...args) => showAlertRef.current(...args),
    [],
  );

  // Fonction pour charger les données utilisateur
  const loadUserData = useCallback(
    async (fbUser: FirebaseUser) => {
      let hasTimedOut = false;
      const timeoutId = setTimeout(() => {
        if (!isMountedRef.current) return;
        hasTimedOut = true;
        dispatch({ type: "SET_DEGRADED", payload: fbUser });
      }, AUTH_LOADING_TIMEOUT_MS);

      try {
        const appType =
          process.env.EXPO_PUBLIC_APP_TYPE === "professional"
            ? "professional"
            : "patient";

        // Step 1: Fetch user doc (retry once after short delay for signup race condition)
        let userDoc = await getUserDoc(fbUser.uid);
        if (!isMountedRef.current) return;

        if (!userDoc.exists()) {
          // Doc may not exist yet if onAuthStateChanged fired before
          // login.tsx finished writing it — wait briefly and retry
          await new Promise((r) => setTimeout(r, 1500));
          if (!isMountedRef.current) return;
          userDoc = await getUserDoc(fbUser.uid);
          if (!isMountedRef.current) return;
        }

        let userData: User;

        if (!userDoc.exists()) {
          // Still no doc after retry — create it as fallback
          if (appType === "patient" && fbUser.email) {
            const fallbackName =
              fbUser.displayName || fbUser.email.split("@")[0];
            const createdUser = await createPatientUser(
              fbUser.uid,
              fbUser.email,
              fallbackName
            );
            if (!isMountedRef.current) return;

            dispatch({
              type: "SET_USER_DATA",
              payload: { firebaseUser: fbUser, user: createdUser },
            });
            return;
          }

          console.error("Utilisateur non trouvé dans Firestore");
          await firebaseSignOut(auth);
          return;
        }

        userData = {
          uid: fbUser.uid,
          ...userDoc.data(),
        } as User;

        // Step 2: Check access only after we know the doc exists
        const accessCheck = await canUserAccessApp(fbUser.uid, appType);
        if (!isMountedRef.current) return;

        if (!accessCheck.canAccess) {
          showAlert(
            "Accès non autorisé",
            accessCheck.reason ||
              "Vous ne pouvez pas accéder à cette application avec ce compte.",
            [
              {
                text: "OK",
                onPress: async () => {
                  await firebaseSignOut(auth);
                },
              },
            ],
          );

          dispatch({ type: "SET_LOADING", payload: false });
          return;
        }

        // Mettre à jour le dernier login (fire-and-forget, non bloquant)
        const appVersion = Constants.expoConfig?.version ?? "1.0.0";
        updateLastLogin(
          fbUser.uid,
          Platform.OS as "ios" | "android" | "web",
          appVersion,
        ).catch(console.error);

        // Enregistrer le push token pour les notifications (fire-and-forget)
        registerPushToken(fbUser.uid).catch(console.error);

        // Tout est OK, charger l'utilisateur (single dispatch au lieu de 5 setState)
        dispatch({
          type: "SET_USER_DATA",
          payload: { firebaseUser: fbUser, user: userData },
        });
      } catch (error) {
        if (!isMountedRef.current) return;
        if (hasTimedOut) {
          return;
        }
        console.error(
          "[AuthContext] loadUserData CATCH — error:",
          error,
        );
        // Échec de lecture (souvent : lancement à froid sans réseau). La session
        // Firebase reste valide : on garde l'utilisateur connecté en mode
        // dégradé (écran « Connexion indisponible » + Réessayer, nouvel essai
        // automatique au retour du réseau). Jamais de déconnexion ici : elle
        // vidait le widget et obligeait à se reconnecter (recette 1.0.22).
        dispatch({ type: "SET_DEGRADED", payload: fbUser });
      } finally {
        clearTimeout(timeoutId);
      }
    },
    [showAlert],
  );

  useEffect(() => {
    isMountedRef.current = true;

    // T6 — One-shot purge of pre-v2 biometric secrets (email + password
    // stored in plaintext). Fire-and-forget; idempotent after first run.
    purgeLegacyBiometricCredentials().catch(() => {});

    // Révocation d'un ancien jeton restée en attente : envoyée au retour du réseau (R22).
    const stopRevocationRetry = startTokenRevocationRetry();

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMountedRef.current) return;
      if (fbUser) {
        const isSameUser =
          stateRef.current.firebaseUser?.uid === fbUser.uid &&
          stateRef.current.user != null;
        dispatch({ type: "SET_FIREBASE_USER", payload: fbUser });
        // Connecté : le widget peut de nouveau être écrit.
        resumeWidgetWrites();
        if (!isSameUser) {
          await loadUserData(fbUser);
          startAutoSync();
        }
      } else {
        // Déconnexion forcée / compte supprimé : mêmes caches à purger que signOut.
        clearSessionCaches();
        // Plus aucun essai pour l'ancien compte (enfant du widget, jeton). Le
        // jeton ne peut plus être supprimé sans authentification : le serveur
        // le réattribue à la prochaine connexion sur ce téléphone.
        const previousUid = stateRef.current.firebaseUser?.uid ?? null;
        const wasSignedIn = previousUid != null;
        resetPushSession();
        // Fin de session (déconnexion, y compris forcée : compte supprimé,
        // session révoquée) : on rend le jeton invalide pour que l'ancien
        // compte ne reçoive plus rien ici ; une nouvelle connexion réinscrit
        // le téléphone. Lancement sans compte : on termine une désinscription
        // restée à faire (R9).
        (wasSignedIn ? stopPushAfterSessionEnd(previousUid) : retryPendingPushUnregister()).catch((error) =>
          captureServiceError(error, { service: "pushToken", operation: "sessionEndUnregister" }),
        );
        dispatch({ type: "CLEAR_USER" });
      }
    });

    return () => {
      isMountedRef.current = false;
      unsubscribe();
      stopRevocationRetry();
    };
  }, [loadUserData]);

  const signOut = useCallback(async () => {
    try {
      clearSessionCaches();
      await onOfflineQueueSignOut();
      // Toucher de notification en attente : jamais appliqué au compte suivant.
      clearNotificationTaps();
      // Réglage de l'ancien compte : relu pour le suivant avant toute planification.
      setExamRemindersSetting(null);
      // Rappels d'examen d'abord : ils ne dépendent pas des rappels de suivi.
      await cancelAllExamReminders().catch((e) =>
        captureServiceError(e, { service: "examReminders", operation: "cancelAllOnSignOut" }),
      );
      // Échec signalé sans interrompre la déconnexion (jetons, signOut).
      await cancelAllReminders().catch((e) =>
        captureServiceError(e, { service: "localReminders", operation: "cancelAllOnSignOut" }),
      );
      // Exports (health data) must not outlive the session on a shared device.
      // Best effort: cleanupStaleExports never throws, the catch is defensive.
      await cleanupStaleExports(0).catch(() => {});
      // Widget vidé et clé renouvelée au début, dans clearSessionCaches.
      // Supprimer les push tokens avant signOut (nécessite auth active)
      const uid = auth.currentUser?.uid;
      if (uid) await removePushTokens(uid).catch(() => {});
      // B3.S5 — purger le cache boot enfants pour empêcher qu'un futur
      // user sur le même device hérite des enfants cachés de celui-ci.
      // Clé dupliquée depuis BabyContext (`@suivibaby_boot_children:{uid}`)
      // pour éviter un cycle d'import BabyContext ↔ AuthContext.
      if (uid) {
        await AsyncStorage.removeItem(`@suivibaby_boot_children:${uid}`).catch(() => {});
      }
      await signOutGoogle().catch(() => {});
      // Nettoyer le verrou biométrique : il pointait vers cette session.
      // Sans cela, l'écran de login afficherait un bouton biométrique qui
      // déboucherait toujours sur "Session expirée".
      await disableBiometric().catch(() => {});
      await firebaseSignOut(auth);
      // B3.S3 — wipe défensif des clés AsyncStorage Firebase (refresh token,
      // user record). firebaseSignOut() est censé le faire, mais c'est async
      // et peut échouer silencieusement. On itère sur toutes les clés qui
      // commencent par "firebase:" pour ne dépendre d'aucune convention
      // interne du SDK (qui peut changer entre versions).
      try {
        const allKeys = await AsyncStorage.getAllKeys();
        const firebaseKeys = allKeys.filter((k) => k.startsWith("firebase:"));
        if (firebaseKeys.length > 0) {
          await AsyncStorage.multiRemove(firebaseKeys);
        }
      } catch (wipeErr) {
        // Best-effort : si le wipe échoue, on ne bloque pas le signOut.
        console.warn("AuthContext: Firebase AsyncStorage wipe failed", wipeErr);
      }
      if (isMountedRef.current) {
        dispatch({ type: "CLEAR_USER" });
      }
    } catch (error) {
      console.error("Erreur lors de la déconnexion:", error);
      // Toujours connecté (la déconnexion a échoué) : le widget reprend.
      if (auth.currentUser) resumeWidgetWrites();
      throw error;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (state.firebaseUser) {
      dispatch({ type: "SET_FIREBASE_USER", payload: state.firebaseUser });
      await loadUserData(state.firebaseUser);
    }
  }, [state.firebaseUser, loadUserData]);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser: state.firebaseUser,
        user: state.user,
        userName: state.userName,
        email: state.email,
        userType: state.userType,
        loading: state.loading,
        status: state.status,
        signOut,
        refreshUser,
      }}
    >
      {childrenProp}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
