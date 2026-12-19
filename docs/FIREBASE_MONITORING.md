# Monitoring Firebase — SuiviBaby

## 1. Alertes de budget (Google Cloud Billing)

### Configuration
1. Aller sur https://console.cloud.google.com/billing
2. Sélectionner le projet `samaye-53723`
3. Menu **Budgets & alerts**
4. Créer un budget :
   - Nom : `SuiviBaby Production`
   - Montant : selon projection (voir section 5)
   - Seuils d'alerte : **50%**, **90%**, **100%**, **150%**
   - Destinataires : email(s) de l'équipe

### Seuils recommandés pour le lancement
| Seuil mensuel | Alerte | Action |
|---------------|--------|--------|
| $10/mois | Warning 50% ($5) | Vérifier Dashboard |
| $25/mois | Warning 90% ($22.50) | Analyser les patterns de coûts |
| $50/mois | Critical 100% ($50) | Investiguer immédiatement |

## 2. Firebase Console — Métriques à surveiller

### Firestore (https://console.firebase.google.com/project/samaye-53723/firestore/usage)
- **Reads/day** : objectif < 50K/jour au lancement
- **Writes/day** : objectif < 10K/jour
- **Deletes/day** : < 1K
- **Storage** : croissance prévisible (~1 KB/événement)

### Cloud Functions (https://console.firebase.google.com/project/samaye-53723/functions/log)
- **Invocations/day** : par fonction
- **Errors/day** : objectif 0 en prod
- **Execution time** : p50 < 500ms, p99 < 5s
- **Cold starts** : surveiller si > 30% des invocations

### Authentication (https://console.firebase.google.com/project/samaye-53723/authentication/users)
- **Users actifs** : croissance, rétention
- **Sign-in methods** : répartition email/Google/Apple

## 3. Sentry — Erreurs applicatives

### Dashboard
- URL : https://tesfa-f9.sentry.io/projects/suivibaby/
- Métriques clés : crash-free rate (cible > 99.5%), unresolved issues

### Alertes Sentry à configurer
1. **New issue** : notification immédiate (Slack/email)
2. **Issue regression** : notification si un bug fermé réapparaît
3. **Crash-free rate < 99%** : alerte critique

## 4. RevenueCat — Métriques business

### Dashboard
- URL : https://app.revenuecat.com/
- Métriques : MRR, active subscribers, trial conversion, churn rate

### Alertes RevenueCat
- Configurer webhooks → Cloud Function `revenueCatWebhook` (déjà fait)
- Monitorer les events `BILLING_ISSUE` et `CANCELLATION`

## 5. Projections de coûts Firestore

### Par session utilisateur (estimation)
| Opération | Reads | Writes |
|-----------|-------|--------|
| Ouverture app (boot) | ~10 | 1 |
| Ajout événement | 3 | 2 |
| Navigation tabs | ~5 | 0 |
| Session typique (15 min) | ~30 | 5 |

### Projection mensuelle
| DAU | Reads/mois | Writes/mois | Coût estimé |
|-----|-----------|------------|-------------|
| 100 | 90K | 15K | Gratuit (quota) |
| 1,000 | 900K | 150K | ~$5/mois |
| 10,000 | 9M | 1.5M | ~$30/mois |
| 50,000 | 45M | 7.5M | ~$150/mois |

> Seuil gratuit Firebase : 50K reads/jour, 20K writes/jour
> Le seuil payant est atteint à environ **800-1400 DAU**

## 6. Procédures de configuration (à faire AVANT le lancement)

### 6.1 Budget Google Cloud (5 min)
1. https://console.cloud.google.com/billing → projet `samaye-53723`
2. Menu latéral → **Budgets & alerts** → **Create budget**
3. Nom : `SuiviBaby Production`
4. Scope : projet `samaye-53723`, tous services
5. Budget amount : **$50/mois** (ajuster après 1er mois de données)
6. Seuils : **50%** ($25), **90%** ($45), **100%** ($50), **150%** ($75)
7. Notifications → cocher **Email to billing admins**
8. Ajouter emails : `privacy@suivibaby.com` + email perso

### 6.2 Alertes Sentry (10 min)
1. https://tesfa-f9.sentry.io/projects/suivibaby/ → **Alerts** → **Create Alert**
2. **Alerte 1 — New Issue** :
   - When: A new issue is created
   - Conditions: Environment = production
   - Action: Send email + Slack (si configuré)
3. **Alerte 2 — Issue Regression** :
   - When: An issue changes state from resolved to unresolved
   - Action: Send email
4. **Alerte 3 — Crash-free rate** :
   - Type: Metric Alert
   - Metric: `session.crash_free_rate`
   - Threshold: When below **99%** for 1 hour
   - Action: Send email (CRITICAL)
5. **Alerte 4 — Error spike** :
   - Type: Metric Alert
   - Metric: Number of errors
   - Threshold: When above **50 errors** in 1 hour
   - Action: Send email

### 6.3 Firebase Console (5 min)
1. https://console.firebase.google.com/project/samaye-53723/firestore/usage
2. Vérifier que les quotas gratuits ne sont pas atteints
3. Vérifier que tous les index sont déployés (Indexes tab)
4. Vérifier que les rules sont à jour (Rules tab)

### 6.4 RevenueCat (5 min)
1. https://app.revenuecat.com/ → projet SuiviBaby
2. Vérifier que le webhook est configuré et reçoit les events
3. Activer les alertes email pour `BILLING_ISSUE` et `CANCELLATION`

## 7. Checklist de lancement monitoring

- [ ] 6.1 Budget Google Cloud créé avec 4 seuils
- [ ] 6.2 Sentry : 4 alertes configurées
- [ ] 6.3 Firebase Console vérifié (quotas, rules, indexes)
- [ ] 6.4 RevenueCat dashboard actif + webhook vérifié
- [ ] Baseline métriques documentée (reads, writes, users avant lancement)
- [ ] Config Sentry app améliorée (sessions, perf, breadcrumbs) ✅ fait dans _layout.tsx

## 7. Runbook — Que faire en cas d'alerte

### Coûts Firestore élevés
1. Vérifier Firebase Console → Usage tab
2. Identifier la collection avec le plus de reads
3. Vérifier les listeners Firestore actifs (BabyContext, socialService)
4. Chercher les queries sans pagination
5. Si urgent : activer le mode maintenance (feature flag)

### Crash rate élevé
1. Vérifier Sentry → Issues récentes
2. Identifier le stacktrace et le device/OS
3. Pas de retour arrière à distance (`expo-updates` n'est pas installé) :
   corriger et publier une nouvelle version ; en urgence sur Android,
   arrêter le déploiement de la version fautive dans Play Console
4. Hotfix et redéploiement

### Cloud Function erreurs
1. Firebase Console → Functions → Logs
2. Filtrer par fonction et sévérité
3. Vérifier rate limiting et quotas
4. Redéployer si fix nécessaire (`firebase deploy --only functions:nomFonction`)

## 8. App Check enforcement (T1 — Sprint 1)

### Contexte
Les Cloud Functions wrappées par `withAppCheck()` participent à App Check.
L'enforcement est piloté par deux variables d'env : `APPCHECK_ENFORCE_FUNCTIONS`
(noms d'export séparés par des virgules : seules ces fonctions imposent App
Check, hors les trois exceptions) et `APPCHECK_ENFORCE=true` (toutes, sauf les trois exceptions de l'ADR). Sans
variable (défaut), les requêtes sans token App Check sont acceptées mais
loguées en `UNVERIFIED`. Une fonction imposée rejette toute requête sans
token valide. Voir ADR 0002.

### Procédure d'activation

La procédure d'activation, de surveillance et de retour arrière est celle de
`docs/adr/0002-app-check-enforcement.md`. Ne pas utiliser
`firebase functions:config:unset appcheck.enforce` (configuration v1, sans effet sur les
fonctions v2).

### Suivi des refus

`node scripts/appCheckRefusals.mjs 24h` (fenêtres `1h` à `30d`, défaut `24h`, gcloud via la variable
`GCLOUD` ou le PATH) compte par fonction et par plateforme les appels `VALID`, `MISSING` et
`INVALID`, et les réponses 401 refusées par App Check. Il reste valable après l'activation,
contrairement à `scripts/auditAppCheck.sh`. Sortie 0 : aucun appel non vérifié observé ;
1 : au moins un appel non vérifié ou un 401 inexpliqué ; 2 : fenêtre invalide, lecture
impossible, vide ou tronquée. Limite : un appel rejeté avant la vérification (requête mal
formée, pré-vol CORS) n'écrit aucune ligne et n'est pas vu.

## 9. Sauvegardes, alertes et Sentry (audit A6 / A7, sprint 2)

À lancer une fois, avec un compte propriétaire du projet
(`gcloud auth login` puis `gcloud config set project samaye-53723`).

### Sauvegardes Firestore
```bash
gcloud firestore backups schedules create --database='(default)' \
  --recurrence=daily --retention=7d
gcloud firestore backups schedules create --database='(default)' \
  --recurrence=weekly --day-of-week=SUN --retention=30d
gcloud firestore databases update --database='(default)' --delete-protection
gcloud firestore backups list --location=eur3   # vérifier après 24 h
```
Restauration (test dans une base séparée, jamais sur `(default)`) :
```bash
gcloud firestore databases restore \
  --source-backup=projects/samaye-53723/locations/eur3/backups/<ID> \
  --destination-database=restore-test
# vérifier quelques documents, puis supprimer restore-test
```

### Alertes
1. Métriques sur les journaux :
   ```bash
   gcloud logging metrics create functions_errors \
     --description="Erreurs des Cloud Functions" \
     --log-filter='resource.type="cloud_run_revision" AND severity>=ERROR'
   gcloud logging metrics create webhook_5xx \
     --description="Webhook RevenueCat en erreur" \
     --log-filter='resource.labels.service_name="revenuecatwebhook" AND httpRequest.status>=500'
   gcloud logging metrics create scheduled_job_failures \
     --description="Échecs des tâches planifiées" \
     --log-filter='textPayload=~"(processScheduledDeletions|purgeDeletedChildren|sendWeeklyRecap|checkAndSendReminders): error"'
   ```
2. Cloud Monitoring → Alertes : une règle par métrique (seuil > 0 sur 15 min),
   canal e-mail du propriétaire.
4. App Check (préalable à l'activation, PR #140) : métrique `app_check_unverified`
   (par fonction, et `enforced` vrai ou faux) et alerte « plus de 3 appels sans
   preuve en 15 min ». Créées le 07/12/2026 par
   `scripts/monitoring/app-check-unverified.sh`, qui crée ou met à jour.
   **Après l'activation, cette métrique ne voit plus les refus** : firebase-functions
   rejette avant le code de la fonction (jeton absent : 401 sans journal ; jeton
   invalide : « Failed to validate AppCheck token. » puis 401). D'où la seconde
   métrique `app_check_rejected` (401 des fonctions et ce journal, par service)
   et son alerte « plus de 5 refus en 15 min ». Avant l'activation : 1 seul 401
   en 7 jours (mesuré le 07/12), donc pas de fausse alerte attendue.
   Côté builds Android : `scripts/release/verify-aab.sh` (appelé par `build-android.sh`) refuse un `.aab` sans App Check natif.
5. Révocation des jetons (`revokeDeviceToken`, sans compte ni App Check) : plus de
   plafond global avant la vérification (un flot de faux jetons bloquait les
   vraies révocations). Métrique `revoke_proof_failed` (preuves invalides,
   journalisées après la lecture) et alerte « plus de 100 en 15 min ».
   Coût borné par un plafond en mémoire par instance (300/min, 2 instances), avant
   tout accès Firestore. Compromis (ADR 0002) : un flot peut remplir ce plafond et
   retarder de vraies révocations, que l'app retente pendant 30 jours. Les refus
   pour débit sont journalisés (`outcome: rate_limited`, `limit: instance` ou `ip`) :
   métrique `revoke_rate_limited` et alerte dès que le plafond par instance est
   atteint (08/12/2026). Script : `scripts/monitoring/revoke-proof-failed.sh`.
   Le document `rate_limits/revoke_global` de l'ancien plafond a reçu le 08/12 un
   `expireAt` immédiat : la politique TTL le supprime (24 à 72 h).

**Inventaire des métriques et alertes créées par script.** Les scripts créent ou
mettent à jour (`scripts/monitoring/lib.sh`) : après une modification du dépôt,
les relancer aligne la production. Si plusieurs alertes portent le même nom, le
script s'arrête au lieu de choisir.

| Métrique | Alerte | Script |
|---|---|---|
| `app_check_unverified` | plus de 3 en 15 min | `app-check-unverified.sh` |
| `app_check_rejected` | plus de 5 en 15 min | `app-check-unverified.sh` |
| `revoke_proof_failed` | plus de 100 en 15 min | `revoke-proof-failed.sh` |
| `revoke_rate_limited` | plafond par instance atteint (au moins 1 en 15 min) | `revoke-proof-failed.sh` |

| `functions_errors`, `webhook_5xx`, `scheduled_job_failures` | seuil > 0 sur 15 min (point 2) | **à la main** (point 1) : un écart avec la production ne se voit pas ; les passer dans un script à la prochaine modification |

Relancer un script réécrit l'alerte entière, `enabled` et canaux compris : une
alerte coupée exprès dans la console est réactivée. La couper dans le dépôt
(`"enabled": false`) plutôt que dans la console.

3. Facturation → Budgets : budget mensuel avec alertes à 50 %, 90 % et 100 %.

### Sentry en production
Le projet existe (`tesfa-f9` / `suivibaby`) mais aucun DSN n'est fourni aux
builds de production : Sentry ne reçoit rien. Les filtres de confidentialité
(`utils/sentryFilters.ts`) sont en place avant l'activation.
```bash
# DSN : Sentry → Settings → Projects → suivibaby → Client Keys
npx eas env:create --environment production --name EXPO_PUBLIC_SENTRY_DSN \
  --value "<DSN>" --visibility plaintext
# Source maps : jeton d'organisation (Settings → Auth Tokens)
npx eas env:create --environment production --name SENTRY_AUTH_TOKEN \
  --value "<TOKEN>" --visibility secret
```
Puis retirer `SENTRY_DISABLE_AUTO_UPLOAD` du profil `production` d'`eas.json`
(sinon les traces restent illisibles) et vérifier qu'une erreur de test
arrive, sans e-mail ni prénom. Région de l'organisation Sentry : voir D3.

