// services/examReminderSettingStore.ts
//
// Réglage « Rappel des examens » partagé entre l'écran des notifications et
// l'accueil. Sans lui, réactiver le réglage ne replanifiait rien tant que
// l'accueil n'avait pas vu la valeur changer (relance de l'app nécessaire).
// null : pas encore lu (rien n'est planifié avant).
import { useSyncExternalStore } from "react";

let value: boolean | null = null;
const listeners = new Set<() => void>();

export function setExamRemindersSetting(next: boolean | null): void {
  if (value === next) return;
  value = next;
  listeners.forEach((l) => l());
}

export function getExamRemindersSetting(): boolean | null {
  return value;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Valeur courante du réglage, mise à jour partout dès qu'elle change. */
export function useExamRemindersSetting(): boolean | null {
  return useSyncExternalStore(subscribe, getExamRemindersSetting, getExamRemindersSetting);
}

// Autorisation des notifications accordée depuis la carte d'accueil : les
// rappels des AUTRES enfants doivent être planifiés tout de suite (revue du
// 08/12, P1 25), pas au lancement suivant. Compteur incrémenté à chaque
// changement, lu par useExamRemindersAllChildren.
let permissionVersion = 0;
const permissionListeners = new Set<() => void>();

export function notifyExamPermissionChanged(): void {
  permissionVersion += 1;
  permissionListeners.forEach((l) => l());
}

export function useExamPermissionVersion(): number {
  return useSyncExternalStore(
    (l) => {
      permissionListeners.add(l);
      return () => permissionListeners.delete(l);
    },
    () => permissionVersion,
    () => permissionVersion,
  );
}
