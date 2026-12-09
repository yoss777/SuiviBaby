# Mesure O3 : rapport gratuit utilisé → essai démarré

- Date : 2026-12-08
- Origine : plan stratégique (O3, « mesurer dès le soft launch »), board du 08/12
  (priorité n° 1 avant le 07/01), suivi R6.
- Code : `functions/src/billing/conversionMetrics.js` (calcul hebdomadaire),
  `functions/src/billing/revenuecat.js` (`conversionFirsts` : premier essai, premier
  paiement), `functions/src/billing/quotas.js` (premier rapport offert).

## Ce qui est mesuré

Chaque lundi à 06:00 (Europe/Paris), la fonction `computeConversionMetricsWeekly`
écrit `metrics_weekly/{semaine ISO}` (exemple : `2026-W51`), ainsi qu'une ligne
`{"job":"computeConversionMetrics",…}` dans Cloud Logging. En cas d'échec, elle
retente 2 fois. Elle ne produit que des totaux, sans identifiant de compte ni
d'enfant. Chaque semaine est un **cumul depuis le début**, pas la cohorte de la
semaine : pour voir l'effet d'un changement du parcours, il faut comparer deux
semaines.

| Champ | Sens |
|---|---|
| `o3.reportUsers` | comptes qui ont utilisé au moins un rapport offert |
| `o3.maturedReportUsers` | parmi eux, ceux dont le premier rapport a au moins 14 jours et qui n'avaient pas essayé Premium avant |
| `o3.trialWithin14d` | parmi ces comptes mûrs, ceux qui ont démarré un essai dans les 14 jours suivant le premier rapport |
| `o3.rateWithin14d` | **la mesure O3** : `trialWithin14d / maturedReportUsers`, en % ; `null` sous 5 comptes mûrs |
| `o3.trialAfterReportAny` | essai démarré après le rapport, quel que soit le délai |
| `o3.trialBeforeReport` | essai démarré avant le premier rapport (non attribuable au rapport, hors du taux) |
| `o3.paidAfterReport` | premier paiement après le premier rapport |
| `o3.medianDaysToTrial` | délai médian, en jours, entre le rapport et l'essai, chez les comptes convertis dans les 14 jours ; `null` sous 5 comptes mûrs |
| `o3Sandbox.*` | mêmes champs, pour les **achats de test** (TestFlight, testeurs Google Play, examen des stores) |
| `caregivers.distribution` | nombre d'enfants suivis par 1, 2, 3, et 4 aidants ou plus (tous rôles : parents, proches, nounou) |
| `caregivers.meanCaregivers` | nombre moyen d'aidants par enfant |

Les comptes dont le rapport a moins de 14 jours entrent dans `reportUsers`, mais pas
dans le taux : sinon la semaine en cours ferait baisser le taux.

## Lancement discret (avant le 02/02/2027)

Les testeurs achètent en environnement de test (SANDBOX). Leurs essais vont dans
`o3Sandbox`, ce qui permet de mesurer O3 dès le lancement discret du 07/01 sans
fausser la mesure réelle. Avec peu de testeurs, il faut lire les effectifs
(`trialWithin14d` sur `maturedReportUsers`), car le taux reste `null` sous 5
comptes. La mesure réelle (`o3`) commence avec Premium, le 02/02/2027. Son premier
taux utile arrivera vers le 16/02/2027, 14 jours après les premiers essais.

## Sources

- **Premier rapport offert** : `usage_limits/{uid}.firstPediatricReportAt`. Il est
  écrit une seule fois, à la première consommation. Pour les comptes antérieurs, on
  prend la plus ancienne demande `pediatricReportRequests[].at`. Ces demandes sont
  limitées aux 20 dernières : pour les comptes les plus actifs, la date peut donc
  être un peu trop récente.
- **Premier essai** : `subscriptions/{uid}.firstTrialStartedAt`, ou
  `sandboxFirstTrialStartedAt` pour un achat de test. Le webhook RevenueCat l'écrit
  sur `INITIAL_PURCHASE` avec `period_type = TRIAL`.
- **Premier paiement** : `firstPaidAt` (ou `sandboxFirstPaidAt`), écrit sur
  `INITIAL_PURCHASE`, `RENEWAL` ou `NON_RENEWING_PURCHASE` avec
  `period_type = NORMAL`. Un changement de produit et une période `INTRO` ne comptent
  pas.
- Ces dates ne sont remplacées que par une date plus ancienne : un événement arrivé
  en retard compte. Une date d'achat aberrante (avant 2020, ou après l'événement) est
  remplacée par la date de l'événement. Lors d'un `TRANSFER`, les dates suivent
  l'achat vers le nouveau compte et quittent l'ancien, pour ne pas compter le même
  essai deux fois.
- **Aidants** : les documents `children/{id}/access/{uid}`, comptés par enfant.

## Lire le résultat

- Cloud Logging : `jsonPayload.job="computeConversionMetrics"` (console Google
  Cloud, ou `gcloud logging read`).
- Firestore : document `metrics_weekly/{semaine}`, lisible depuis la console
  Firebase ou par l'outil local `.claude/scripts/firestore-rest.sh`. Cet outil n'est
  pas versionné.

## Limites

- **Seuls les essais du store comptent.** Un mois Premium offert par parrainage ou
  accordé côté serveur n'est pas un essai.
- Les abonnements antérieurs au déploiement n'ont pas de dates. Un abonné antérieur
  recevra son `firstPaidAt` à son prochain renouvellement : il ne compte que s'il a
  utilisé un rapport avant cette date, ce qui reste rare tant que Premium n'est pas
  lancé.
- Les événements de l'app (`report_preview_opened`, `report_generated`,
  `report_paywall_seen`) restent locaux (`services/onboardingAnalytics.ts`). Ils
  servent au parcours, pas à O3.
- Coût : chaque lundi, une lecture par compte (`usage_limits`) et une par accès,
  avec une pagination de 500 documents par page. Ce coût est négligeable à
  l'échelle actuelle ; on le revoit au-delà de 100 000 comptes.
- **Testeurs d'échange (décembre 2026).** Pour passer le seuil de Google (12 testeurs
  pendant 14 jours), des développeurs étrangers s'inscrivent et ouvrent l'app une
  minute. Ils créent rarement un rapport, donc O3 bouge peu, mais ils gonflent les
  inscrits et la part des foyers à un aidant en décembre et début janvier. Lire ces
  chiffres en conséquence ; les vrais parents viennent du kit
  `docs/strategie/recrutement/KIT_TESTEURS_PARENTS.md`.

## RGPD (décisions de Yoss)

- Données nouvelles : deux dates de facturation (premier essai, premier paiement,
  réel ou de test) et une date d'usage (premier rapport). Elles dérivent de
  traitements déjà déclarés (abonnement, quota du rapport), et elles sont effacées
  avec le compte (purge de `subscriptions` et `usage_limits`).
- Finalité : mesurer la conversion du produit, en agrégats seulement. Aucun
  identifiant dans `metrics_weekly`, aucun SDK d'analyse dans l'app, et pas de taux
  ni de délai sous 5 comptes.
- **À faire par Yoss :**
  1. Ajouter le traitement au registre (« statistiques internes agrégées »,
     intérêt légitime, art. 6.1.f).
  2. Valider l'ajout d'une ligne dans le tableau des finalités de
     `public/privacy.html`. Proposition :

     > Mesurer, en statistiques globales et sans identifier personne, l'usage du
     > rapport pour le pédiatre et le démarrage des essais Premium, ainsi que le
     > nombre d'aidants par enfant | Intérêt légitime à améliorer le service
     > (art. 6.1.f)

- Règles Firestore : `metrics_weekly` est fermée aux clients (règle par défaut).
