// utils/chronoWindow.ts
//
// Fenêtre de lecture du journal. Élargir la fenêtre (14 -> 30 jours) ne relit
// plus les 14 jours déjà chargés : un second écouteur ne couvre que la
// tranche plus ancienne (jours 15 à 30). S7.7.

/** Début (minuit local) d'une fenêtre de `days` jours, aujourd'hui compris. */
export function windowStart(days: number, from: Date = new Date()): Date {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() - (days - 1));
  return d;
}

/**
 * Tranche plus ancienne à charger quand la fenêtre passe de `liveDays` (déjà
 * écoutée) à `maxDays`. `null` si rien à ajouter. `jusqu` est 1 ms avant le
 * début de la fenêtre déjà écoutée : les deux plages ne se chevauchent pas.
 */
export function olderSliceBounds(
  liveDays: number,
  maxDays: number,
  from: Date = new Date(),
): { depuis: Date; jusqu: Date } | null {
  if (maxDays <= liveDays) return null;
  const depuis = windowStart(maxDays, from);
  const jusqu = new Date(windowStart(liveDays, from).getTime() - 1);
  return { depuis, jusqu };
}

/**
 * Jonction des deux tranches (récente + ancienne), dédoublonnée par id. Les
 * deux écouteurs ne se mettent pas à jour en même temps : un événement dont
 * la date passe d'une tranche à l'autre peut apparaître brièvement dans les
 * deux. La version récente l'emporte.
 */
export function combineSlices<T extends { id?: string }>(
  recent: readonly T[],
  older: readonly T[],
): T[] {
  if (older.length === 0) return [...recent];
  const seen = new Set<string>();
  for (const e of recent) if (e.id) seen.add(e.id);
  const out = [...recent];
  for (const e of older) {
    if (e.id && seen.has(e.id)) continue;
    out.push(e);
  }
  return out;
}

/**
 * Répartit une lecture serveur ponctuelle (toute la fenêtre) entre la tranche
 * récente (à partir de `liveStart`) et la tranche ancienne. Les événements
 * sans date valide restent dans la tranche récente.
 */
export function splitSlices<T>(
  events: readonly T[],
  liveStart: Date,
  getTime: (e: T) => number,
): { recent: T[]; older: T[] } {
  const start = liveStart.getTime();
  const recent: T[] = [];
  const older: T[] = [];
  for (const e of events) {
    const t = getTime(e);
    if (Number.isFinite(t) && t < start) older.push(e);
    else recent.push(e);
  }
  return { recent, older };
}
