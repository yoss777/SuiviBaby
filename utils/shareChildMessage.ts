// Message du partage du suivi d'un enfant (code d'accès pour un proche).
// Le lien du site, qui mène aux fiches App Store et Google Play, n'est ajouté
// qu'avec SHARE_INCLUDE_APP_LINK (fiches publiques) : un proche invité doit
// pouvoir installer l'app depuis le message. Jamais de code de parrainage ici
// (partage du suivi et parrainage restent séparés, décision du 20/12).
import { APP_NAME, SHARE_APP_URL, SHARE_INCLUDE_APP_LINK } from "@/constants/app";

export function buildShareChildMessage(
  childName: string,
  shareCode: string,
  includeAppLink: boolean = SHARE_INCLUDE_APP_LINK,
): string {
  const body = `Voici le code pour accéder au suivi de ${childName} : ${shareCode}\n\nUtilise ce code dans l'app ${APP_NAME} pour suivre notre enfant en tant que proche. Le code est valide pendant 7 jours.`;
  return includeAppLink ? `${body}\n\nPas encore l'app ? Télécharge-la ici : ${SHARE_APP_URL}` : body;
}
