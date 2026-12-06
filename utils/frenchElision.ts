// utils/frenchElision.ts
// « de » devant un prénom : « de Léo », mais « d’Abebech », « d’Hugo ».
// Le h est traité comme muet (cas le plus courant pour les prénoms).

const ELIDES = /^[aeiouyhàâäéèêëîïôöùûüÿæœ]/i;

/** « de Léo » / « d’Abebech ». */
export function deName(name: string): string {
  const trimmed = name.trim();
  return ELIDES.test(trimmed) ? `d’${trimmed}` : `de ${trimmed}`;
}
