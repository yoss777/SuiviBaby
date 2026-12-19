# Rapport pour le pédiatre — cadrage v2 (R5)

> v1 du 2026-12-02, critiquée par 6 relectures ECC le 2026-12-03 (moyenne 10,8/20, voir
> `RAPPORT_PEDIATRE_CRITIQUE_ECC.md`). v2 du 2026-12-03 : décisions de Yoss (« ok pour les
> recommandations ») et corrections de la critique. Décision A du 11/11 (plan stratégique §5.1).

## 1. Ce qui existe (vérifié dans le code)

- PDF partiel dans Stats (`app/(drawer)/baby/(tabs)/stats.tsx`, `exportReport`) : 12 semaines
  de tétées, pompages, sommeil, allergies. Prénom inséré sans échappement.
- Quota gratuit : 1 export par compte, à vie (`functions/src/billing/quotas.js`,
  `usage_limits/{uid}.pdfExportCount`), consommé **après** le partage, erreur ignorée : hors
  connexion, l'essai est illimité. `consumeUsageQuota` accepte aussi les Proches (`contributor`).
- `Sharing.shareAsync` ne dit pas si le parent a envoyé ou fermé la feuille.
- Croissance : événements `croissance` (`poidsKg`, `tailleCm`, `teteCm`). Courbes OMS 0–24 mois
  avec 5 percentiles seulement (P3, P15, P50, P85, P97, `constants/omsPercentiles.ts`), sans
  tables LMS.
- Vaccins et vitamines : événements `vaccin` / `vitamine` ordinaires. Températures : champ
  `modePrise`. Pas de suppression logique des événements.
- Lecture serveur, rôle relu et refus hors connexion : `services/exportCollector.ts`.
- Règles `events` : lecture par toute personne ayant accès à l'enfant.

## 2. Décisions (Yoss, 2026-12-03)

| # | Décision |
|---|---|
| D1 | Un seul PDF : le rapport remplace l'export PDF de Stats (supprimé dans la même PR) |
| D2 | Génération par les Parents seulement (choix produit, pas une protection : les règles laissent lire les Proches). Un Proche voit « Demander au parent » |
| D3 | Gratuit : **1 rapport par enfant, 2 au plus par compte**, décompté à la génération du PDF, après un aperçu gratuit. L'essai est rendu aux testeurs qui l'ont consommé sur l'ancien PDF |
| D4 | Période par défaut : depuis la dernière mesure de croissance, **30 jours au minimum** ; « 30 jours » et « personnalisée » ; depuis le dernier examen quand le calendrier existe |
| D5 | Âge corrigé : champ facultatif « terme en semaines d'aménorrhée » ; sans règle validée par un pédiatre, mention « prématuré » et pas de correction |
| D6 | Relecture par un professionnel de santé avant la sortie publique, sur un rapport anonymisé ; avis réglementaire écrit (dispositif médical) avant le 02/02 |
| D7 | Courbes OMS en V1, avec « Courbes OMS, différentes des courbes du carnet de santé (2018) » sur chaque courbe ; courbes françaises après vérification de la licence |
| D8 | Percentile affiché en **plage** (« entre P15 et P85 »), jamais commenté |
| D9 | Couleur des selles, réactions aux aliments, cododo : repris tels que saisis, sans commentaire |
| D10 | Planning corrigé (§7), calendrier des examens livré pour le lancement en douceur du 07/01 ; prédictions en variable d'ajustement |

## 3. Contenu (un enfant, une période, A4)

1. **En-tête** : prénom, date de naissance, âge (et mention « prématuré, terme X SA » si
   renseigné), sexe, période, rôles des personnes qui ont saisi (« parent », « nounou »), jamais
   leurs noms.
2. **Synthèse chiffrée** (5 lignes, sans commentaire) et **qualité des données** : jours couverts,
   jours sans saisie (« non saisi », jamais « 0 »), saisies en attente non incluses, génération
   (date, heure, fuseau).
3. **Croissance** : tableau (valeur, date, âge, plage de percentiles OMS), 3 courbes depuis la
   naissance (poids, taille, périmètre crânien), mention OMS/carnet, rien au-delà de 24 mois.
4. **Allergies** signalées par le parent.
5. **Températures** : **toutes** celles de la période, date, heure, valeur, voie de mesure, sans seuil.
6. **Symptômes** « notés par le parent ».
7. **Médicaments** : nom, dose recopiée telle quelle, date et heure de chaque prise, aucun calcul.
8. **Vaccins et vitamines** : liste datée, sans comparaison au calendrier.
9. **Alimentation** : allaitement (tétées par jour), lait infantile (ml par jour), mixte ; moyennes
   par jour et par semaine, détail des 7 derniers jours ; nouveaux aliments avec la réaction notée.
10. **Couches** : mouillées et selles par jour ; couleurs des selles telles que saisies.
11. **Sommeil** : total par 24 h, nuit et siestes ; cododo tel que saisi.
12. **Notes du parent pour le médecin** (2 000 caractères au plus).
13. **Pied de page** : « Document établi à partir de données saisies par les parents ou leurs proches, non vérifiées.
    Il ne constitue ni un diagnostic ni un avis médical et ne remplace pas le carnet de santé. »
    Légende des abréviations (SA, P, ml).
14. **Marque** (08/12, PR #162, choix de Yoss) : SuiviBaby est l'émetteur du document. Logo et nom en
    tête, à droite du titre. Sous le titre : « Données saisies par les parents ou leurs proches dans
    l'application SuiviBaby, non vérifiées (voir l'avertissement en fin de document). » Dernière ligne :
    « Rapport créé avec l'application SuiviBaby, pour le suivi de bébé (suivibaby.com). » Pas de lien,
    pas de suivi. Revue ECC : le logo (croix, tracé) peut évoquer un dispositif médical et sort gris à la
    photocopie ; à montrer à la relecture soignant et à l'avis réglementaire (D6).

## 4. Lignes rouges

- **Aucune interprétation** : pas de rouge ou vert, pas de « anormal », « alerte », « à
  surveiller », « en retard », pas de score, pas de texte généré par IA, pas de libellé de
  `temperatureAlert`. Le statut de dispositif médical reste à confirmer par l'avis écrit (D6).
- **Données de santé** : génération sur le téléphone ; nom de fichier, titre et métadonnées du PDF
  sans prénom ; échappement HTML de toute saisie libre et CSP (`default-src 'none'`,
  `style-src 'unsafe-inline'`, `img-src data:`), aucune ressource distante ; purge du fichier après
  le partage et au passage en arrière-plan ; avertissement avant le partage ; liste fermée des
  données envoyées à Sentry (identifiants, compteurs).
- **Information** : politique de confidentialité (site et app), registre des traitements et AIPD
  mis à jour avant la sortie publique (finalité « rapport pour le professionnel de santé »).

## 5. Forme et accessibilité

- Polices système, corps ≥ 11 pt, tableaux ≥ 10 pt, rien sous 9 pt ; contraste ≥ 7:1 ; lisible
  imprimé en noir et blanc et photocopié.
- Courbes : étiquettes directes (P3 à P97), P50 en trait plein épais, autres en pointillés,
  marqueurs distincts ; `<title>` et `<desc>` dans le SVG ; tableau chiffré sous chaque courbe.
- `<html lang="fr">`, titres et tableaux sémantiques (`thead`, `scope`, `caption`) ; unités dans les
  en-têtes ; typographie française (virgule décimale, espaces insécables, `38,5 °C`, `120 ml`) ;
  dates en lettres dans l'en-tête. Limite connue : le PDF d'expo-print n'est pas balisé.
- Écran « Préparer la visite » : sélecteur de période accessible (radio, date complète lue),
  cibles ≥ 44 pt, grande police sans troncature, aperçu, annonce « rapport prêt », avertissement
  en langage clair (« Envoyer ce rapport ? », « Envoyer quand même » / « Annuler »).

## 6. Architecture

- **Collecte** : filtre de date ajouté à la lecture de l'export (`exportCollector.ts`), qui relit
  le rôle et refuse hors connexion (pas de rapport partiel) ; mesures de croissance lues depuis la
  naissance. 18 types, index `childId + type + date` existant.
- **Agrégation pure** `utils/pediatricReportAggregate.ts` : jours locaux (jamais des tranches de
  24 h), tests au passage à l'heure d'été et d'hiver.
- **Courbes** `utils/pediatricReportGrowthSvg.ts` : SVG généré sur l'appareil, tailles en mm,
  `viewBox`, `break-inside: avoid`.
- **Gabarit** `utils/pediatricReportHtml.ts` ; **orchestration** `hooks/usePediatricReportExport.ts`.
- **Quota** : un appel serveur `startPediatricReport({ childId, requestId })` qui vérifie le rôle
  (owner, admin), l'abonnement et le quota (1 par enfant, 2 par compte) et le consomme dans une
  transaction **avant** l'impression ; idempotent par `requestId`.
- **Recréations du rapport offert (décision de Yoss du 07/12/2026)** : une fois compté, le
  rapport offert d'un enfant peut être **recréé 3 fois en 7 jours**, sans recompter. Le parent
  peut changer la période ou les notes, mais jamais l'utiliser pour un autre enfant. La règle
  couvre la feuille de partage fermée (iOS et Android ne disent pas si le parent a partagé),
  une période mal choisie et une note oubliée. L'identifiant est gardé même après le partage.
  Une demande inconnue pour un enfant déjà compté (autre téléphone, app réinstallée) utilise
  une recréation restante ; son identifiant est alors gardé comme alias de la demande (5 au
  plus). Un nouvel essai du même identifiant dans les 2 minutes qui suivent son dernier usage
  (réponse réseau perdue) ne consomme rien (revue du 08/12, P1 23). Le serveur renvoie `recreationsLeft` et `recreateUntil`, et l'écran
  affiche « Vous pouvez encore le recréer N fois, jusqu'au … » ; la règle est annoncée avant la
  création. Au-delà : raison explicite, message clair, puis paywall. Avis ECC et board :
  `docs/strategie/board-relances/`. Au pire, un compte gratuit obtient 4 PDF par enfant (8 par
  compte) sur 7 jours. À reporter dans l'AIPD. `contributor` retiré de `consumeUsageQuota`.
  Enfant supprimé refusé.
- **Mesure** : événements `report_preview_opened`, `report_generated`, `paywall_seen` (rang du
  rapport), `trial_started`, avec le nombre de jours de données.
- Les versions installées gardent l'ancien PDF jusqu'au relèvement de `minVersion`.

## 7. Planning

| Dates | Étape |
|---|---|
| 04/12 | Prise de contact avec un professionnel de santé (créneau début janvier) ; demande d'avis réglementaire |
| 04–11/12 | J1 : agrégation, courbes, gabarit, échappement et CSP, tests ; revue ECC |
| 14–17/12 | J2 : écran, aperçu, `startPediatricReport`, rôles, suppression de l'ancien PDF, champ terme ; revue ECC ; 1.9 le 16/12 |
| 18/12 | 1.0.29 sur TestFlight et Alpha |
| 21–23/12 | Tests sur les deux téléphones ; rapport anonymisé envoyé au professionnel |
| 24/12–01/01 | Gel |
| 04–06/01 | Retours du professionnel, calendrier des examens, politique de confidentialité ; 1.0.30 |
| 07/01 | Lancement en douceur : rapport et calendrier |
| 11–15/01 | Kit examen et revue |
| 18–21/01 | Prédictions si leur porte de qualité est verte, sinon marge |
| 25–27/01 | Paywall, stores, registre et AIPD ; 1.0.31 |
| 01/02 | Revue go / no-go |

À couper si retard, dans l'ordre : prédictions, âge corrigé, kit réduit à la check-list, rappel
J-3, puis report du lancement au 16/02. Jamais : échappement, avertissement, quota serveur,
relecture par un professionnel.

Tests sur appareil (iPhone et Samsung) : 1 rapport gratuit par enfant puis paywall, aperçu sans
décompte, hors connexion refusé, Proche avec « Demander au parent », bébé sans mesure ni vaccin,
3 mois de données, impression noir et blanc, grande police, ouverture dans Mail et WhatsApp,
abonné expiré.
