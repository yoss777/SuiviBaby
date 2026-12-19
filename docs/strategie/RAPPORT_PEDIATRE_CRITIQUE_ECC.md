# Rapport pour le pédiatre — critique ECC du cadrage (2026-12-03)

Six relectures adverses de `RAPPORT_PEDIATRE_CADRAGE.md`, en parallèle.

| Angle | Agent | Note |
|---|---|---:|
| Architecture | ecc:architect | 13/20 |
| Produit et monétisation | ecc:marketing-agent | 12/20 |
| Clinique et dispositif médical | ecc:healthcare-reviewer | 11/20 |
| RGPD et sécurité | ecc:security-reviewer | 11/20 |
| Planning et faisabilité | ecc:planner | 9/20 |
| Accessibilité et lisibilité | ecc:a11y-architect | 8,5/20 |
| **Moyenne** | | **≈ 10,8/20** |

Verdict commun : le contenu et les lignes rouges tiennent ; le cadrage repose sur des
hypothèses que le code dément, sous-estime le planning et ne dit rien de la forme du PDF.

## 1. Erreurs de fait (le code dément le cadrage)

1. **On ne sait pas si le partage a réussi** : `Sharing.shareAsync` rend la main de la même
   façon que le parent envoie ou ferme la feuille. La « confirmation après un partage réussi »
   est impossible.
2. **La réservation de quota n'existe pas** : `consumeUsageQuota` est un compteur, appelé
   après coup, et son erreur est ignorée (`stats.tsx`) : hors connexion, l'essai est gratuit
   à l'infini.
3. **Pas de percentile calculable** : `constants/omsPercentiles.ts` ne contient que P3, P15,
   P50, P85, P97, sans tables LMS.
4. **Pas de suppression logique** des événements (suppression définitive + trace `deleted_idem`).
5. **Les vaccins sont des événements** `vaccin` / `vitamine` ordinaires ; `immunizations.tsx`
   n'apporte que la liste des noms (avec des erreurs : nirsévimab classé vaccin, PCV13).
6. **« Parents seulement côté serveur » ne protège rien** : les règles `events` donnent la
   lecture à tous ceux qui ont accès à l'enfant ; c'est un choix produit. `consumeUsageQuota`
   accepte encore `contributor` (Proche).
7. Contradiction hors connexion : « données partielles » d'un côté, `exportCollector` refuse
   tout fichier partiel de l'autre.

## 2. Problèmes cliniques

1. **Courbes** : le carnet de santé utilise depuis 2018 les courbes françaises AFPA-CRESS/Inserm
   (et l'IMC), pas l'OMS. Écart visible pour le pédiatre (question Q3 déjà ouverte dans `omsCurve.ts`).
2. **Températures** : filtrer à ≥ 38 °C et < 36 °C est déjà un tri (cache 37,8 °C axillaire) ;
   le seuil de 36 °C n'a pas de source ; la voie de mesure (`modePrise`) est oubliée.
   → toutes les températures, avec heure et voie, sans seuil.
3. **Alimentation** : « lait en ml par 24 h » ne compte que les biberons ; un bébé allaité
   paraît sous-alimenté. Séparer allaitement, lait infantile, mixte ; réactions aux aliments.
4. **Dispositif médical** : calculer un percentile pour un enfant et l'adresser au médecin
   peut relever de la règle 11 du MDR. L'affirmation « hors dispositif médical » est trop sûre.
5. Âge corrigé non spécifié (jusqu'à quand, avant 40 SA) ; médicaments : dose en texte libre,
   pas de calcul de prises ; oublis : couleur des selles, poids de naissance, cododo ;
   « non saisi » et non « 0 ».

## 3. RGPD et sécurité

- **Échappement HTML et CSP** (`default-src 'none'`, `img-src data:`) : prérequis bloquants du
  premier jalon. Le prénom, modifiable par un autre parent, est inséré brut aujourd'hui.
- Purge des fichiers non fiable (seulement au prochain export ou démarrage) ; copies hors de
  l'app (Fichiers, AirDrop) non contrôlées : le dire dans l'avertissement.
- Titre et métadonnées du PDF sans prénom.
- **Politique de confidentialité, registre des traitements et AIPD** : le rapport n'y figure
  pas ; l'AIPD est requise avant le 02/02/2027 et n'existe pas.
- Afficher des **rôles** (« parent », « nounou ») et non des noms dans l'en-tête.
- Liste fermée des données autorisées dans Sentry.

## 4. Produit et monétisation

- Le rapport gratuit part trop tôt (3 jours de données « pour voir ») : **aperçu sans
  décompte**, l'essai n'est consommé qu'à la génération du PDF final, avec un seuil de données.
- Au 2ᵉ rapport, ne pas bloquer à froid : montrer ce qui a changé et proposer l'essai.
- Sans calendrier des examens, aucun moment « avant le rendez-vous » ne déclenche le rapport :
  livrer le calendrier avec le rapport, ou un rappel minimal.
- Proches : leur permettre de **demander** le rapport au parent plutôt qu'un cul-de-sac.
- « Complet » promet trop ; bouton « Préparer la visite », document « Rapport pour le pédiatre ».
- **Mesure de la conversion** absente (aperçu, partage, paywall vu, essai, achat).
- Envisager 1 rapport gratuit **par enfant** (maximum 2 par compte).

## 5. Forme et accessibilité

- Courbes codées par la couleur seule : étiquettes directes (P3…P97), styles de trait, lisibles
  en noir et blanc et en photocopie.
- Polices ≥ 11 pt (tableaux ≥ 10 pt), contraste ≥ 7:1 ; le gabarit actuel est à 10–12 px et
  #9ca3af (≈ 2,5:1).
- `lang="fr"`, titres et tableaux sémantiques ; PDF non balisé par expo-print (limite à écrire) ;
  résumé texte en option.
- Encadré « Synthèse » chiffré en tête, unités dans les en-têtes, « non renseigné », légende des
  abréviations, typographie française.
- Écran dans l'app à spécifier (sélecteur accessible, grande police, annonce « rapport prêt »),
  avertissement de partage en langage clair.

## 6. Planning

Le planning de 5 jours ne tient pas : 8 à 9 jours réels (vaccins et quota sous-estimés, revues
ECC, tests sur deux téléphones, travail caché : politique, stores, paywall). Le 18/12 est saturé
(prédictions, bucket 1.9, App Check) et le lancement en douceur du 07/01 est oublié. Plan
corrigé proposé : J1 du 04 au 11/12, J2 du 14 au 17/12, 1.0.29 le 18/12, tests du 21 au 23/12,
gel des fêtes, retours du professionnel et calendrier du 04 au 06/01, lancement en douceur le
07/01. À couper si retard, dans l'ordre : prédictions, âge corrigé, kit réduit, rappel J-3,
puis report du lancement au 16/02. Jamais : échappement, avertissement, quota serveur, relecture.

## 7. Correctifs de conception retenus

- Quota : un seul appel serveur `startPediatricReport(requestId)` qui consomme l'essai dans
  une transaction **avant** l'impression, idempotent ; remboursement si la génération échoue
  (modèle `refundVoiceQuota`). Aperçu à l'écran sans décompte.
- Collecte : filtre de date ajouté à la lecture de l'export (`exportCollector`), pas de
  collecteur séparé ; refus hors connexion comme l'export ; mesures de croissance lues depuis
  la naissance pour les courbes ; période minimale de 30 jours.
- Croissance : bandes de percentiles (« entre P15 et P85 ») tant qu'aucune table LMS ni
  décision sur les courbes françaises.
- Un seul générateur : l'ancien PDF de Stats est supprimé dans la même PR.
