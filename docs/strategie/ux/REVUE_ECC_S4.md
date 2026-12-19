# Revue ECC notée (S4) : du 18/11 au 04/12/2026

Date : 04/12/2026. Faite sur `main` à jour (`337cb41`). Elle couvre les 30 PR fusionnées depuis la dernière revue notée (#117 à #149) : App Check, révocation des jetons d'appareil, plafonds du direct, rapport pour le pédiatre, calendrier des examens, rappels sans prénom. Il y a 11 volets, chacun confié à un agent ECC en lecture seule. J'ai vérifié dans le code chaque constat retenu ci-dessous.

## Notes

| Volet | Agent ECC | Note |
|---|---|---|
| Sécurité côté téléphone et App Check | `security-reviewer` | 16 |
| Sécurité serveur, règles et quotas | `security-reviewer` | 16 |
| Natif, configuration et release | `code-reviewer` | 16 |
| Rapport pour le pédiatre et export | `typescript-reviewer` | 15,5 |
| Calendrier des examens et rappels | `typescript-reviewer` | 15 |
| Écrans et hooks | `react-reviewer` | 15 |
| Services de l'app | `typescript-reviewer` | 15 |
| Performance | `performance-optimizer` | 15 |
| Accessibilité | `a11y-architect` | 14 |
| Erreurs silencieuses | `silent-failure-hunter` | 14 |
| Données de santé et RGPD | `healthcare-reviewer` | 14 |
| **Moyenne** | | **15,0** |

La moyenne était de 16,6 le 18/11, mais elle portait sur le widget seul, après deux passes de correction. Le périmètre est ici plus large (serveur, App Check, deux nouvelles fonctions). Les notes sont celles d'avant correction. **Un P0**, en accessibilité.

## P0

| # | Volet | Constat (vérifié) | Correction |
|---|---|---|---|
| 1 | Accessibilité | `app/settings/pediatric-report.tsx:334` : le résumé prévu pour le lecteur d'écran porte `accessibilityLabel="Résumé du rapport"`, qui remplace la lecture des lignes. Avec VoiceOver ou TalkBack, on n'entend jamais les chiffres du rapport, alors que ce bloc remplace l'aperçu PDF. | Retirer le libellé et garder `accessible`, pour que les lignes soient lues ensemble. |

## P1 (vérifiés)

| # | Volet | Constat | Correction |
|---|---|---|---|
| 2 | Rapport | `usePediatricReport.ts` et `tempShareService.ts` : `shareAsync` se résout aussi quand on ferme la feuille sans partager. Le hook efface alors l'identifiant de la demande, et un parent gratuit qui relance tombe sur le paywall alors que son rapport offert n'a jamais été livré. | Garder l'identifiant après un partage, puisque le serveur borne déjà les relances à 7 jours et 5 fois. |
| 3 | Écrans, calendrier | `app/_layout.tsx` : un toucher de notification qui lance l'app à froid n'est pas lu (pas de `getLastNotificationResponseAsync`). Il arrive aussi avant le chargement des enfants, donc la bascule vers le bon enfant n'a pas lieu. Depuis E6, le prénom n'est plus là pour le signaler. | Lire la dernière réponse au montage, garder le `childId` en attente et l'appliquer une fois les enfants chargés. |
| 4 | Santé et RGPD | `app/(drawer)/settings.tsx:271` : retirer le consentement vide le widget, mais laisse les rappels locaux et le rappel d'examen planifiés. | Appeler `cancelAllReminders()` et `cancelAllExamReminders()` au retrait. |
| 5 | Santé et RGPD | Textes de transparence (politique en ligne, page Confidentialité, écran de consentement, registre). Ils annoncent encore le prénom dans les notifications. Ils ne décrivent ni les dates d'examens, ni le rapport PDF, ni la révocation des jetons. | Mise à jour par Yoss. Le traitement diminue, donc pas de nouveau consentement pour le prénom. |
| 6 | Sécurité serveur | `deviceToken.js:68` : le plafond global (120/min) est décompté avant toute preuve. Un script anonyme peut le saturer et bloquer les révocations légitimes (R22). | Ne décompter le plafond global qu'après vérification du document, ou le relever avec `maxInstances` inchangé. |
| 7 | Écrans | `usePediatricReport.ts:161` : `refreshStatus` n'a pas de garde sur l'enfant courant. Une réponse lente pour A, arrivée après celle de B, efface le statut de B. | Comparer avec un ref de l'enfant courant avant d'écrire. |
| 8 | Écrans, erreurs | `useExams.ts` : l'erreur d'abonnement n'est jamais remise à zéro. Une coupure passagère masque la carte d'accueil et coupe le rappel jusqu'au remontage. | `setError(null)` à la réception de données. |
| 9 | Erreurs silencieuses | `syncExamReminder(...).catch(() => {})` et `pruneExamReminders` : un échec de planification n'est pas tracé. | `captureServiceError`, en ignorant les refus d'autorisation. |
| 10 | Services | `pushTokenService.ts` (`flushTokenRevocation`) : une seule clé d'attente. Une révocation B mise en file pendant le vidage de A est effacée par la réussite de A. | Ne supprimer la clé que si son contenu n'a pas changé. Sinon, relancer. |
| 11 | Services | `eventsService.ts:262, 535, 553` : mise en file hors ligne sans `expectedUid`, contrairement aux autres appels. | Capturer l'uid au début et le passer. |
| 12 | Natif | `build-android.sh` : aucune vérification du `.aab` après le build (drapeau App Check Android, `uses-feature` facultatifs), contrairement à iOS. | Lire le manifeste et la configuration du bundle, et échouer s'ils manquent. Nécessaire avant d'imposer App Check. |
| ~~13~~ | Calendrier | **Écarté après vérification** : `target.at` est calculé à 10 h, heure locale, du jour du rappel. Le délai en secondes tombe donc au bon instant, même avec un changement d'heure entre-temps. | — |
| 14 | Performance | `reminders.js:111` : la fiche enfant et l'accès sont relus par utilisateur et par enfant (N+1). `exportCollector.ts:256` relit toutes les mesures de croissance à chaque rapport. | Lire chaque fiche une fois par passage. Borner la lecture de croissance. |
| 15 | Accessibilité | `exams.tsx` : « Annuler », « Enregistrer », « Masquer » et « Réafficher » ne nomment pas l'examen. Le focus n'est pas déplacé à l'ouverture du sélecteur de date. | Ajouter le nom de l'examen au libellé, et `setAccessibilityFocus`. |
| 16 | Erreurs silencieuses | Refus App Check tracés seulement en `console.warn`. Aucune métrique ni alerte versionnée. | Créer la métrique `app_check_unverified` avec alerte avant d'imposer App Check. |

## P2 retenus (à faire au fil de l'eau)

- Hacher l'IP utilisée comme identifiant dans `rate_limits` (révocation).
- Supprimer le PDF resté à la racine du cache quand son déplacement échoue (`tempShareService.ts:96`).
- Ajouter un plafond de débit sur `startPediatricReport`.
- Recalculer le calendrier des examens à minuit quand l'app reste ouverte (`useExams`).
- Permettre de noter un examen fait en avance (statut « à venir »).
- Lecture des examens ouverte aux proches alors que l'export la réserve aux parents : choisir et l'écrire dans l'AIPD.
- Corriger le commentaire « 24 h » de `usePediatricReport.ts` (le délai réel est de 7 jours).
- Donner une échéance à la suspension de Maestro.

## Points forts relevés

- Quota du rapport transactionnel et idempotent, plafonné par compte, rôle Parent vérifié, relances bornées.
- App Check :
  - liste d'exceptions codée en dur et auditée ;
  - fournisseurs de production corrects ;
  - jeton de débogage limité au développement ;
  - garde-fou iOS en deux temps (préflight, puis vérification de l'IPA signée).
- Règles `exams` strictes. Suppression et anonymisation complètes.
- Aucun prénom sur l'écran verrouillé. Aucun vocabulaire alarmant.
- File hors ligne :
  - erreurs transitoires et définitives distinguées ;
  - reports App Check bornés ;
  - garde de compte (`expectedUid`) sur la plupart des chemins.

## Suite proposée

1. **Une PR de correction avant la 1.0.30** : P0 1 et P1 2, 3, 4, 7, 8, 9, 10, 11, 15 (branche `fix/revue-s4`). Ces points sont tous côté app et peu risqués.
2. **Avant d'imposer App Check** (PR #140) : P1 12 et 16.
3. **Serveur** : P1 6 et 14, dans une PR fonctions séparée.
4. **Yoss** : P1 5 (textes de transparence et registre).

Objectif : 16/20 et plus aucun P0 après la PR 1.

## Revue en profondeur (06/12, après #150 et #153)

Mêmes 11 volets, sur la branche de la PR #153 (= `main` + corrections de la recette). Chaque agent a d'abord vérifié que les corrections S4 tenaient, puis cherché plus loin. J'ai vérifié dans le code chaque constat retenu. **Moyenne : 15,6/20** (15,0 avant), **aucun P0**.

| Volet | 04/12 | 06/12 |
|---|---|---|
| Rapport et export | 15,5 | 16 |
| Calendrier des examens | 15 | 16 |
| Écrans et hooks | 15 | 16 |
| Services | 15 | 16 |
| Sécurité téléphone | 16 | 16 |
| Erreurs silencieuses | 14 | 16 |
| Accessibilité | 14 | 16 |
| Santé et RGPD | 14 | 15,5 |
| Natif et configuration | 16 | 15 |
| Performance | 15 | 15 |
| Sécurité serveur | 16 | 14 |

Les corrections S4 tiennent toutes : P0 1, P1 2, 3, 4, 7, 8, 9, 10, 11 et 15 (le focus n'est qu'annoncé, il n'est pas déplacé). Les trois baisses (sécurité serveur, natif, performance) viennent de points **reportés par décision** et toujours ouverts : P1 6, 12, 14 et 16. Ce ne sont pas des régressions.

### P1 retenus (vérifiés)

| # | Volet | Constat | Correction |
|---|---|---|---|
| 17 | Sécurité téléphone | `_layout.tsx` et `notificationTapStore.ts` : le toucher est consommé avant de résoudre l'enfant. Si l'enfant n'est pas encore dans la liste (resynchronisation, partage reçu après coup), la notification est perdue. | Ne marquer le toucher appliqué qu'une fois l'enfant trouvé. Sinon, le remettre en attente jusqu'au prochain changement de la liste, avec un délai maximal. |
| 18 | Santé et RGPD | Consentement retiré **sur un autre téléphone** : au démarrage suivant, `boot.tsx:313` renvoie vers l'écran de consentement sans annuler les rappels locaux de suivi et d'examen de ce téléphone. Ils sonnent toujours. | Annuler les deux types de rappels avant la redirection. Plus tard : écouter `healthDataConsent` pour réagir sans attendre un redémarrage. |
| 19 | Calendrier | Le rappel d'examen n'est synchronisé que pour l'enfant affiché. Celui d'un autre enfant peut sonner pour un examen déjà noté ailleurs. | Resynchroniser tous les enfants dont on est Parent au lancement et au changement de réglage. |
| 20 | Accessibilité | `notifications.tsx` : l'interrupteur « Rappel des examens » n'est annoncé que par son titre. La description (« 3 jours avant… sans le prénom ») n'est pas lue, et l'indice générique répète le rôle. Le même défaut existe sur les autres réglages. | Passer la description en `accessibilityHint`. |
| 21 | Rapport | Le rapport offert peut être recréé jusqu'à 5 fois en 7 jours avec la même demande, même après un partage réussi (compromis de #150). Ce n'est écrit ni dans le cadrage ni dans l'AIPD. | L'écrire (décision de Yoss). |
| 6, 12, 14, 16 | — | Toujours ouverts par décision : plafond de révocation, vérification du `.aab`, lectures en double et croissance non bornée, métrique des refus App Check. | 12 et 16 avant d'imposer App Check. 6 avant le 07/01. 14 après la mesure du coût. |

**Corrigés dans la PR #153** : P1 17, 18 et 20.

**Écarté après vérification** : « ajout et modification non optimistes sans repli en file » (volet services). Ces fonctions ne sont plus appelées nulle part.

### P2 notables

Le PDF reste à la racine du cache si son déplacement échoue (toujours ouvert). `cancelExamReminder` et `pruneExamReminders` ignorent encore les erreurs en silence. Le libellé de « Voir les examens » (carte d'accueil) et celui de « Calendrier des examens » (Croissance) ne contiennent pas le texte visible (WCAG 2.5.3). Le retrait du consentement ne purge pas les exports du cache. Le consentement serveur accepte toute version (choix documenté, à revoir avec la règle de transition 1.0). Plus les P2 S4 encore ouverts (recalcul à minuit, examen fait en avance, Maestro).

## Revue du 08/12 (après #155 à #159)

Elle porte sur les travaux fusionnés depuis le 06/12 : préalables App Check, recréations du rapport, rappels de tous les enfants, plafond de révocation et release 1.0.31. Il y a 11 volets ECC, dont deux nouveaux (tests, architecture) à la place de l'accessibilité et des services, que ces PR ne touchaient pas. Les 3 lentilles du board ont aussi été consultées. J'ai vérifié dans le code chaque constat retenu. **Moyenne ECC : 15,2/20**, **aucun P0**. **Board : 5,3/10**, 3 votes « financer si ».

| Volet | Note |
|---|---|
| Santé et RGPD | 16,5 |
| Écrans et hooks | 16 |
| Calendrier et rappels | 16 |
| Rapport et quotas | 16 |
| Sécurité téléphone et App Check | 15 |
| Performance et coût | 15 |
| Natif et release | 15 |
| Architecture | 15 |
| Sécurité serveur | 14,5 |
| Erreurs silencieuses | 14,5 |
| Tests | 14 |

### P1 retenus (vérifiés)

| # | Constat | Correction |
|---|---|---|
| 22 | Révocation : le plafond par instance (300/min) se remplit aussi sans preuve. Un flot anonyme refuse les vraies révocations, ce que l'app rattrape pendant 30 jours. Les refus `rate_limited` n'ont ni métrique ni alerte, et le commentaire « ne se remplit pas à bas coût » est trop fort. | Métrique et alerte `revoke_rate_limited`, commentaire corrigé, compromis écrit dans l'ADR 0002 (borne de coût d'abord). |
| 23 | Recréations : une demande inconnue consomme une recréation **sans enregistrer son identifiant**. Un nouvel essai avec le même identifiant (réponse réseau perdue) en consomme une autre, et 3 essais suffisent à épuiser les recréations sans PDF livré. | Enregistrer l'identifiant comme alias de la dernière demande. |
| 24 | `cancelExamReminder` et `pruneExamReminders` ignorent encore les erreurs (reste du P1 9). L'enfant est alors marqué « fait » même si l'annulation a échoué. | Propager l'erreur et ne marquer « fait » qu'en cas de succès. |
| 25 | Rappels des autres enfants : la clé « déjà fait » ignore l'autorisation des notifications. Si l'autorisation est accordée depuis la carte, les rappels des autres enfants n'arrivent qu'au lancement suivant. | Ajouter l'autorisation à la clé, ou vider la mémoire quand elle change. |
| 26 | Les scripts de supervision ne mettent jamais à jour un objet existant : le dépôt et la production peuvent diverger sans le dire. | Mettre à jour quand l'objet existe, et tenir un inventaire unique des métriques. |
| 27 | Outillage de release (`verify-aab.sh`, `aab-features.py`, `build-android.sh`) dans `.claude/`, non versionné : un nettoyage supprime le garde-fou présenté comme acquis. | Le déplacer dans `scripts/release/` (sans clé ni journal). |
| 28 | Tests : le plafond par instance n'est testé qu'en unitaire (pas dans `revokeDeviceTokenCore`), et le texte du compteur n'est pas testé. | Ajouter ces tests et remettre la fenêtre à zéro dans `beforeEach`. |

### P2 notables
- IP hachée sans sel : c'est une pseudonymisation, à écrire dans le registre, ou à remplacer par un HMAC avec un secret.
- `REPLAY_EXPIRED_NOTICE` parle de « délai dépassé » même quand ce sont les recréations qui sont épuisées.
- « 3 fois » est écrit en dur dans l'app.
- Les erreurs hors ligne sont tracées dans Sentry (bruit).
- Un refus d'accès en cours de route n'annule pas le rappel.
- La règle du rappel est écrite deux fois (carte et hook) : à consolider en une seule fonction avant le 07/01.
- `modules/widget-push/android/.gradle/` n'est pas ignoré par git.

### Board (5 / 5 / 6 sur 10, « financer si »)
Les 3 lentilles jugent juste le calendrier des examens. Elles notent que le gel a été tenu et que l'arbitrage sur les solides s'appuie sur une mesure. Elles reprochent que la semaine ait surtout servi la qualité et la sécurité. **Ce qui manque le plus : la distribution et la preuve.** Rien n'a encore avancé sur la mesure O3, les testeurs, le PDF marqué, la relecture par un soignant ni Premium en une phrase. Priorités communes d'ici le 07/01 :
1. Instrumenter O3.
2. Recruter les testeurs.
3. Marquer le PDF.
4. Faire relire la table des examens par un soignant.
5. Écrire Premium en une phrase.
6. Mettre à jour la politique de confidentialité.

Aucun nouveau code produit hors de cette liste.
