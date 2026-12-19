// services/notificationTapStore.ts
//
// Toucher de notification en attente. Au lancement à froid, la navigation
// demandée par la notification serait écrasée par l'écran de démarrage (qui
// remplace la pile) et pourrait passer avant la biométrie ou le consentement.
// Le toucher est donc gardé ici, puis appliqué quand le démarrage est arrivé
// sur l'accueil (`markAppReady`). Une seule application par notification, même
// si l'écran racine est remonté.

export interface NotificationTap {
  key: string;
  childId?: string;
  route?: string;
  /** Mis par la file : sert à abandonner un enfant qui n'arrive jamais. */
  queuedAt?: number;
}

/** Enfant toujours inconnu après ce délai : on reste sur l'accueil. */
export const TAP_CHILD_WAIT_MS = 30_000;

let pending: NotificationTap | null = null;
let ready = false;
const appliedKeys = new Set<string>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((l) => l());

/** Nouveau toucher. Ignoré s'il a déjà été appliqué. */
export function queueNotificationTap(tap: NotificationTap): void {
  if (appliedKeys.has(tap.key)) return;
  pending = { ...tap, queuedAt: tap.queuedAt ?? Date.now() };
  notify();
}

/**
 * Toucher en attente si l'app est prête, sans le retirer : il ne l'est qu'à
 * `completeNotificationTap`, une fois l'enfant trouvé (ou abandonné). Sinon,
 * un enfant pas encore chargé faisait perdre la notification.
 */
export function peekNotificationTap(): NotificationTap | null {
  return ready ? pending : null;
}

/** Toucher traité (appliqué ou abandonné) : retiré, et jamais rejoué. */
export function completeNotificationTap(key: string): void {
  appliedKeys.add(key);
  if (pending?.key === key) pending = null;
}

/** Ancienne API : prend et termine d'un coup (sans attente de l'enfant). */
export function takeNotificationTap(): NotificationTap | null {
  const tap = peekNotificationTap();
  if (tap) completeNotificationTap(tap.key);
  return tap;
}

/** Démarrage terminé sur l'accueil : un toucher en attente peut s'appliquer. */
export function markAppReady(): void {
  ready = true;
  notify();
}

/** Démarrage relancé (retour à /boot) : plus rien ne s'applique avant la fin. */
export function markAppNotReady(): void {
  ready = false;
}

/** Déconnexion : un toucher de l'ancien compte ne doit jamais s'appliquer après. */
export function clearNotificationTaps(): void {
  pending = null;
  ready = false;
}

export function subscribeNotificationTaps(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Réservé aux tests. */
export function __resetNotificationTapsForTests(): void {
  pending = null;
  ready = false;
  appliedKeys.clear();
  listeners.clear();
}
