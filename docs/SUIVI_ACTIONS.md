# Suivi des actions — échéances et contrôles

> Créé le 2026-11-01. **À relire chaque lundi.** Mettre à jour le statut et la
> date dès qu'une action avance ; ajouter toute nouvelle échéance ici.
>
> Statuts : ⏳ à faire · 🔄 en cours · ✅ fait · ⛔ bloqué
>
> Dernière mise à jour : 2026-12-20 (plan de lancement du 02/02/2027, parrainage fermé et chantier clos, préparatifs : tests d'achat, indicateurs, suivi des testeurs).

## Plan de lancement public du 02/02/2027 (décidé par Yoss le 2026-12-20)

But : passer d'une app techniquement aboutie à une app que de vrais parents utilisent chaque jour et que
certains paient. Ce plan prime sur l'ordre de travail du 11/12 ci-dessous.

| Rang | Chantier | Priorité | Où |
|---|---|---|---|
| 1 | Tester avec de vrais parents : 30 inscrits avant le 07/01 (10 bébés de 0–3 mois, 10 de 3–12 mois, 5 de 12–24 mois, 5 co-parents, grands-parents ou nounous) | 🔴 | `docs/strategie/recrutement/KIT_TESTEURS_PARENTS.md` ; suivi hors dépôt `/Users/yoss/Projects/suivibaby-testeurs-parents.md` |
| 2 | Achats et abonnements sur iPhone et Samsung, rappel J-3 compris ; go/no-go le 06/01 | 🔴 | [TESTS_ACHATS_LANCEMENT.md](TESTS_ACHATS_LANCEMENT.md) |
| 3 | Stores : accès production Play (~24/12), conversion du compte Apple vers TESFA, fiches, captures, prix | 🔴 | sections 3 et « En parallèle » |
| 4 | Confidentialité et santé : AIPD, relecture des messages santé et du calendrier des examens par un soignant, suppression de compte avec de vrais comptes Google et Apple, révocation Apple, registre des traitements | 🔴 | A4, A5, section 4 |
| 5 | Fiabilité sur appareils : un événement perdu, dupliqué ou attribué au mauvais enfant est bloquant. Restauration des sauvegardes (A7), Sentry sans données personnelles (A6), alertes serveur ; App Check après l'approbation des stores | 🔴 | S4, A6, A7 |
| 6 | Premières minutes : observées chez les testeurs | 🟠 | rang 1 |
| 7 | Lancement commercial : « le suivi de bébé que toute la famille peut partager gratuitement » ; lien de téléchargement dans les partages (R19), site, /invite neutre | 🟠 | checklist 1.0.39 |
| 8 | Mesure : `node scripts/launchMetrics.js --since=2027-02-02 --exclude-file=...` (activation, J+7, aidants, rapport → essai, essai → payant) ; sessions sans plantage dans Sentry | 🟠 | `scripts/launchMetrics.js`, [MESURE_O3](strategie/MESURE_O3.md) |

**Calendrier** : 20–24/12 recrutement, achats, fin du test Play · 25–31/12 confidentialité, santé, sauvegardes
· 01–06/01 validation des achats · 07/01 lancement discret auprès des testeurs · 08–17/01 observation et
corrections · 18–22/01 gel et soumission aux stores · 23–26/01 vérifications · 27/01–01/02 répétition
générale, site, communication · **02/02 lancement** · 16/02 premières conversions · 04/03 bilan du premier
mois et réévaluation du parrainage.

**Objectifs internes** (hypothèses à valider) : premier événement après l'inscription ≥ 75 % ; actifs à J+7
≥ 35 % ; enfants suivis à plusieurs ≥ 25 % ; sessions sans plantage ≥ 99,5 % ; rapport → essai sous 14 j
≥ 8 % ; essai → payant ≥ 30 % ; perte de données : 0.
Point de départ mesuré le 20/12 (33 comptes créés depuis le 01/11, hors robots Play) : 1 seul a saisi un
événement ; les testeurs de l'échange entre développeurs n'utilisent pas l'app, d'où le rang 1.

**Gelé jusqu'au lancement** : parrainage (fermé, `app_config/referral` tout à `false`, revue le 04/03),
nouvelles offres, prédictions de sommeil, nouvelle IA, refontes graphiques, Apple Watch, publicité payante,
nouvelles études de positionnement. Exceptions : défauts, confidentialité, retours des testeurs. Bloc
« En cours » (P1) avant janvier si le périmètre reste maîtrisé.

**Widget « Bébé maintenant »** — Le [suivi des sprints du widget](strategie/widget/SUIVI_WIDGET.md)
regroupe la recette sur iPhone et Samsung, les anomalies et les décisions de publication. La 1.0.39
conserve le widget actuel sous réserve de validation. Les boutons du petit widget iPhone (P2)
sont proposés pour la 1.1.1 selon les retours du premier mois.

**Répartition du temps** : testeurs et expérience 30 % · fiabilité 25 % · achats et stores 20 % ·
confidentialité, santé, exploitation 15 % · communication 10 %.

## Ordre de travail (décidé par Yoss le 2026-12-11)

**Tout de suite, dans cet ordre**

1. **RevenueCat** : ✅ clés de production (R1, #173, 17/12), produits et prix dans les deux stores (17/12), paywall « confiance », rappel J-3 de fin d'essai, achat « À vie » (1.0.35 à 1.0.37). Restent : accès promotionnel (3.1), achats de test sur les deux téléphones (3.4), « Restaurer mes achats » depuis un autre compte (3.5) ; go/no-go des achats le 06/01.
2. **Bloc « En cours » sur l'accueil (P1)**, avec le vrai découpage Sommeil / Hygiène du formulaire des routines.
3. **Boutons du petit widget iPhone (P2).**

**Ensuite**

4. ✅ Médiateur CM2C (2.2) : adhésion le 18/12, CGU et mentions remplies, lien ODR retiré, site déployé (2.4) ; formulaire /retractation testé sur mobile le 19/12.
5. ✅ Prix et durée d'essai (O1) : tranché le 17/12 après le board prix v2 (`docs/strategie/board-prix-1712-v2/`) : 4,99 €/mois, 29,99 €/an avec essai de 14 jours, 69,99 € à vie, sans prix de lancement ; CGV v2.2 (#174).
6. AIPD ; relecture des messages santé par un soignant (A5) ; test de restauration des sauvegardes (A7) ; événement de test Sentry (A6) ; secrets Apple réels pour la révocation ; suppression de compte testée avec de vrais comptes Google et Apple (A4).

**Puis les PR ouvertes** : #140 (App Check imposé, S4). Appels Android sans jeton des 17–18/12 expliqués le 19/12 (voir S4) : rien ne bloque #140 sur le fond ; l'activer après l'approbation des stores, avec un jeton de débogage pour les builds locales. ✅ #128 et #154 fusionnées le 19/12 (décision de Yoss : on n'attend plus les anciennes versions). Dépendances (évaluées le 19/12) : #152 et #82 fusionnées ; #65 (ESLint 10) fermée, incompatible avec eslint-config-expo ; #131 et #172 remplacées par Dependabot ; #199, #200 et #201 fusionnées le 19/12 (#201 : sélecteur de date et netinfo, natifs, dans la prochaine version de l'app, à tester sur les deux téléphones) ; #66 fermée (chantier dédié Firebase 13 + Node 24 après la MEP).

**En parallèle** : 12 testeurs Android atteints le 10/12 vers 11 h ; les 14 jours de test fermé finissent vers le 24/12, puis demande d'accès à la production (sur accord de Yoss). ✅ Bucket US supprimé le 19/12 (1.9). Test des rappels de la 1.0.34 sur téléphone (Yoss). Compte Apple : conversion du compte personnel vers TESFA demandée (Yoss).

## 0. Revue ECC du 2026-11-19 : ce qui reste réellement

Revue par 4 relecteurs ECC (silent-failure-hunter, security-reviewer,
code-explorer, code-reviewer) sur `main` f87b49d, en lisant le code. Plusieurs
lignes étaient périmées : S6 (fiabilité, 6.1-6.9), S14 (TRANSFER), A4, 4.5 et
2.3 étaient déjà faits ; leurs statuts ci-dessous sont corrigés.

**Code — avant le lancement payant**

| Id | Sujet | Taille | Preuve / reste |
|---|---|---|---|
| R1 | ✅ 17/12 (#173, livré en 1.0.35) — **Clés RevenueCat de production encore provisoires** : en version publiée, `getApiKey()` renvoie `null`, donc aucun achat possible | S (après création des apps RevenueCat par Yoss) | `services/revenueCatService.ts:19-22`. Débloque P4 du plan stratégique (tests achat, restauration, remboursement, fin d'essai sur les deux OS) |
| R2 | ✅ 1.0.24 (à vérifier avec un abonnement test annulé, et un achat à vie) — Abonnement expiré encore vu Premium dans le repli Firestore et le cache (7 j). Corrigé : même règle que le serveur, `expiresAt` gardé dans la copie locale, retour en gratuit à l'échéance app ouverte ; achat à vie reconnu comme actif | S | `utils/premiumEntitlement.ts`, `services/revenueCatService.ts` (`getStatusFromCustomerInfo`), `contexts/PremiumContext.tsx` |
| R3 | ✅ corrigé sur la branche 1.0.24, en ligne après fusion et déploiement du site — Site faux par rapport à l'offre. Aligné sur l'écran Premium de l'app : partage illimité gratuit pour tous (plus « 2 co-parents »), Premium « jusqu'à 50 commandes vocales par jour » (plus « illimitées »), « Partage illimité » retiré du Premium, badge « Le plus choisi » retiré (aucune donnée), « Sombre la nuit » réglable ; FAQ et données structurées alignées. Rapport PDF gardé (1 en gratuit, illimité en Premium : exact) | S | `public/index.html` (tarifs, FAQ, partage, JSON-LD) |
| R4 | App Check non imposé en production. Mesure du 22/11 (Cloud Logging, croisé avec l'agent HTTP des requêtes) : 233 appels sur 479 sans preuve depuis le 15/11. Cause iOS : 210 appels sur 210 sans preuve depuis le 7/11, sur tous les builds ; Team ID absent (renseigné le 22/11), droit App Attest absent (1.0.26) et App Check natif désactivé par `app.config.js` sur le runner iOS (corrigé en 1.0.27). Android 1.0.26 : `VERIFIED` sur le Samsung ; 6 anciens échecs restent à expliquer. 1.0.27 `VERIFIED` sur iPhone et Samsung le 22/11. Décision de Yoss du 22/11 : toutes les fonctions sauf trois exceptions, sans Firestore ni Storage, après la check-list de l'ADR 0002. Répétition du 24/11 faite (PR #137, retour arrière 2d8237b) ; suivi des refus en place (`scripts/appCheckRefusals.mjs`) | S (feu vert Yoss) | S4 |
| R5 | ✅ livré en 1.0.29 à 1.0.32 (PDF marqué SuiviBaby en 1.0.32, 3 relances en 7 jours en 1.0.31) — Rapport pédiatre (décision A du 11/11) : cadrage v2 du 03/12 (`docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md`, critique ECC à 10,8/20 intégrée) ; 1.0.29 visée le 18/12, lancement en douceur le 07/01 | L | Conditionne O2, O3, O4, P2 du plan stratégique |
| R6 | Mesure « rapport → essai » (O3) : **instrumentée côté serveur le 08/12** (`docs/strategie/MESURE_O3.md`, agrégat hebdomadaire `metrics_weekly`, aidants par foyer inclus ; premier chiffre utile vers le 16/02/2027). Reste : liens `ref` par canal (M1) | M | Sans SDK d'analyse dans l'app ; registre RGPD à compléter par Yoss |
| R7 | Essai proposé à J-5 d'un examen (O2). Calendrier des 20 examens avec rappel J-3 livré en 1.0.30 (PR #150, #153, #157) ; l'essai à J-5 reste à coder après le 02/02 (gel des fonctions) | M | `docs/strategie/board-examens/` |
| R8 | Prédictions (porte P1 du 18/12) | M à L | Aucune prédiction avec fourchette dans le code : construire ou retirer de l'offre (décision Yoss) |

**Code — reste de la recette 1.0.22 et du widget**

| Id | Sujet | Taille | Preuve |
|---|---|---|---|
| R9 | ✅ 1.0.24 Android, ⚠️ iPhone → R22 — Jeton `device_tokens` non supprimé après une déconnexion hors ligne. La déconnexion ne supprime plus que le jeton de ce téléphone (avant : tous les appareils du compte perdaient notifications et widget). Android : si le document n'a pas pu être supprimé (hors ligne, délai, déconnexion forcée), le jeton FCM est supprimé (`unregisterForNotificationsAsync`) et le serveur efface le document au prochain envoi (DeviceNotRegistered) ; hors ligne, terminé au lancement suivant. iPhone : pas d'équivalent (la désinscription ne rend pas le jeton invalide et peut empêcher la réinscription, vérification ECC du 20/11) | M | `services/pushTokenService.ts` (`removePushTokens`, `stopPushOnThisDevice`, `stopPushAfterSessionEnd`), `contexts/AuthContext.tsx` |
| R10 | ✅ 1.0.24 — InfoModal et PromptModal sans défilement en grande police : `DialogScroll` dans les quatre fenêtres (Confirmation, Information, Saisie, Choix) | S | `components/ui/DialogParts.tsx` (`DialogScroll`) |
| R11 | ✅ 1.0.24 — Bandeau « Pas de connexion internet » qui clignote à l'ouverture : venait de `components/ui/OfflineBanner.tsx`, jamais monté (code mort), supprimé. Le bandeau réellement affiché est « Hors ligne » dans `app/(drawer)/_layout.tsx`, qui ne s'affiche que si le téléphone est sûr d'être hors ligne (pas de clignotement) | S | `app/(drawer)/_layout.tsx:188` |
| R12 | ✅ 1.0.24 — Durée enregistrée arrondie, chrono tronqué : minutes entières (`Math.floor`), comme le chrono | S | `hooks/useStopTimedEventWithUndo.ts` (`Math.floor`) |
| R13 | ✅ 1.0.24 (à vérifier police au maximum) — Boutons du formulaire Température coupés en très grande police : pied des 8 formulaires sur une ligne (réduit si besoin), signes − et + plafonnés ×1,4 | S | `SoinsForm.tsx` |
| R14 | ✅ en production, bilan du 23/11 : 19 urgents sur 19 envoyés, 0 erreur — Écritures live/nursing toutes « urgentes », sans limite de débit. Corrigé : par enfant, 5 s au moins entre deux envois urgents (une rafale = un envoi urgent différé avec l'état récent), urgence héritée par la saisie qui prend la main, 60 urgents par fenêtre d'une heure (au-delà : normal sur Android, iPhone inchangé). Détail : `docs/strategie/widget/LOT5_JALON4_PERF.md` § R14 | M | `functions/src/widget/fanout.js` (`claimUrgentSlot`, `sendUrgent`) |
| R15 | ✅ 19/12 : règle déployée (PR #128), sans attendre la 1.0.25 partout (décision de Yoss : anciennes versions abandonnées) — 1.0.25 en deux temps — Règle `invitations` sans `email_verified`. 1) 1.0.25 : l'app ne cherche plus les invitations par une adresse non vérifiée, et une recherche refusée n'efface plus les invitations liées au compte (sans cela, la règle aurait vidé la liste des invitations dans la 1.0.24 des comptes non vérifiés). 2) Règle (branche `fix/r15-invitation-rules`) : à fusionner quand la 1.0.25 est installée par tous (`app_config` minVersion ≥ 1.0.25) | S | `services/childSharingService.ts` (`canQueryByEmail`) ; `firestore.rules` (`emailMatches`) |
| R16 | ✅ Miroirs retirés le 02/12 (1.8) ; ✅ bucket US supprimé le 19/12 (1.9, PR #197 et #198) ; ✅ règles de transition ≤ 1.0.9 retirées le 19/12 (PR #154, 12.7 du plan d'audit) | M | `utils/photoStorage.ts:14,16` |
| R17 | ✅ 18–19/12 — Captures du site avec l'app actuelle (2.5) : 5 captures 1.0.38 (#188, #191), vraie vidéo de l'app dans le haut de page à la place de la démo HTML (#192, #193), inclinaison au survol (#194), agrandissement des captures au clic (#195, #196) | M | `public/index.html`, `public/assets/media/` |
| R18 | Workload Identity Federation au lieu de `GCP_SA_KEY` (11.7 du plan d'audit) | M | `.github/workflows/deploy-functions.yml:7-19` |
| R19 | Lien du site dans les partages de célébration : code prêt en 1.0.24 (`buildShareMessage`, `SHARE_APP_URL`), coupé par la constante `SHARE_INCLUDE_APP_LINK` (`constants/app.ts`). Activer = ajouter l'adresse du site en dernière ligne du message partagé : passer la constante à `true` dans la version de MEP (2/2/2027) une fois les fiches stores publiques et la page d'accueil corrigée (R3). Avis board + ECC du 20/11 : 7 « oui sous conditions », 13,9/20 ; lien = `https://suivibaby.com`, sans code parrain (décision de Yoss), prénom gardé | S | `services/milestoneCelebrationService.ts`, `constants/app.ts` |
| R20 | Suivi des clics du lien de partage (`utm_source=celebration`) : seulement quand les analyses (R6) et la politique de confidentialité seront à jour. Bilan après environ 4 semaines | S | dépend de R6 |
| R21 | Patch `patches/expo-router+58.0.30.patch` (navigation perdue quand Android recrée l'activité) : à chaque mise à jour d'expo-router, vérifier si le correctif est intégré en amont, puis retirer ou refaire le patch. Un test échoue volontairement si la version change | S | `__tests__/expoRouterBridgePatch.test.tsx` |
| R22 | ✅ Serveur déployé le 20/11 (PR #125, `revokeDeviceToken` ACTIVE), côté app dans la 1.0.25, vérifié sur iPhone 13 Pro Max le 22/11 — iPhone : après une déconnexion hors ligne ou forcée, l'ancien compte pouvait recevoir ses rappels (prénom de l'enfant, type de soin, temps écoulé) sur ce téléphone jusqu'à la prochaine connexion. Défaut antérieur à la 1.0.24. Corrigé : fonction Cloud sans compte `revokeDeviceToken({ token, userId })` qui supprime `device_tokens/<jeton>` seulement si le jeton et l'ancien compte correspondent (jamais le document d'un compte qui a repris le jeton), 10 appels/min par IP, réponse identique dans tous les cas ; l'app met le jeton en attente quand la déconnexion n'a pas pu supprimer le document et l'envoie sans faire attendre la déconnexion, puis au retour du réseau, au lancement et avant toute nouvelle inscription. Vérifié (test 44 de `TESTS_APPAREIL.md`) : jeton révoqué 4 s après le retour du réseau, en un seul appel | M | `functions/src/notifications/deviceToken.js`, `services/pushTokenService.ts` (`queueTokenRevocation`, `flushTokenRevocation`), `contexts/AuthContext.tsx` |
| R23 | Écritures client de `children/{c}/live/nursing` sans limite (chaque écriture déclenche la fonction : coût non borné par R14, qui ne borne que les envois). Piste (revue ECC 21/11) : règle refusant deux écritures à moins de 500 ms à 1 s (`serverUpdatedAt`). À mesurer d'abord : fréquence réelle des écritures de l'app (changements de côté rapides) ; s'applique aussi aux apps installées | S | `firestore.rules` (live) |

**Tests sur téléphone** : 27 à 31 (1.0.23), 5 à 8 encore « — », un test
d'effacement des widgets restés en consentement 2.2, A4 avec de vrais comptes
Google et Apple.

**Décisions et actions de Yoss** : voir « Ordre de travail » en tête. Restent aussi : widget gratuit ou Premium ; historique 90 jours ; activation iOS du widget en direct ; minConsentVersion 2.3 après la politique en ligne ; garanties de transfert Expo.

## 1. Migration des photos vers l'UE

Détail technique : [MIGRATION_PHOTOS_EU.md](MIGRATION_PHOTOS_EU.md).

| # | Action | Échéance | Qui | Prérequis | Contrôle | Statut |
|---|---|---|---|---|---|---|
| 1.1 | Bucket `samaye-53723-photos-eu` (europe-west1), règles, 7 fonctions, copie de 52 photos, 28 URL réécrites | 2026-11-01 | Claude | — | `node scripts/migratePhotosToEu.mjs` → « 0 à copier », « 0 URL à réécrire » (script supprimé le 19/12, voir l'historique git) | ✅ |
| 1.2 | Fusionner `feat/voice-bar-refonte` sur `main` | 2026-11-04 | Yoss | Tests de la barre vocale validés sur téléphone | CI verte sur `main` (lint, tsc, tests) | ✅ 2026-11-01 |
| 1.3 | Version **1.0.6** — iOS : `npm run release:ios` (cloud + envoi automatique App Store Connect) ; Android : `npm run release:android` (`.aab` local, ≥ 8 Go libres) | 2026-11-08 | Claude | 1.2 | Build EAS « finished » sur iOS et Android | ✅ iOS build 28 (cloud, envoyé sur App Store Connect) ; Android 9 (`.aab` local, signé `samaye-key`) |
| 1.4 | Publier la 1.0.6 : iOS → soumettre à la revue depuis App Store Connect (build 28 déjà envoyé) ; Android → importer `build-1793566274714.aab` dans Play Console | 2026-11-15 | Yoss | 1.3 | Version 1.0.6 « disponible » dans les deux consoles | ✅ 2026-11-02 : 1.0.6 en ligne sur l'App Store et Google Play |
| 1.5 | Contrôle hebdomadaire de la synchronisation US → UE | chaque lundi jusqu'à 1.9 | Claude ou Yoss | 1.1 | `node scripts/migratePhotosToEu.mjs` doit afficher « 0 à copier » ; sinon relancer avec `--apply` et vérifier les journaux de `mirrorLegacyPhotoUpload` | ✅ fin le 19/12 (bucket supprimé) |
| 1.6 | Imposer la mise à jour : `MIN_VERSION=1.0.6 node scripts/updateAppConfig.mjs` (`app_config/latest_version`) | 2026-12-15 | Yoss | 1.4 | Une app en 1.0.5 affiche le bandeau de mise à jour (l'app reste utilisable) | ✅ 2026-11-02 (avancé, décision Yoss) : minVersion 1.0.6 ; vérifier l'écran sur un appareil en 1.0.5 |
| 1.7 | Politique de confidentialité site + app : « photos stockées dans l'UE (europe-west1) », retirer le transfert US pour les photos | 2026-11-09 | Claude | 1.6 | `public/privacy.html` et `app/settings/privacy.tsx` ne mentionnent plus us-central1 | ✅ site : politique 2.3 en ligne le 18/12, 2.4 le 19/12 (plus aucune photo aux États-Unis) ; app : 2.4 au prochain build |
| 1.8 | Bascule finale : retirer `LEGACY_STORAGE_BUCKET` (app + fonctions), supprimer `mirrorLegacyPhotoUpload` / `mirrorLegacyPhotoDelete` | 2026-12-02 | Claude | 1.6 depuis 30 jours ; 1.5 à « 0 à copier » | Plus aucun accès au bucket US dans les journaux depuis 30 jours | ✅ 2026-12-02 (PR, fonctions miroir supprimées au déploiement ; app au prochain build) : « 0 à copier », aucun accès US depuis le 02/11 |
| 1.9 | Supprimer le bucket `samaye-53723.firebasestorage.app` (avant : retirer le bucket US des suppressions serveur et déployer, relancer le script, purger les orphelins ; après : retirer la cible `legacy`) | 2026-12-16 | Claude, accord de Yoss du 02/12 (irréversible) | 1.8 | Bucket absent de la console ; photos visibles dans l'app | ✅ 19/12 : 52 objets (tous présents en UE) et bucket supprimés ; aucune référence Firestore, aucune lecture ni écriture depuis le 02/11 |

## 2. Site web et mentions légales

| # | Action | Échéance | Qui | Prérequis | Contrôle | Statut |
|---|---|---|---|---|---|---|
| 2.1 | Téléphone de TESFA dans les mentions légales | 2026-11-08 | Yoss (fournir) / Claude (intégrer) | — | Plus de `[À COMPLÉTER]` téléphone dans `public/mentions-legales.html` | ✅ 2026-11-02 (+33 7 67 55 48 80) |
| 2.2 | **Adhérer à un médiateur de la consommation** (obligatoire pour vendre des abonnements) puis l'indiquer dans CGU + mentions | 2027-01-08 (reporté par Yoss le 02/12) | Yoss | — | Nom, adresse, site du médiateur dans `public/terms.html` et `public/mentions-legales.html` | ✅ 18/12 : CM2C (adhésion valable jusqu'au 18/12/2029), CGU et mentions remplies (PR #183) |
| 2.3 | Compléter les 4 cases jaunes de `privacy.html` : DPO (→ D2), sauvegardes (→ D1), région Sentry (→ D3), non-entraînement des IA (→ D5) | 2026-11-30 | Yoss (décisions) / Claude (intégration) | Section 5 | `grep -c 'class="todo"' public/*.html` → 0 | ✅ vérifié le 2026-11-19 : 0 case jaune dans `privacy.html` ; les 2 restantes (`terms.html:190`, `mentions-legales.html:86`) sont celles du médiateur (2.2) |
| 2.4 | Déployer le site : `firebase deploy --only hosting` | 2027-01-08 (reporté par Yoss le 02/12) | Claude | 2.1 à 2.3, 2.5 | https://suivibaby.com affiche la nouvelle version ; pages légales sans surlignage jaune | ✅ 18/12, puis redéployé le 19/12 (vidéo, captures, politique 2.4) ; CSS et JS revalidés à chaque visite (#184) |
| 2.5 | Refaire les captures du site avec la **1.0.6** (barre vocale + `+` en bas) : accueil, timeline, écran vocal (proposition à confirmer) ; thème clair, profil **Léo** sans photo ; remplacer `public/assets/img/screens/*.webp` ; aligner la démo animée du hero sur la barre livrée (phase 3 de `VOICE_BAR_REFONTE.md`) | 2026-11-15 | Claude (captures sur le Samsung branché, app du Store 1.0.6) | 1.4 | Les images du site montrent la barre vocale ; démo du hero cohérente avec l'app | ✅ 18–19/12 avec la 1.0.38 : 5 captures et vraie vidéo de la saisie vocale dans le haut de page (R17) |

## 3. Abonnements et RevenueCat

| # | Action | Échéance | Qui | Prérequis | Contrôle | Statut |
|---|---|---|---|---|---|---|
| 3.1 | Accès Premium promotionnel à vie pour `PTKG0fc5f6dhSEw8FAn0Bqiq6SJ3` dans RevenueCat (Firestore déjà Premium) | 2026-11-08 | Yoss | Client visible dans RevenueCat (ouvrir l'app connecté, ou accorder par App User ID) | L'écran Premium de ce compte affiche l'abonnement | ⏳ |
| 3.2 | Trancher l'offre **Famille** (limiter le partage Premium et réserver 5 comptes à Famille, ou fusionner Famille dans Premium) | 2026-11-30 | Yoss | — | Décision notée dans `docs/PREMIUM_OFFRE_CIBLE.md` | ✅ tranché le 2026-11-07 (Q7, S10.1) : offre Famille retirée, Premium seule offre payante ; confirmé par Yoss le 02/12 |
| 3.3 | Courbes OMS et statistiques avancées : les réserver à Premium, ou les retirer des avantages Premium | 2026-11-30 | Yoss (décision) / Claude | 3.2 | Paywall, site et code cohérents | ✅ tranché le 2026-11-07 (Q7, S10.1) : statistiques avancées et courbes OMS gratuites, retirées des avantages Premium (site aligné) ; confirmé par Yoss le 02/12 |
| 3.4 | Vérifier la configuration de l'achat « à vie » (RevenueCat + stores) et de l'essai gratuit | 2026-11-30 | Yoss | — | Produits présents et actifs dans les deux stores | 🔄 17/12 : produits créés dans App Store Connect et Play (mensuel, annuel avec essai de 14 j, à vie) et rattachés dans RevenueCat ; reste l'achat de test sur les deux téléphones |
| 3.5 | Tester « Restaurer mes achats » depuis un autre compte (achat sandbox) → message « abonnement lié à un autre compte » | à la 1.0.6 (test interne) | Yoss | 1.3 | Message affiché, abonnement resté sur le compte d'origine | ⏳ |
| 3.6 | CocoaPods en lecture seule depuis le 2026-12-02 : **rester sur `react-native-purchases` 10.x** (10.16.0 → PurchasesHybridCommon 19.17.0, déjà sur CocoaPods). Ne pas accepter la 11.x : elle dépend de PurchasesHybridCommon 20.x, absent de CocoaPods (issue purchases-hybrid-common #2088), donc le build iOS EAS casse. Passer en 11.x seulement avec SPM (expérimental en RN 0.88+, aperçu SPM d'Expo SDK 58) ou quand Expo fera de SPM le mode par défaut. À chaque mise à jour d'Expo SDK ou de RevenueCat, lire les notes de version (SPM / CocoaPods) | à chaque mise à jour d'Expo ou de RevenueCat ; au plus tard avec Xcode 27 (avril 2027) | Claude | — | Build iOS EAS vert après la montée de version, achat sandbox OK | ⏳ surveillance |

## 4. Données et conformité

| # | Action | Échéance | Qui | Prérequis | Contrôle | Statut |
|---|---|---|---|---|---|---|
| 4.1 | Vérifier que la suppression d'un **compte** efface les photos de ses enfants dans Storage (les deux buckets pendant la migration) | 2026-11-15 | Claude | — | Test sur un compte de test : plus aucun objet sous `children/{id}/` | ✅ corrigé et déployé le 2026-11-02 (`6ca9e03`) ; test sur un compte de test encore à faire |
| 4.2 | Enfants refusés par les règles (`Qd3RJtmHuafDAiUKgqQA`, `obhMXGzb8ooEcXdCbKID`) : vérifier s'il s'agit de suppressions en cours ou d'accès orphelins à nettoyer | 2026-11-15 | Claude | — | Plus d'avertissement « permission denied » au démarrage | ✅ 2026-11-02 : enfants inexistants, 2 entrées `user_child_access` orphelines supprimées (sauvegardées) |
| 4.3 | Désinstaller la version de développement `com.yoss7.samaye` du Samsung une fois les tests finis | fin des tests | Yoss | — | Seule l'app du Store reste installée | ⏳ |
| 4.4 | Vérifier le workflow « Deploy Cloud Functions » réparé : lancement manuel (`gh workflow run deploy-functions.yml`) — redéploie les 35 fonctions à l'identique | 2026-11-04 | Claude (feu vert Yoss) | — | Exécution verte dans GitHub Actions | ✅ 2026-11-02 : exécution verte de bout en bout au push `1a41925` (run 41400889208) — 35/35 fonctions mises à jour, dont les 7 planifiées |
| 4.5 | Passer `cleanupExpiredShareCodes` et `purgeDeletedChildren` en `europe-west1` (aujourd'hui `us-central1`, sans région explicite) pour que « fonctions serveur dans l'UE » soit exact | 2026-11-15 | Claude (feu vert Yoss) | — | `firebase functions:list` : plus aucune fonction en us-central1 hors miroirs (supprimés en 1.8) | ✅ vérifié le 2026-11-19 : `setGlobalOptions({ region: "europe-west1" })` (commit 2eee015) ; `firebase functions:list` → 46 fonctions en europe-west1, seules les deux miroirs (1.8) restent en us-central1 |

## 4 bis. Sécurité — audit ECC du 2026-11-02

| # | Action | Échéance | Qui | Dépend de | Contrôle | Statut |
|---|---|---|---|---|---|---|
| S1 | **Critique.** Règles Firestore : un membre pouvait se déclarer `owner` via une invitation ou un code de partage, réécrire une invitation (`childId`), un admin pouvait changer `ownerId` | immédiat | Claude | — | Tests de règles (`npm run test:rules`) : 126/126 | ✅ corrigé et déployé le 2026-11-02 |
| S2 | Contrôler en production qu'aucun accès `owner` ne diffère de `children.ownerId` (exploitation passée de S1) | 2026-11-04 | Claude (Yoss : `gcloud auth application-default login`) | S1 | Script d'audit en lecture seule : 0 suspect | ✅ 2026-11-02 : 6 accès owner, 1 seul ≠ `ownerId` (`LWZFCdDkjLymDv7I1E9O`, co-propriétaire ajouté par l'owner lui-même) → légitime |
| S3 | `functions/accessControl.js` (`canWriteEvents`) : le rôle n'est pas vérifié comme dans les règles | 2026-11-15 | Claude | — | Test unitaire viewer refusé | ✅ 2026-11-02 : `hasChildRole` strict pour le partage (`createShareInvitation`, quota de partage) ; un contributeur ne peut plus inviter. Écriture d'événements inchangée (`canWriteEvents`) ; déployé le 2026-11-02 |
| S4 | Activer App Check sur toutes les fonctions sauf `revokeDeviceToken`, `resolveReport` et `setAdminClaim` (`APPCHECK_ENFORCE=true`), sans Firestore ni Storage (décision de Yoss du 22/11) | Après la check-list de l'ADR 0002 (48 h d'observation ✅ le 24/11, Maestro suspendu ✅, répétition en production sur `parseVoiceCommand` ✅ le 24/11, suivi des refus ✅ ; jetons de débogage ✅ (aucun), examen des stores reporté avant la première soumission ✅ ; reste : 1.0.28 de durcissement installée, puis aucune CI en cours au moment de la PR d'activation #140) et un « go » | Claude (feu vert Yoss) | Check-list de l'ADR 0002 remplie | Appels sans jeton refusés, aucune hausse d'erreurs Sentry | ⏳ Enquête du 19/12 sur 56 appels Android sans jeton (17–18/12) : Play Integrity délivre un jeton mais l'échange App Check est refusé (403), car la config exige une version distribuée par Play (`minDeviceRecognitionLevel: NO_INTEGRITY`, pas de licence exigée). Deux sources : un `app-release.apk` compilé en local et installé par adb sur le Samsung le 18/12 (réinstallé depuis Play à 22 h, tout vérifié depuis), et les robots du rapport de pré-lancement Play (comptes créés par paires depuis `google-proxy-*.google.com` après chaque envoi). Aucun utilisateur réel touché. Après activation : builds locales seulement avec un jeton de débogage enregistré ; erreurs attendues dans le rapport de pré-lancement ; activer après l'approbation des stores |
| S5 | Invitations par e-mail : exiger un e-mail vérifié (`email_verified`) dans `acceptInvitationCF` et les règles | 2026-11-30 | Claude | décision sur la vérification à l'inscription | Compte non vérifié refusé | 🔄 fonctions faites (`assertVerifiedEmail` dans createShareInvitation, acceptInvitationCF, redeemShareCodeCF, roles ; commit 8c9ecc2). Reste la règle `invitations` (`firestore.rules:360`, TODO M2) : l'invité peut refuser sans e-mail vérifié, impact faible |
| S6 | Limitation de débit des fonctions non transactionnelle (contournable en parallèle) | 2026-11-30 | Claude | — | Test de charge simple | ✅ corrigé le 2026-11-02 (lecture + écriture du compteur dans une transaction) |
| S7 | Lancer les tests de règles dans le CI (`ci.yml`, émulateur) | 2026-11-15 | Claude | — | Job CI vert, échoue si une règle régresse | ✅ 2026-11-02 : job « Security rules tests (emulator) » vert sur GitHub (run 41407045523) |
| S8 | Premium coupé dès l'annulation au lieu de `expiresAt` ; ordre des événements du webhook RevenueCat non vérifié (`functions/index.js`) | 2026-11-15 | Claude | — | Tests du webhook | ✅ 2026-11-02 : Premium (voix, analyses) gardé jusqu'à `expiresAt` après annulation ou incident de paiement ; ordre des events basé sur `event_timestamp_ms` (`lastEventTimestampMs`) ; déployé le 2026-11-02 |
| S9 | Relecture ECC (2026-11-02) : index `user_child_access` falsifiable, bootstrap `ownerId` réutilisable pour se restaurer, propriétaire principal supprimable par un co-owner, codes de partage lisibles par un viewer et sans contrôle d'expiration, invitations créables en direct (contournait le quota) | immédiat | Claude | — | Tests de règles 133/133 | ✅ corrigé et déployé le 2026-11-02 |
| S10 | Changement de rôle : les droits d'écriture restaient en place (un viewer rétrogradé gardait `canWriteEvents`) | prochaine version de l'app | Claude | build 1.0.7 | Test `updateChildAccess` ; vérifier en prod les accès viewer avec `canWriteEvents: true` | 🔄 corrigé dans le code (`utils/permissions.ts`), à livrer en 1.0.7 ; audit prod du 2026-11-02 : 0 accès sur 10 avec des droits au-delà de son rôle |
| S11 | Webhook RevenueCat : types d'événements inconnus réécrivaient l'abonnement en « active » (tier possiblement free) ; remboursement gardait Premium ; période de grâce ignorée | avec le push | Claude | — | Tests webhook | ✅ déployé le 2026-11-02 (push `0969178`, 35/35 fonctions) |
| S12 | `createShareInvitation` résolvait l'invité via `users.email` (modifiable par chacun) → via Firebase Auth | avec le push | Claude | — | Test dédié | ✅ déployé le 2026-11-02 (push `0969178`) |
| S13 | Restes de la relecture : `acceptInvitationCF`/`redeemShareCodeCF` ne vérifient pas un enfant en suppression ; `findUserByEmail` lit encore `users.email` ; événements TRANSFER non gérés ; parrainage qui peut rétrograder un abonné Famille ; codes générés avec `Math.random` | 2026-11-30 | Claude | — | Tests dédiés | ✅ corrigé le 2026-11-02 : enfant en suppression et émetteur toujours owner/admin vérifiés à l'acceptation et au code ; `findUserByEmail` via Firebase Auth ; parrainage (plantage `exists()` + ne rétrograde plus un abonné payant) ; codes générés par `expo-crypto` (app, 1.0.7). TRANSFER : ne vient plus des restaurations/achats (« Keep with original App User ID » renvoie une erreur au lieu de transférer), mais d'autres sources restent possibles (doc RevenueCat muette) ; l'événement est aujourd'hui ignoré par le webhook (pas d'`app_user_id`) → à gérer (S14) |
| S14 | Webhook : gérer TRANSFER (`transferred_from` → free, `transferred_to` → tier des `entitlement_ids`) pour que les quotas serveur suivent un éventuel transfert | 2026-11-30 | Claude | — | Test webhook TRANSFER | ✅ vérifié le 2026-11-19 : `handleRevenueCatTransfer` (`functions/src/billing/revenuecat.js:107`, commit 8c9ecc2), tests `functions/__tests__/sprint4.test.js:436-526`. Pas de relecture via l'API REST RevenueCat (basse priorité) |
| D11 | **Décision** : le rôle « Contributeur » est décrit « Peut liker et commenter uniquement » (permissions par défaut de l'app), mais les invitations et codes de partage créent les contributeurs avec `canWriteEvents: true` | — | Yoss | — | — | ✅ tranché le 2026-11-02 (Yoss) : contributeur = likes et commentaires sur les photos uniquement, aucun événement ; les invitations et codes de partage n'accordent plus `canWriteEvents` (déployé le 2026-11-02, `0969178`) |

## 4 ter. Performance de l'écran Statistiques — audit ECC du 2026-11-04

Plan détaillé, user stories et mesures : [STATS_PERF_REFONTE.md](STATS_PERF_REFONTE.md). Branche `stats-review`.

| # | Action | Échéance | Qui | Dépend de | Contrôle | Statut |
|---|---|---|---|---|---|---|
| P0 | Sprint 0 — mesure de référence (jeu de 3 000 événements, profils sur le Samsung) | 2026-11-07 | Claude | — | Tableau « Mesures » rempli (avant) | ✅ 2026-11-05 : référence 28 ms de calcul par rendu, 21 rendus de l'écran, 3 graphiques montés (Node, 3 000 événements) |
| P1 | Sprint 1 — calculs des graphiques stables et rapides (memo, une passe, corrélation repas/sommeil) | 2026-11-10 | Claude | P0 | Tests d'agrégation verts, chiffres identiques | ✅ 2026-11-05 : 32 tests d'équivalence (Paris, UTC, São Paulo) |
| P2 | Sprint 2 — écran réactif (React.memo, onglet actif seul, état de chargement unique, sans délai de 300 ms) | 2026-11-13 | Claude | P1 | 1 graphique monté à l'ouverture, aucune tâche JS > 100 ms | ✅ 2026-11-05 : 1 graphique monté à l'ouverture, plus de délai de 300 ms ; revue ECC corrigée |
| P3 | Sprint 3 — requêtes bornées, semaines anciennes à la demande, PDF par requête ponctuelle | 2026-11-18 | Claude | P2 | Volume chargé indépendant de l'ancienneté, PDF identique | ✅ 2026-11-05 : 3 écouteurs sur 3 semaines (132 événements au lieu de 3 000) |
| P4 | Sprint 4 — cache affiché tout de suite, fusion optimiste allégée | 2026-11-21 | Claude | P3 | Ouverture sans spinner quand des données sont en cache | ✅ 2026-11-05 : cache affiché d'abord ; revue ECC corrigée (courses, hors ligne, PDF partiel) |
| P5 | Sprint 5 — nettoyage (logs, code mort `*ChartSkia.tsx`, gestes) et mesure finale | 2026-11-24 | Claude | P4 | Mesures « après » remplies, branche prête à fusionner | ✅ 2026-11-05 : nettoyage fait ; reste la mesure sur le Samsung et la fusion sur `main` |

## 4 quater. Audit complet ECC du 2026-11-05 — actions P0

Rapport complet (P0, P1, P2, feuille de route) : [AUDIT_COMPLET_2026-11.md](AUDIT_COMPLET_2026-11.md). Plan des 13 sprints : [PLAN_SPRINTS_AUDIT.md](PLAN_SPRINTS_AUDIT.md) (A1-A3 → S1, A6-A7 → S2, A4 → S3, A5 → S5).

| # | Action | Échéance | Qui | Dépend de | Contrôle | Statut |
|---|---|---|---|---|---|---|
| A1 | Webhook RevenueCat : marqueur anti-doublon dans la transaction (aucun paiement perdu sur erreur) | 2026-11-12 | Claude | — | Test : transaction en échec puis retry → abonnement appliqué | ✅ code vérifié le 2026-11-19 (marqueur `revenuecat_webhook_events/{eventId}` dans la transaction) |
| A2 | Parrainage : champs non modifiables par le client, usage tracé côté serveur, code serveur | 2026-11-12 | Claude | — | Tests de règles + test : 2ᵉ usage refusé même après effacement de `referredBy` | ✅ code vérifié le 2026-11-19 (`firestore.rules:695-701`, `functions/src/billing/referral.js`) |
| A3 | Une seule purge `purgeUserData` pour les deux parcours de suppression ; e-mail seulement après succès Auth ; photos avant événements | 2026-11-12 | Claude | — | Test qui compare les collections purgées | ✅ code vérifié le 2026-11-19 (`functions/src/deletion/purgeUser.js`) |
| A4 | Comptes Apple/Google : consentement santé bloquant + suppression de compte par ré-authentification fournisseur + révocation Apple | 2026-11-19 | Claude | — | Parcours testé avec un compte Google et un compte Apple | ✅ code vérifié le 2026-11-19 (commit fefaeb5, correctifs e11519b et df3ef13) : écran `app/(auth)/health-consent.tsx`, ré-auth `services/accountDeletionService.ts:206-240`, révocation Apple `functions/src/deletion/apple.js`. Reste : parcours testé avec un vrai compte Google et Apple ; vérifier que les secrets Apple ne sont pas factices (sinon révocation ignorée, `apple.js:43`) |
| A5 | Messages de santé : alerte fièvre selon l'âge à la saisie, « C'est normal », « meilleur endroit », fiche cododo | 2026-11-26 | Claude (code) / Yoss (relecture pédiatre) | relecture pédiatre | Textes validés et notés | 🔄 code fait (commits ae0b5a3, e94c2e6 : `utils/temperatureAlert.ts`, fiche cododo dans `data/tips_seed.json`). Reste la relecture pédiatre (= 5.7 de PLAN_SPRINTS_AUDIT) et vérifier que les conseils sont poussés en prod (`compareTipsWithSeed.mjs`) |
| A6 | Sentry en production : filtrage des données de santé, DSN EAS, source maps, release/dist | 2026-11-12 | Claude / Yoss (DSN) | D3 | Événement de test reçu, sans donnée de santé | 🔄 DSN (UE) et jeton dans EAS, source maps activées (PR #14) ; événement de test à la prochaine version |
| A7 | Sauvegardes Firestore + protection contre la suppression + alertes serveur et budget | 2026-11-19 | Yoss (gcloud) / Claude | D1 | Sauvegarde visible, restauration testée, alerte de test reçue | 🔄 Sauvegardes 7 j / 30 j, protection, 3 alertes e-mail, budget 25 €/mois en place ; test de restauration après la 1ʳᵉ sauvegarde |

## 4 quinquies. Pistes produit validées (avancées le 11/12)

| # | Action | Échéance | Qui | Dépend de | Contrôle | Statut |
|---|---|---|---|---|---|---|
| P1 | 🔄 avancé par Yoss le 11/12 (rang 2 de l'ordre de travail) — Accueil : bloc « En cours » en haut, qui regroupe toutes les sessions actives (tétée, sieste, balade) et n'apparaît que s'il y en a une ; les cartes Sommeil et Balade du bas restent les boutons de démarrage. Avis ECC (UX et architecture, 2026-11-17) : ne pas le faire avant la MEP ; un composant partagé `ActiveSessionCard`, à faire avec le découpage Sommeil / Hygiène des formulaires ; annoncer l'apparition du bloc aux lecteurs d'écran | après RevenueCat | Claude | — | Une tétée et une sieste en cours apparaissent côte à côte en haut ; rien quand aucune session ; lecteur d'écran annonce le bloc | ⏳ |
| P2 | avancé par Yoss le 11/12 (rang 3) — Petit widget iPhone : reconnaître le ■ touché (boutons interactifs iOS 17+, patch natif d'expo-widgets : intent qui ouvre l'app avec le bon lien). Aujourd'hui l'app demande « Arrêter quelle session ? » | après P1 | Claude | — | Prototype iOS 18 sur appareil, puis iOS 17 | ⏳ |

## 5. Décisions en attente (questions détaillées)

> Chaque question indique le contexte, ce qui a été **vérifié** dans le projet
> (date de la vérification), les options, la recommandation et la réponse
> attendue. Répondre directement dans la conversation (« D1 : oui », etc.) ;
> la décision est ensuite reportée ici et dans l'action liée.

### D1 — Sauvegardes de la base de données ⚠️ prioritaire

- **Contexte.** La politique de confidentialité doit indiquer une durée de
  conservation des sauvegardes (case jaune « Sauvegardes » de `privacy.html`).
  Surtout, l'app conserve l'historique de santé des enfants : une perte serait
  définitive.
- **Constat (vérifié le 2026-11-02 par l'API Firestore / Storage).**
  - Firestore `(default)`, région eur3 : **aucune planification de sauvegarde,
    aucune sauvegarde existante**.
  - Récupération à un instant donné (PITR) : **désactivée** ; seules les versions
    de la dernière heure sont conservées (réglage par défaut).
  - Protection contre la suppression de la base : **désactivée**.
  - Storage (deux buckets) : corbeille (« soft delete ») de **7 jours** ; pas de
    versions d'objets.
- **Options.**
  1. Sauvegarde **quotidienne** conservée **7 jours** + protection contre la
     suppression. Coût : faible au volume actuel (facturation au stockage des
     sauvegardes). *Recommandé.*
  2. Sauvegarde quotidienne 7 jours + **hebdomadaire 30 jours** : plus de marge
     pour découvrir un problème tard ; coût un peu plus élevé ; texte RGPD
     « jusqu'à 30 jours ».
  3. Activer en plus le **PITR** (retour à n'importe quelle minute des 7 derniers
     jours) : le plus sûr, coût plus élevé.
  4. Ne rien activer : texte « aucune sauvegarde de la base ; les fichiers
     supprimés restent récupérables 7 jours » — risque de perte totale assumé.
- **Recommandation.** Option 1 (ou 2), protection contre la suppression dans
  tous les cas. Texte associé : « Sauvegardes : 7 jours glissants, puis
  effacement définitif ; fichiers supprimés récupérables 7 jours ».
- **Réponse attendue.** « D1 : option 1 » (ou 2, 3, 4). Claude active la
  planification (`gcloud firestore backups schedules create` ou API) et la
  protection, puis remplit la case jaune.

### D2 — Délégué à la protection des données (DPO)

- **Contexte.** Case jaune « Délégué à la protection des données » de
  `privacy.html`. Le RGPD (art. 37) impose un DPO quand l'activité principale
  consiste à traiter des données de santé **à grande échelle**.
- **Constat.** Petite base d'utilisateurs aujourd'hui ; données de santé
  d'enfants = catégorie sensible ; un contact dédié existe déjà
  (privacy@suivibaby.com).
- **Options.**
  1. « **Non désigné à ce jour** ; pour toute question : privacy@suivibaby.com ».
     *Recommandé à ce stade*, à revoir quand le nombre de familles augmente.
  2. Désigner un DPO interne (toi), déclaré à la CNIL.
  3. DPO externe mutualisé (prestataire, abonnement mensuel).
- **Réponse attendue.** « D2 : option 1 » (ou 2 avec le nom, ou 3 avec le
  prestataire).

### D3 — Sentry : région et fonctionnement en production

- **Contexte.** Case jaune « Sentry » de `privacy.html` (États-Unis ou UE) ; et
  savoir si le suivi des erreurs fonctionne réellement.
- **Constat (2026-11-02).** L'app lit `EXPO_PUBLIC_SENTRY_DSN`
  (`app/_layout.tsx`). Cette variable n'est ni dans le dépôt ni dans les
  variables EAS visibles ; le `.env` local est exclu des builds par
  `.easignore`. **Risque : Sentry ne reçoit rien en production** (DSN vide).
  Lecture des secrets bloquée par le garde-fou : à vérifier par toi.
- **À vérifier dans Sentry.**
  1. Des événements de la version **1.0.6** arrivent-ils (Issues / Releases) ?
  2. Région de l'organisation : Settings → Organization → **Data Storage
     Location** (US ou EU / Germany ; l'adresse DSN contient `ingest.de.sentry.io`
     pour l'UE).
- **Si rien n'arrive.** Ajouter le DSN dans les variables EAS (environnement
  production) et dans le build Android local, puis nouveau build.
- **Réponse attendue.** « D3 : région US/EU ; événements 1.0.6 oui/non ».

### D4 — Transcription vocale (AssemblyAI) en Europe

- **Contexte.** Aujourd'hui la commande vocale envoie l'audio au point d'accès
  américain `api.assemblyai.com` (constaté dans `functions/index.js`) ; la
  politique déclare donc AssemblyAI aux États-Unis.
- **Option.** AssemblyAI propose un point d'accès **européen**
  (`api.eu.assemblyai.com`). La bascule mettrait la transcription dans l'UE ; il
  ne resterait qu'Anthropic (interprétation du texte) aux États-Unis.
- **À vérifier.** Que ton compte AssemblyAI a accès à la région UE (et si une
  clé API distincte est nécessaire), et que les modèles utilisés y sont
  disponibles.
- **Recommandation.** Étudier puis basculer : changement limité aux Cloud
  Functions de transcription (URL + éventuellement clé), test, déploiement,
  mise à jour de la politique.
- **Réponse attendue.** « D4 : étudie » ou « D4 : non ».

### D5 — Non-utilisation des données pour entraîner les IA

- **Contexte.** Case jaune de `privacy.html` : la politique affirme que les
  prestataires d'IA n'utilisent pas les données pour entraîner leurs modèles,
  à confirmer.
- **À vérifier.**
  - **Anthropic** : conditions commerciales de l'API — par défaut, les données
    envoyées par l'API ne servent pas à l'entraînement (à confirmer sur ton
    compte / contrat, et l'éventuelle rétention de sécurité de 30 jours).
  - **AssemblyAI** : réglages du compte et conditions (option d'opt-out de
    l'amélioration des modèles, durée de rétention des transcriptions ;
    l'app supprime déjà la transcription après traitement).
- **Réponse attendue.** « D5 : Anthropic ok, AssemblyAI ok/opt-out activé » —
  Claude adapte alors le texte (ou le nuance si un point n'est pas garanti).

### D6 — Médiateur de la consommation (→ action 2.2)

- **Obligation.** Code de la consommation, art. L.612-1 : médiation gratuite
  pour le consommateur ; coordonnées à afficher (CGU, mentions légales) ;
  amende jusqu'à 15 000 € pour une société (art. L.641-1).
- **Comment.** Choisir un médiateur référencé par la CECMC (liste sur
  economie.gouv.fr), adhérer (abonnement annuel, parfois coût par dossier),
  transmettre nom + adresse + site.
- **Exemples généralistes avec saisine en ligne.** CM2C, MEDICYS, CNPM
  Médiation Consommation, Médiation Net Consommateurs.
- **Réponse attendue.** Nom, adresse postale et site du médiateur choisi.

### D7 — Offre Famille (→ action 3.2)

- **Constat.** Côté serveur, Famille donne exactement les mêmes droits que
  Premium (partage illimité pour les deux ; la limite « 5 comptes » n'est
  appliquée nulle part — `functions/index.js`, `FREE_MAX_SHARED_USERS`).
- **Options.** (a) Limiter le partage Premium (ex. 3 personnes) et réserver
  5 comptes à Famille, appliqué côté serveur ; (b) fusionner Famille dans
  Premium et retirer l'offre.
- **Réponse attendue.** « D7 : a » (avec la limite Premium souhaitée) ou « D7 : b ».

### D8 — Courbes OMS et statistiques avancées (→ action 3.3)

- **Constat.** Présentées comme Premium (paywall, site) mais accessibles à tous
  dans le code.
- **Options.** (a) Les réserver réellement à Premium (gating dans l'app) ;
  (b) les laisser gratuites et les retirer des avantages Premium affichés.
- **Réponse attendue.** « D8 : a » ou « D8 : b ».

### D9 — Fonctions planifiées en `us-central1` (→ action 4.5)

- **Constat.** `cleanupExpiredShareCodes` et `purgeDeletedChildren` tournent en
  `us-central1` (pas de région explicite) alors que la politique dit « fonctions
  serveur dans l'UE ».
- **Proposition.** Ajouter `region: "europe-west1"`, déployer (Firebase
  supprime l'ancienne fonction américaine et crée la nouvelle ; tâche de
  nettoyage, sans impact utilisateur).
- **Réponse attendue.** « D9 : go ».

### D10 — Vérification finale du workflow de déploiement (→ action 4.4) ✅ réglé

- **Résolu le 2026-11-02.** Le push `1a41925` a déclenché le workflow, vert de
  bout en bout (35/35 fonctions, Cloud Scheduler compris). Plus rien à lancer.


- **Constat.** Le CI déploie désormais les fonctions ; le rôle Cloud Scheduler
  manquant a été ajouté. Il reste à constater une exécution verte de bout en bout.
- **Action.** Lancer `gh workflow run deploy-functions.yml --ref main`
  (redéploie les 35 fonctions à l'identique) — bloqué pour Claude par le
  garde-fou : à lancer par toi (`! gh workflow run …`), Claude surveille.
- **Réponse attendue.** Lancer la commande, ou « D10 : plus tard ».

## Historique

| Date | Action |
|---|---|
| 2026-11-01 | Bucket UE créé ; règles Storage et 7 fonctions déployées ; 52 photos copiées ; 28 URL réécrites ; miroir testé |
| 2026-11-01 | Comptes `PcpPyt8mWHRxAQDt8Xgmfux65bB2` (RevenueCat + Firestore) et `PTKG0fc5f6dhSEw8FAn0Bqiq6SJ3` (Firestore) passés Premium |
| 2026-11-01 | RevenueCat : comportement de restauration réglé sur « Keep with original App User ID » |
| 2026-11-01 | Branche `feat/voice-bar-refonte` fusionnée sur `main` (CI verte) ; workflow de déploiement des fonctions réparé (en échec depuis mai 2026) |
| 2026-11-01 | Version 1.0.6 : builds EAS de production lancés — Android `0b6308c0-1c82-4bf4-bfde-cbbeddcf32cd`, iOS `058dd2a8-25e3-4580-9aab-806929c3331a` |
| 2026-11-01 | Builds 27/8 en échec (yarn.lock parasite, fichier Firebase iOS absent, cache d'autolinking local, apostrophes de la CSP dans firebase.json) — corrigés ; iOS 1.0.6 build 28 terminé (`af2a1170-4111-4b04-b175-5bcc3a4141ff`) |
| 2026-11-01 | iOS build 28 envoyé sur App Store Connect (`eas submit`) ; Android `.aab` versionCode 9 compilé en local, signature vérifiée (SHA-1 AB:65:66:08…) |
| 2026-11-02 | 1.0.6 : iOS build 28 dans TestFlight ; Android en analyse chez Google. Contrôle photos US→UE : 0 à copier. 4.2 réglé ; 4.1 corrigé dans le code |
| 2026-11-02 | **1.0.6 en ligne sur les deux stores.** Début de la période de transition (1.6 : imposer la 1.0.6 vers le 2026-12-15, selon l'adoption) |
| 2026-11-02 | `app_config/latest_version` : latestVersion 1.0.6 (invitation à mettre à jour), minVersion 1.0.0, lien App Store corrigé (id6773195663) |
| 2026-11-02 | **Mise à jour forcée** : minVersion 1.0.6 (écrit à 05:42 UTC). Calendrier avancé : 1.7 au 9 nov., 1.8 au 2 déc., 1.9 au 16 déc. |
| 2026-11-02 | Vérifications : aucune sauvegarde Firestore (PITR et protection désactivés), corbeille Storage 7 j, AssemblyAI en US, DSN Sentry introuvable dans les builds → questions D1 à D10 (section 5) |
| 2026-12-07 | 1.0.30 et 1.0.31 : calendrier des examens (R7), rapport offert 3 fois en 7 jours, rappels d'examens pour tous les enfants |
| 2026-12-08 | 1.0.32 : PDF du rapport marqué SuiviBaby ; mesure « rapport → essai » (O3) instrumentée côté serveur |
| 2026-12-09 | 1.0.33 : lignes du journal qui disparaissaient ; kit de recrutement des parents testeurs |
| 2026-12-10 | 1.0.34 (iOS build 67 TestFlight, Android 47 en Alpha) : rappels qui partaient à une mauvaise heure (#167), valeurs proposées pour les solides et le sommeil (#168). 12 testeurs Android atteints vers 11 h (fin des 14 jours vers le 24/12) |
| 2026-12-11 | Ordre de travail de Yoss : RevenueCat, puis P1 avec le découpage Sommeil / Hygiène, puis P2 ; expertise prix relancée |
| 2026-12-17 | Abonnements : produits et prix créés dans App Store Connect et Play ; RevenueCat branché (apps, produits, offre `default`) ; grille du board prix v2 ratifiée (4,99 €/mois, 29,99 €/an avec 14 j d'essai, 69,99 € à vie) ; CocoaPods : rester sur `react-native-purchases` 10.x (#171) |
| 2026-12-17 | 1.0.35 : clés RevenueCat de production et nouveaux prix (#173), CGV v2.2 (#174), paywall « confiance » (#175), rappel J-3 avant la fin de l'essai (#176), page et fonction de rétractation (#177) |
| 2026-12-18 | 1.0.36 et 1.0.37 : période Android lue dans le forfait de base (#179), achats faits sous un identifiant RevenueCat anonyme (#180), achat « À vie » protégé d'un abonnement en cours (#182), parcours « À vie » centré sur la rétractation (#185) |
| 2026-12-18 | Médiateur CM2C dans les CGU et les mentions (#183) ; site déployé (politique 2.3, offre « À vie », #186) ; envoi du formulaire /retractation testé (RET-20261218-E2C2FU, accusé reçu) |
| 2026-12-18 | 1.0.38 (iOS build 71 sur TestFlight, Android versionCode 52 en tests internes) : fenêtre de confirmation vocale en cellules, comme le journal (#189) ; captures du site à jour (#188, #191) |
| 2026-12-19 | Site : vraie vidéo de l'app dans le haut de page en HD (#192, #193), inclinaison au survol (#194), agrandissement des captures (#195, #196) |
| 2026-12-19 | **Bucket US supprimé (1.9)** : suppressions serveur sur le bucket UE seul (#197, fonctions déployées), 0 objet à copier, aucune référence dans Firestore, aucune lecture ni écriture sur 14 jours ; 52 objets puis le bucket supprimés sur confirmation de Yoss ; cible `legacy` retirée, politique 2.4 en ligne (#198) |
| 2026-12-19 | App Check Android : appels sans jeton des 17–18/12 expliqués (APK local installé par adb, robots du rapport de pré-lancement Play) ; plus aucun refus depuis le 19/12 vers 01 h ; commande vocale vérifiée après le déploiement (Android et iPhone, App Check valide) |
| 2026-12-19 | Règles Firestore déployées : retrait des règles de transition ≤ 1.0.9 (#154) et invitations par e-mail vérifié (#128). Décision de Yoss : les anciennes versions ne sont plus prises en charge ; la version minimale sera relevée à la sortie publique. Dépendances #199, #200, #201 fusionnées, #66 fermée. Journaux App Check : appels Android sans jeton les 17–18/12 (51 le 18/12), plus le 19/12 avec la 1.0.38 ; cause non établie, à comprendre avant #140 |
| 2026-12-19 | Dépendances : #152 (fonctions) et #82 (expo-github-action v9) fusionnées et déployées ; #65 (ESLint 10) fermée. Formulaire /retractation testé sur le Samsung (RET-20261219-2DMEFG, accusé reçu dans suivibaby.dev) |
