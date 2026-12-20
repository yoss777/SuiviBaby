# Parrainage : note d'examen Apple et repli iOS

Décision du 20/12/2026 : le parrainage reste en mécanique serveur. La 1.0.39 est soumise tôt à Apple, avec le point d'entrée visible. Le repli par codes promotionnels Apple est prêt avant la soumission. Il ne sert qu'en cas de refus.

## 1. Note pour l'examen (App Store Connect, « Notes »)

À coller dans les notes d'examen de la 1.0.39, en anglais :

> SuiviBaby has a small referral programme. Any user can share a personal code (Menu > "Inviter des parents"). A new user can enter a code received from someone else (Premium screen > "J'ai un code de parrainage").
>
> A valid code gives one free month of Premium to the new user, and one free month to the person who shared it (at most 10 months per person). The month is a time-limited, non-renewing free access granted by our server. Nothing is sold, no payment is collected outside the App Store, and no price, discount or external purchase link is shown. All paid Premium plans are sold only through In-App Purchase.
>
> To test: sign in with the demo account, open the Premium screen, tap "J'ai un code de parrainage" and enter SAM-XXXX-XXXX (a test code that grants nothing to the demo account; the result screen explains the conditions).

Avant de soumettre :
- créer le code de test et indiquer le compte de démonstration dans App Store Connect ;
- ne jamais régler `entryVisible.ios` à `false` pendant l'examen. Un point d'entrée masqué pendant l'examen puis rouvert serait une fonction cachée (règle 2.3.1).

## État au lancement (décision du 20/12)

Le programme est fermé en production : `app_config/referral` contient `acceptCodes: false`, `payouts: false`, `showInApp: false`. Depuis la 1.0.39, l'app masque tout par défaut (document absent ou illisible, champ non booléen) : la carte et la saisie n'apparaissent que si `showInApp: true` et `acceptCodes: true`. Ouverture sur accord de Yoss seulement (réévaluation le 04/03/2027) ; la note d'examen Apple ne sert que si le parrainage est ouvert sur iOS.

## 2. Si Apple refuse au titre de la règle 3.1.1

### Effet immédiat, sans nouvelle version

Dans la console Firebase, document `app_config/referral` :

```
entryVisible: { ios: false }
```

- L'écran Premium et la carte du menu n'affichent plus « J'ai un code de parrainage » sur iOS. Android ne change pas.
- La carte de partage reste visible : partager son code n'est pas un achat.
- Ne pas toucher `acceptCodes` ni `payouts` : Android doit continuer à fonctionner.

Les versions déjà installées avant la 1.0.39 ne lisent pas ce champ. Elles ne sont pas publiques avant le 02/02.

### Codes déjà saisis

**Règle : tout code déjà saisi est honoré**, quelle que soit la plateforme. Le serveur ne sait pas de façon fiable où le code a été saisi, et l'article 9.8 des CGU promet que les codes en attente sont honorés.

Les parrainages en attente sont donc versés normalement : `payouts` reste à `true`.

### Version corrigée

Elle est soumise dans la semaine :
- sur iOS, la saisie d'un code de parrainage est retirée ;
- le filleul iOS reçoit son mois par un **code promotionnel Apple**, que l'utilisateur échange dans l'App Store (offre « 1 mois offert » sur l'abonnement Premium) ;
- le parrain reçoit toujours son mois par le serveur.

À préparer avant la soumission de la 1.0.39 :
- [ ] créer l'offre de code promotionnel « 1 mois » dans App Store Connect (abonnement Premium) ;
- [ ] mettre à jour l'article 9.8 avec le texte de repli ci-dessous, prêt à publier sans attendre.

Texte de repli pour l'article 9.8 :

> Sur iPhone et iPad, le mois offert au filleul prend la forme d'un code promotionnel de l'App Store, à échanger dans l'App Store. Il donne accès à Premium pendant un mois puis se renouvelle aux conditions de l'abonnement, sauf résiliation dans les réglages de l'App Store avant la fin du mois.

**Attention, ce n'est pas la même promesse.** Un code promotionnel Apple démarre un abonnement qui se renouvelle sauf résiliation. Or la promesse actuelle est « rien à résilier ». Ce changement doit être validé par Yoss avant publication, et la page /invite doit le dire.

## 3. Anciennes versions (dette suivie)

Les versions antérieures à la 1.0.39, distribuées seulement aux testeurs :
- affichent encore les badges « Parrain », « Ambassadeur » et « Super Parent ». Le compteur ne compte plus que les mois réellement versés, et aucune récompense chiffrée n'est promise ;
- ne montrent la carte qu'aux comptes ayant accepté les communications marketing ;
- affichent un message générique pour les nouveaux refus (même foyer, programme fermé) et « prévu prochainement » quand le mois attend un enfant.

Si ces versions sont encore utilisées au 02/02 : forcer la mise à jour via `app_config` (`appUpdateService`).
