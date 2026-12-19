// utils/frenchElision.ts
// « de » devant un prénom : « de Léo », mais « d’Abebech », « d’Hugo ».
// Le h est traité comme muet (cas le plus courant pour les prénoms).
// Y : « d’Yves », « d’Yvonne » (Y suivi d'une consonne), mais « de Yasmine »,
// « de Yanis » (Y suivi d'une voyelle, prononcé comme une consonne).

const VOWEL_OR_H = /^[aeiouhàâäéèêëîïôöùûüÿæœ]/i;
const Y_THEN_CONSONANT = /^y[^aeiouyàâäéèêëîïôöùûüÿæœ]/i;

/** « de Léo » / « d’Abebech ». Prénom vide : chaîne vide. */
export function deName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "";
  return VOWEL_OR_H.test(trimmed) || Y_THEN_CONSONANT.test(trimmed) ? `d’${trimmed}` : `de ${trimmed}`;
}
