// services/notificationPermissionStore.ts
//
// Autorisation des notifications, commune à toute l'app (revue du 08/12, P1 25).
// Quand elle passe de refusée à accordée (carte d'accueil, réglages de l'app,
// inscription au push, ou réglages du système puis retour dans l'app), les
// rappels déjà calculés sans elle doivent être replanifiés tout de suite, pas au
// lancement suivant. Le compteur augmente à chaque passage à « accordée » ; les
// hooks qui planifient le lisent comme dépendance.
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";
import { useSyncExternalStore } from "react";

let lastGranted: boolean | null = null;
let version = 0;
const listeners = new Set<() => void>();
let appStateSub: { remove: () => void } | null = null;

/**
 * À appeler avec chaque statut lu (avant et après une demande). Passage de
 * « refusée » (déjà vue) à « accordée » : compteur incrémenté. Le premier
 * statut lu n'incrémente pas (la passe de lancement le lit elle-même).
 */
export function reportNotificationPermission(status: string): void {
  const granted = status === "granted";
  const changedToGranted = granted && lastGranted === false;
  lastGranted = granted;
  if (changedToGranted) {
    version += 1;
    listeners.forEach((l) => l());
  }
}

/** Relit le statut (retour au premier plan après les réglages du système). */
export async function refreshNotificationPermission(): Promise<void> {
  if (Platform.OS === "web") return;
  const { status } = await Notifications.getPermissionsAsync();
  reportNotificationPermission(status);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!appStateSub) {
    void refreshNotificationPermission().catch(() => {});
    appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshNotificationPermission().catch(() => {});
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && appStateSub) {
      appStateSub.remove();
      appStateSub = null;
    }
  };
}

const getVersion = () => version;

/** Compteur des passages à « accordée » depuis le lancement. */
export function useNotificationPermissionVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, getVersion);
}

/** Réinitialise l'état du module. Pour les tests. */
export function resetNotificationPermissionForTests(): void {
  lastGranted = null;
  version = 0;
  listeners.clear();
  appStateSub?.remove();
  appStateSub = null;
}
