# Mesure O3 : rapport gratuit utilisé → essai démarré

- Date : 2026-12-08
- Origine : plan stratégique (O3), board du 08/12 (priorité n° 1 avant le 07/01),
  suivi R6.
- Code : `functions/src/billing/conversionMetrics.js` (calcul hebdomadaire),
  `functions/src/billing/revenuecat.js` (premier essai, premier paiement),
  `functions/src/billing/quotas.js` (premier rapport offert).

## Ce qui est mesuré

Chaque lundi à 06:00 (Europe/Paris), la fonction `computeConversionMetricsWeekly`
écrit `metrics_weekly/{semaine ISO}` (exemple : `2026-W51`) et une ligne
`{"job":"computeConversionMetrics",…}` dans Cloud Logging. Il n'y a que des totaux,
sans identifiant de compte ni d'enfant.

| Champ | Sens |
|---|---|
| `o3.reportUsers` | comptes qui ont utilisé au moins un rapport offert |
| `o3.maturedReportUsers` | parmi eux, ceux dont le premier rapport a au moins 14 jours |
| `o3.trialWithin14d` | comptes mûrs qui ont démarré un essai dans les 14 jours suivant leur premier rapport |
| `o3.rateWithin14d` | **la mesure O3** : `trialWithin14d / maturedReportUsers`, en % |
| `o3.trialAfterReportAny` | essai démarré après le rapport, quel que soit le délai |
| `o3.trialBeforeReport` | essai démarré avant le premier rapport (non attribuable au rapport) |
| `o3.paidAfterReport` | premier paiement après le premier rapport |
| `o3.medianDaysToTrial` | délai médian en jours entre le premier rapport et l'essai |
| `caregivers.distribution` | nombre d'enfants suivis par 1, 2, 3 et 4 aidants ou plus |
| `caregivers.meanCaregivers` | nombre moyen d'aidants par enfant |

Les comptes dont le rapport a moins de 14 jours sont comptés dans `reportUsers` mais
pas dans le taux : sinon la semaine en cours le ferait baisser.

## Sources

- **Premier rapport offert** : `usage_limits/{uid}.firstPediatricReportAt`, écrit une
  seule fois à la première consommation. Pour les comptes antérieurs, on prend la plus
  ancienne demande `pediatricReportRequests[].at`. Ces demandes sont limitées aux 20
  dernières, donc la date peut être un peu trop récente pour les comptes les plus
  actifs.
- **Premier essai** : `subscriptions/{uid}.firstTrialStartedAt`. Le webhook RevenueCat
  l'écrit sur `INITIAL_PURCHASE` avec `period_type = TRIAL`, en gardant la date la
  plus ancienne. Un essai arrivé hors ordre compte aussi.
- **Premier paiement** : `subscriptions/{uid}.firstPaidAt`, sur un achat ou un
  renouvellement avec `period_type = NORMAL`.
- **Aidants** : les documents `children/{id}/access/{uid}`, comptés par enfant.

## Lire le résultat

```bash
bash .claude/scripts/firestore-rest.sh GET metrics_weekly/2026-W51
```

Ou dans Cloud Logging : `jsonPayload.job="computeConversionMetrics"`.

## Limites

- **Seuls les essais du store comptent.** Un mois Premium offert par parrainage, ou
  un Premium accordé côté serveur, n'est pas un essai.
- Les essais démarrés avant ce déploiement n'ont pas de date : avant le lancement de
  Premium (02/02/2027), la mesure reste vide ou presque. **Le premier chiffre utile
  arrivera vers le 16/02/2027**, 14 jours après les premiers essais.
- Avec peu de comptes, un taux n'a pas de sens : lire les effectifs avant le
  pourcentage.
- Les événements de l'app (`report_preview_opened`, `report_generated`,
  `report_paywall_seen`) restent locaux (`services/onboardingAnalytics.ts`). Ils
  servent au parcours, pas à O3.

## RGPD (à reporter par Yoss)

- Données nouvelles : deux dates de facturation (premier essai, premier paiement) et
  une date d'usage (premier rapport). Elles dérivent de traitements déjà déclarés
  (abonnement, quota du rapport). Elles sont effacées avec le compte (purge de
  `subscriptions` et `usage_limits`).
- Finalité : mesure de la conversion du produit, en agrégats seulement. Aucun
  identifiant dans `metrics_weekly`, et aucun SDK d'analyse dans l'app.
- À ajouter au registre des traitements (finalité « statistiques internes
  agrégées »). Une mention dans la politique de confidentialité est à décider.
- Règles Firestore : `metrics_weekly` est fermée aux clients (règle par défaut).
