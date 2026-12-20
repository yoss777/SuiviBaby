# Tests d'achat avant le lancement (go/no-go le 06/01/2027)

Plan de lancement du 20/12/2026, priorité 2. À faire sur l'**iPhone** et le **Samsung**, avec la version
installée depuis TestFlight (iPhone) et la piste de test Play (Android), jamais avec une build locale.

## Préalables

- **iPhone** : un compte de test « Sandbox » (App Store Connect → Utilisateurs et accès → Sandbox), connecté
  dans Réglages → App Store → Compte Sandbox. Ne pas utiliser l'identifiant Apple personnel.
- **Android** : le compte Google du Samsung figure dans Play Console → Paramètres → Test des licences
  (réponse « RESPOND_NORMALLY »). Sans cela, le paiement est réel.
- Un compte SuiviBaby **par scénario de restauration** (voir C2) : deux adresses de test.
- Durées raccourcies dans les deux bacs à sable : un essai de 14 jours et un mois ne durent que quelques
  minutes, et un an environ une heure (Apple renouvelle au plus 12 fois, puis l'abonnement expire). C'est
  pourquoi le rappel J-3 se teste à part (section D).
- Après chaque étape, noter dans le tableau : date, téléphone, résultat (OK / KO) et, si KO, une capture.
  Contrôle serveur : document `subscriptions/{uid}` dans la console Firebase (`tier`, `status`,
  `billingPeriod`, `expiresAt`, `periodType`) ; dans RevenueCat, le client et ses événements.

## A. Achats

| # | Scénario | Attendu | iPhone | Samsung |
|---|---|---|---|---|
| A1 | Mensuel à 4,99 € | Prix affiché exact ; Premium actif tout de suite ; `billingPeriod: monthly` ; renouvellement visible dans RevenueCat après quelques minutes, Premium conservé | | |
| A2 | Annuel à 29,99 € avec essai de 14 jours | Écran : essai, date de fin et prix après l'essai ; `periodType: TRIAL` ; après la fin de l'essai accéléré, `periodType: NORMAL`, Premium conservé | | |
| A3 | À vie à 69,99 € | Premium actif, `billingPeriod: lifetime`, pas d'`expiresAt` limitant ; aucun renouvellement | | |
| A4 | Annuel, puis achat à vie | Le droit à vie reste après l'expiration de l'annuel (attendre la fin du cycle accéléré) | | |

## B. Fin, annulation, remboursement

| # | Scénario | Attendu | iPhone | Samsung |
|---|---|---|---|---|
| B1 | Résiliation de l'annuel (store) | Premium gardé jusqu'à `expiresAt`, puis retour au gratuit app ouverte ; aucun nouveau débit | | |
| B2 | Remboursement. Samsung : Play Console → Commandes → Rembourser. iPhone : voir ci-dessous | Premium retiré tout de suite (événement `CANCELLATION` avec `cancel_reason: CUSTOMER_SUPPORT`) ; `subscriptions/{uid}` repassé en gratuit | | |
| B3 | Fin de l'essai annulé avant son terme | Aucun débit ; retour au gratuit à la fin de l'essai | | |

**B2 sur iPhone.** Le remboursement se teste en Sandbox, mais seulement par une demande faite depuis l'app avec
l'API StoreKit `beginRefundRequest` (RevenueCat : `beginRefundRequestForActiveEntitlement`). La feuille de
demande s'ouvre et le résultat (accepté ou refusé) remonte à RevenueCat, puis au webhook. **L'app n'appelle pas
cette API aujourd'hui.

**Décision de Yoss (20/12) pour la 1.0.39** : B2 validé sur le Samsung, complété par les tests automatisés du
serveur (traitement commun aux deux stores : `functions/src/billing/revenuecat.js`,
`cancel_reason: CUSTOMER_SUPPORT`). Pas de bouton réservé à TestFlight.
**Reste à valider : le remboursement iOS de bout en bout** (demande Apple → RevenueCat → webhook → retour au
gratuit). Le traitement serveur est couvert, pas l'intégration avec Apple.

## C. Comptes et restauration

| # | Scénario | Attendu | iPhone | Samsung |
|---|---|---|---|---|
| C1 | « Restaurer mes achats » sur le même compte, après réinstallation | Premium retrouvé | | |
| C2 | « Restaurer mes achats » depuis un **autre** compte SuiviBaby, même compte store | Message « abonnement lié à un autre compte » ; l'abonnement reste sur le compte d'origine (pas de transfert) | | |
| C3 | Déconnexion puis connexion d'un compte gratuit sur le téléphone de l'acheteur | Le compte gratuit reste gratuit | | |
| C4 | Accès promotionnel à vie (3.1 du suivi) | L'écran Premium du compte concerné affiche l'abonnement | | |

## D. Rappel J-3 de fin d'essai (simulation)

Le bac à sable ne laisse pas trois jours avant la fin d'un essai : on simule l'essai sur un compte de test, puis
on lance la tâche planifiée. Le code testé est celui de la production (`functions/src/billing/trialReminder.js`).

1. **Compte** : un compte SuiviBaby de test **sans achat** (sinon un événement RevenueCat réécrirait le
   document), connecté sur un téléphone avec les notifications autorisées, et dont la boîte e-mail est
   accessible.
2. **Simulation** (Claude, après accord de Yoss, écriture en production sur ce seul compte) :
   `subscriptions/{uid}` = `tier: "premium"`, `status: "active"`, `periodType: "TRIAL"`,
   `billingPeriod: "annual"`, `expiresAt` = maintenant + 3 jours (chaîne ISO), `priceAmount: 29.99`,
   `priceCurrency: "EUR"`, `productId` et `priceProductId` identiques.
3. **Lancement** : console Google Cloud → Cloud Scheduler (europe-west1) → tâche
   `firebase-schedule-sendTrialEndingReminders-europe-west1` → « Forcer l'exécution ». La tâche traite tous
   les comptes : un vrai essai dans sa fenêtre recevrait son rappel à ce moment-là, une seule fois (marqueur).
   La lancer de préférence après le passage normal de 10 h.
4. **Attendu** :
   - e-mail « Votre essai SuiviBaby Premium se termine le JJ/MM/AAAA » avec « 29,99 € sera prélevé » ;
   - notification « Fin de votre essai Premium », sans prénom ni montant ; le toucher ouvre l'écran Premium ;
   - `trialReminderSentAt` posé ; journaux : « rappel envoyé ».
5. **Pas de doublon** : relancer la tâche ; rien ne part.
6. **Essai résilié** : remettre `trialReminderSentAt` à vide et `status: "cancelled"`, relancer ; rien ne part.
7. **Nettoyage** : supprimer `subscriptions/{uid}` du compte de test (il redevient gratuit).

## Décision du 06/01

Go si A1 à A3, B1, C1, C2 et D sont OK sur les deux téléphones. Un KO sur A4, B2, B3, C3 ou C4 se corrige sans
bloquer le lancement discret du 07/01, mais doit être réglé avant la soumission aux stores (18–22/01) : B3 (aucun
débit après un essai annulé) et C3 (un compte gratuit ne récupère pas le Premium d'un autre compte sur le même
téléphone) sont validés avant le lancement public.
