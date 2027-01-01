# Suivi du chantier « Bébé maintenant »

**Dernière revue le 1er janvier 2027 · Cible de mise en production le 2 février 2027 · Décision en attente**

La 1.0.39 conserve le widget actuel sur iPhone et Android sous réserve de la recette sur appareils.
Le chrono des sessions reste gratuit. Le petit widget iPhone conserve le choix de la session dans
l’app. Les nouveaux boutons et les autres évolutions sont candidats à la 1.1.1.

**Prochaine action** — Android : W1/W2 passés sur l’émulateur (R05, R07, R08), C05 conforme ; une anomalie moyenne à corriger (A01, petit format). Reste : C05 et W1/W2 sur iPhone, C03, C06 et F04 sur deux téléphones, F08 avec un compte Premium de test. Le premier essai long sur iPhone doit finir avant le lancement discret du 7 janvier.

Ce fichier suit la mise en production et la suite du chantier. Le [plan de novembre](PLAN_ACTION_WIDGET.md)
retrace la construction du widget. Les numéros entre parenthèses renvoient à la
[recette historique](TESTS_APPAREIL.md). Conserver ses résultats et consigner ici les nouveaux essais.
Le [calendrier du lancement](../../SUIVI_ACTIONS.md) reste la référence pour les dates de publication.

## Tableau de bord

Les dates et responsabilités sont proposées. Les sprints de janvier et février sont en 2027.
Les sprints W7 et W8 dépendent de la décision du 4 mars. Aucune date de sortie de la 1.1.1 n’est fixée.

| Sprint | Période | Responsable proposé | Livrable attendu | État |
|---|---|---|---|---|
| W0 | 21–24 déc. | Développement + Yoss | Versions identifiées, comptes et appareils prêts | En cours (lancé le 20/12) |
| W1 | 25–31 déc. | Yoss + développement | Résultats de confidentialité et d’expiration | En cours : Android (émulateur) C01, C02, C04, C05, C07 OK ; C03 bloqué ; iPhone à faire |
| W2 | 1–6 janv. | Yoss + développement | Actions et synchronisation validées avant les tests parents | En cours : Android (émulateur) F01, F03, F05, F06, F07 OK, F02 avec réserve ; F04, F08 bloqués ; iPhone à faire |
| W3 | 7–12 janv. | Yoss + parents volontaires | Retours d’usage et recette d’accessibilité | À faire |
| W4 | 13–17 janv. | Développement + Yoss | Corrections vérifiées et décision sur la version à soumettre | À faire |
| W5 | 18 janv.–2 févr. | Yoss | Version soumise, vérifiée et décision de publication | À faire |
| W6 | 3 févr.–4 mars | Yoss + développement | Bilan et choix des évolutions | À faire |
| W7 | Après arbitrage, 1 semaine | Développement | Prototype du petit widget iPhone | Conditionnel |
| W8 | Après W7, 1 à 2 semaines | Développement + Yoss | Recette de la 1.1.1 et décision de publication | Conditionnel |

**Mode d’emploi** — À chaque essai, remplacer « — » par OK, KO, bloqué ou sans objet
(motif requis). Inscrire la référence du résultat dans la cellule, par exemple « OK R01 ».
Ajouter une ligne au journal à chaque nouvelle tentative. Conserver les échecs précédents.
Clore un sprint après vérification de son critère de sortie et mise à jour du tableau de bord.

**Point de départ** — Le 20 décembre, 282 tests de l’app et 137 tests serveur liés au widget
ont réussi sur le code existant. La version déclarée était encore la 1.0.38. Aucune case de
recette de la 1.0.39 n’est acquise. Les contrôles historiques 5 à 8 et 29 sont à reprendre en priorité.

## W0 — Préparer une recette reproductible

- [ ] Relever le commit, le numéro de compilation, le modèle, la version du système et le canal de distribution sur chaque téléphone.
- [ ] Préparer deux comptes parents de test A et B, un proche C en lecture seule et deux enfants fictifs X et Y. Partager X avec B et C. Garder Y privé pour A.
- [ ] Préparer un compte de test distinct pour le retrait de consentement. Utiliser uniquement des données fictives.
- [x] Relever en lecture seule les réglages effectifs de `app_config/widgetPush` pour les comptes de test, notamment `enabled`, `ios`, `wipe`, `allowUids` et `minConsentVersion`. Consigner les effets sans recopier les identifiants.
- [ ] Installer depuis TestFlight et la piste de test Google Play. Couvrir une mise à jour avec widget déjà posé et une installation neuve. Essayer les trois tailles iPhone, les deux formats verrouillés et le redimensionnement Android.
- [x] Relancer les suites ciblées ci-dessous. Ouvrir une anomalie pour tout échec reproductible.

**Réglages effectifs relevés le 20/12 (R02, lecture seule, valables pour tous les comptes)** :

| Réglage | Valeur | Effet |
|---|---|---|
| `enabled` | `true` | Envois du widget actifs |
| `ios` | `false` | iPhone : aucune mise à jour distante du contenu ; le widget iPhone ne se met à jour que par l'app (ouverture, arrière-plan, minuterie du widget). Les notifications silencieuses d'**effacement** restent envoyées (voir point 1 ci-dessous). Android : envois en temps réel |
| `allowUids` | absent | Aucune restriction de destinataires (tous les membres avec consentement valide) |
| `wipe` | absent | Effacement à distance actif (seul `false` le coupe) |
| `minConsentVersion` | absent | Consentement santé exigé : version 2.2 ou plus (`functions/src/shared/consent.js`) |

**Points relevés à la lecture du code (21/12)** :

1. **`ios: false` ne coupe pas l'effacement iPhone.** [wipe.js](../../../functions/src/widget/wipe.js) ne consulte que `wipe` : les notifications silencieuses d'effacement partent vers les iPhone même avec `ios: false`. Les essais de confidentialité de W1 (C02, C03, C04) peuvent donc mesurer l'effacement distant sur iPhone. Décision de Yoss (21/12) : les mises à jour distantes du contenu iOS restent désactivées tant que leur fiabilité n'a pas été démontrée.
2. **Seuil de consentement 2.2 au lieu de 2.3.** Le serveur accepte par défaut un consentement santé 2.2 ([consent.js](../../../functions/src/shared/consent.js)), alors que la première politique qui décrit explicitement le widget est la 2.3. À traiter **avant la mise en production** (voir W4), sans modifier la production d'ici là. Le réglage `minConsentVersion` permet de passer à « 2.3 » sans déploiement ; vérifier avant le changement l'effet sur les comptes encore en 2.2 (widget effacé, nouvelle demande de consentement).
   **Effet mesuré les 21 et 22/12 (R03, lecture seule, totaux sans identifiant)** : 10 appareils ont un widget inscrit, dont 2 avec un consentement encore en 2.2. Ce sont deux Android restés sur la 1.0.16 et la 1.0.17, versions antérieures à la 1.0.22 qui demande le consentement 2.3.
   - **Limites de ces anciennes versions** : leur jeton porte `widgetCap: 1`. Le serveur ne leur envoie ni les données (il faut `widgetCap` 3 ou plus, [fanout.js](../../../functions/src/widget/fanout.js)), ni l'ordre d'effacement (il faut 2 ou plus, [wipe.js](../../../functions/src/widget/wipe.js)). L'expiration locale après 24 h est arrivée après la 1.0.19. Sur ces versions, ce que le widget affiche ne peut donc être effacé ni par le serveur ni par l'expiration : seule une mise à jour de l'app, ou le retrait du widget, le fait disparaître.
   - **Situation de ces deux appareils** : comptes créés le 14/11, jeton utilisé pour la dernière fois le 14/11. Le 22/12, aucun accès à un enfant ni aucun événement n'a été constaté, et aucun enfant n'est inscrit sur le jeton. Ces constats décrivent l'état actuel et ne prouvent pas qu'aucune donnée n'a jamais été affichée. Un affichage passé reste toutefois peu probable, puisque le jeton n'a servi que le jour de la création du compte. Ce ne sont pas des robots Play, plutôt des testeurs de l'échange entre développeurs. Aucune relance n'est prévue.
   - **Passage à « 2.3 »** : modifier `minConsentVersion` n'efface rien sur le moment. Le seuil s'applique au traitement suivant des données d'un enfant. Pour un appareil capable de l'effacement (`widgetCap` 2 ou plus) dont le consentement est trop ancien, ce traitement arrête les envois, retire l'enfant du jeton et envoie un ordre d'effacement. L'effacement effectif sur l'écran reste à vérifier sur l'appareil (cas C04 de W1). Pour les appareils en `widgetCap` 1, le seuil ne change rien : ils ne reçoivent déjà plus rien.
   - **Décision** : aucun code à modifier. Le changement se limite à écrire `minConsentVersion: "2.3"` dans `app_config/widgetPush`, une écriture en production soumise à l'accord de Yoss. Moment proposé : le jour de la publication de la 1.0.39, avec la mise à jour imposée.

Les comptes de test A, B, C n'existent pas encore : leurs droits seront vérifiés à leur création.

| Appareil | Modèle et système | Version et compilation | Commit | Canal | Réglages effectifs | Date |
|---|---|---|---|---|---|---|
| iPhone | iPhone 13 Pro Max (iPhone14,3), iOS 27.2.1 (24B156) | 1.0.39 (72) installée | 2486a86 | TestFlight (groupe interne) | R02 | 29/12 |
| Samsung | Galaxy S21 Ultra (SM-G998B), Android 15, One UI 7.0 (G998BXXSJHZC2) | 1.0.39 (54) installée depuis Play | 2486a86 | Google Play test (Alpha) | R02 | 29/12 |

Code de référence de la candidate : `main` 2486a86, version 1.0.39 (iPhone build 72, Android versionCode 54), compilée le 27/12.
Les essais faits avant le 27/12 sur la 1.0.38 comptent comme répétition et sont à refaire sur la 1.0.39.

Depuis la racine du dépôt, avec les dépendances de l’app et des fonctions installées, lancer les deux commandes.

```sh
node_modules/.bin/jest --watchman=false --runInBand --silent --modulePathIgnorePatterns='/\.claude/' --runTestsByPath __tests__/*[Ww]idget*.test.ts*
(cd functions && node_modules/.bin/jest --watchman=false --runInBand --silent --runTestsByPath __tests__/widget*.test.js)
```

**Sortie** — Les deux appareils sont identifiés, les comptes ont les droits attendus et les résultats automatisés sont consignés. Si la 1.0.39 manque encore, répéter le protocole sur la version disponible en indiquant « répétition ». Refaire les contrôles sur la candidate.

## W1 — Protéger les données du foyer

Commencer par C05 sur les deux appareils. Réserver une journée sans ouvrir l’app ni recevoir de
nouvelles données. Utiliser ensuite les mêmes appareils pour les autres cas. Pour les essais de retrait,
prendre le téléphone du destinataire comme colonne de résultat et inverser les rôles.

| ID | Manipulation et résultat attendu | iPhone | Samsung |
|---|---|---|---|
| C01 | Poser, retirer le dernier widget, puis reposer et rouvrir l’app (5, 16, 23). Le message d’information apparaît une seule fois. Après détection du retrait, aucun nouvel affichage ni envoi destiné au widget absent. La repose rétablit les mises à jour autorisées. | — | OK R05 (émulateur) ; notice vue une fois sur Samsung (R06) |
| C02 | Déconnecter A en ligne, puis en mode avion (30, 44). Le prénom et le suivi disparaissent. Reconnecter C et rétablir le réseau. Aucun retour des données privées de A ni rappel destiné à A. | — | OK R05 (émulateur) |
| C03 | Depuis A, retirer l’accès de B à X avec le widget de B affiché, puis recommencer hors ligne côté B (6). Vérifier l’effacement à réception, l’absence de nouvelles données et le refus d’accès à la réouverture. Mesurer le délai. | — | Bloqué : deux appareils nécessaires |
| C04 | Retirer le consentement du compte de test. Vérifier l’effacement et l’arrêt des envois. Rejouer avec un ancien consentement 2.2 si le seuil effectif l’exclut. Documenter tout écart entre le seuil et la politique prévue. | — | OK R05 (émulateur) ; rejeu 2.2 non fait (écriture en production) |
| C05 | Noter l’heure de la dernière donnée générée. Isoler l’appareil du réseau. Contrôler à 2 h, juste avant 24 h, puis après 24 h et la première actualisation prévue (7). Relever l’heure réelle du masquage. Il ne reste ni prénom ni donnée du bébé. | — | OK R07 (émulateur) : masqué 24 h 01 min 20 s après la dernière donnée ; essai Samsung interrompu (R06) |
| C06 | Verrouiller sans déverrouillage biométrique involontaire (8). Vérifier les deux formats d’écran verrouillé iPhone et le mode En veille si disponible. Sur Samsung, vérifier les surfaces effectivement accessibles sans déverrouillage. Aucun détail sensible visible sur une surface protégée. | — | Partiel R05 : rien sur l’écran verrouillé ; surfaces Samsung à tester sur le téléphone |
| C07 | Afficher X puis Y, changer rapidement de compte et rouvrir un ancien lien. Aucune donnée de Y chez B ou C, aucune saisie sur le mauvais enfant. | — | OK R05 (émulateur) |

Sur iPhone, [l’effacement distant](../../../functions/src/widget/wipe.js) dépend d’une notification silencieuse.
Distinguer l’heure du retrait, la réception éventuelle, la réouverture et l’expiration locale.
Un envoi serveur réussi ne prouve pas l’effacement sur l’écran. Si la notification manque, vérifier
séparément C05 et le nettoyage à la réouverture. Signaler toute persistance inattendue avant décision.

**Colonne Samsung** — Le Samsung n’a servi que le 29/12 (C05 interrompu, R06). Les résultats Android viennent de l’émulateur Android 15 de l’iMac (Pixel, 1.0.39 versionCode 54), marqués « émulateur ». Le Samsung reste à rejouer pour C03, C06 et F04.

**Sortie** — C01 à C07 documentés sur les plateformes concernées. Tout doute sur l’accès d’un ancien membre, le mauvais enfant ou l’expiration reste ouvert jusqu’à reproduction et vérification.

## W2 — Vérifier les actions et le partage à deux

Utiliser A et B pour les écritures. Pour chaque essai partagé, noter le téléphone source, l’heure de
l’action, l’état affiché sur l’autre téléphone avant puis après réouverture et le nombre d’événements
dans le journal. Refaire l’essai dans l’autre sens. Noter les délais observés sans promettre de mise à jour instantanée.

| ID | Manipulation et résultat attendu | iPhone | Samsung |
|---|---|---|---|
| F01 | Comparer dernier repas, change, compteurs et événements récents à l’accueil (1, 3, 9, 13). Les zones disponibles ouvrent le bon formulaire ou l’accueil. Les libellés sensibles restent génériques quand prévu. | — | OK R05 (émulateur) |
| F02 | Démarrer puis arrêter une sieste et une balade, depuis l’app puis depuis les formats qui le permettent (2, 12, 39). Tester le double appui et « Annuler ». Une seule session est modifiée, la durée enregistrée correspond aux minutes affichées. | — | OK avec réserve R05 : A03 ; pas de bouton « Annuler » sur Android (arrêt direct) |
| F03 | Sur petit widget iPhone, essayer une session puis deux simultanées. Vérifier la confirmation, « Arrêter quelle session ? » et l’annulation. Le choix n’arrête que la session visée. Sur Android, tester les zones d’arrêt distinctes. | — | OK R05 (émulateur) |
| F04 | A démarre une tétée et alterne les côtés, puis met en pause et reprend. B observe et termine la session partagée (24). L’état finit par concorder sur les deux appareils et une seule tétée apparaît au journal. | — | Bloqué : deux appareils nécessaires |
| F05 | Lancer une sieste, quitter immédiatement l’app et mettre en veille (4, 11, 15, 17, 26). Vérifier à 20 min, au passage de 59 min à 1 h et après 4 h. Le chrono continue, sans remise à zéro ni session fantôme. | — | OK R07 (émulateur) : 20 min, 59 min → 1h01, 4h01 sans remise à zéro ; réserves A03, A04 |
| F06 | Démarrer et terminer une sieste hors ligne, rétablir la connexion, puis tester une session traversant minuit (18, 19, 36, 40). Aucune déconnexion forcée, confirmation lisible et un seul événement sur le bon jour selon le journal. | — | OK R05 hors ligne (émulateur) ; passage de minuit à faire |
| F07 | Avec C, toucher les zones d’écriture. Puis rétrograder un parent de test en lecture seule et réessayer après synchronisation. Aucune modification du suivi n’est possible. | — | OK R05 (émulateur) |
| F08 | Comparer un compte gratuit et un compte Premium avec rappels activés. Les sessions restent visibles gratuitement, les rappels respectent les réglages et l’offre, sans sollicitation d’achat dans le widget. | — | Bloqué : pas de compte Premium de test |

Si les envois iOS sont désactivés, marquer la partie distante concernée « bloqué » ou « hors périmètre »
avec le motif et vérifier le rattrapage à l’ouverture. Ne pas modifier la production pour obtenir un résultat.
Conserver séparément les résultats de [synchronisation locale](../../../services/widgetSync.ts) et de
[diffusion serveur](../../../functions/src/widget/fanout.js).

**Sortie du 6 janvier** — Vérifier C01 à C07 et F01 à F08 avant d’inviter les parents à utiliser le widget.
En cas de défaut bloquant, suspendre les essais concernés, corriger et rejouer le scénario avec des comptes fictifs.

## W3 — Observer les parents et tester l’accessibilité

Proposer à cinq parents volontaires, si possible sur les deux plateformes, de poser le widget sans
démonstration. Demander « Quand a eu lieu le dernier repas ? », puis « Comment arrêteriez-vous la
sieste ? ». Noter la première hésitation, le besoin d’aide et l’action réellement effectuée.
Utiliser des données fictives pour les manipulations et conserver uniquement des retours anonymisés.

| ID | Contrôle et résultat attendu | iPhone | Samsung |
|---|---|---|---|
| U01 | Depuis l’aide « Ajouter le widget », retrouver le bon format, le poser et revenir dans l’app. Noter les étapes où une aide est nécessaire. | — | — |
| U02 | Activer VoiceOver ou TalkBack (20, 29). Vérifier l’ordre de lecture, les durées, les boutons et la fermeture du dialogue. Chaque commande disponible doit être identifiable et atteignable. | — | — |
| U03 | Régler la police au maximum, tester un petit format, le mode sombre et les confirmations (22, 28, 32, 33). Aucun bouton essentiel inaccessible, écran figé ou lien exécuté deux fois. | — | — |
| U04 | Montrer deux sessions en cours, puis une donnée ancienne. Vérifier si le parent reconnaît la session à arrêter et comprend l’indication de fraîcheur. Noter chaque erreur de choix. | — | — |

| Période | Plateforme | Participants | Pose sans aide | Dernier repas trouvé | Bonne session choisie | Difficulté principale |
|---|---|---|---|---|---|---|
| 7–12 janvier | iPhone | — | — | — | — | — |
| 7–12 janvier | Samsung | — | — | — | — | — |

**Sortie** — Classer les problèmes observés dans le registre. Distinguer une action impossible ou
dangereuse d’une simple préférence de présentation. Signaler un échantillon insuffisant dans le bilan.

## W4 — Corriger et décider avant la soumission

- [ ] **Avant le 17 janvier** — Régler le seuil de consentement du widget (point 2 de W0) : passer `minConsentVersion` à « 2.3 » ou consigner la décision contraire de Yoss, après vérification de l'effet sur les comptes encore en 2.2.
- [ ] **13 janvier** — Trier les anomalies par gravité et plateforme. Affecter chaque correction à une personne et à une version.
- [ ] **13–15 janvier** — Reproduire chaque défaut retenu, écrire un test de régression quand il est automatisable, corriger et faire relire le changement.
- [ ] **15 janvier au plus tard** — Installer la candidate corrigée sur les deux appareils. Réserver plus de 24 h pour rejouer C05 avant la décision.
- [ ] **16–17 janvier** — Relancer les suites ciblées, vérifier la CI du commit retenu et rejouer les cas corrigés ainsi que les contrôles bloquants sur cette compilation.
- [ ] **17 janvier** — Consigner la décision de Yoss par plateforme dans le tableau de décision. En cas de nouveau binaire, réévaluer les cas affectés et décaler la décision si nécessaire.

| Gravité | Exemple | Traitement proposé |
|---|---|---|
| Bloquant | Données privées exposées, droits contournés, mauvais enfant, perte ou doublon, expiration défaillante, mauvaise session arrêtée, plantage empêchant le suivi | Suspendre la diffusion concernée jusqu’à correction vérifiée ou retrait testé de la fonction touchée. |
| Majeur | Chrono figé, état incohérent après reconnexion, action essentielle inaccessible | Corriger avant soumission ou documenter un contournement vérifié et faire arbitrer le risque résiduel. |
| Mineur | Espacement, formulation ou raccourci facultatif | Reporter avec un identifiant et une version cible. |

**Sortie** — Aucun bloquant ouvert, tous les contrôles de confidentialité et d’intégrité applicables
vérifiés, chaque anomalie majeure arbitrée. Une case vide ou un test bloqué ne vaut jamais validation.
Si le widget doit être retiré, vérifier le comportement après mise à jour sur un appareil où il était déjà posé.
Couper les envois du serveur ne retire ni l’extension ni les données déjà affichées.

## W5 — Vérifier la mise en production

- [ ] **18–22 janvier** — Rapprocher numéros de compilation et commit de la décision W4. Vérifier que l’aide et les fiches des stores décrivent les actions disponibles. Conserver les références des versions soumises.
- [ ] **23–26 janvier** — Sur le binaire soumis, refaire la pose, le choix d’enfant, l’arrêt d’une session et la déconnexion. Recontrôler les réglages effectifs du serveur, notamment l’effacement.
- [ ] **27 janvier–1er février** — Répéter une mise à jour avec widget en place et un partage entre deux comptes. Vérifier le traitement d’un incident avec le [guide d’exploitation](../../RUNBOOK.md). Inscrire la décision finale.
- [ ] **2 février** — Après disponibilité publique, vérifier installation et mise à jour depuis chaque store, affichage, début et fin de session, puis déconnexion. Examiner les erreurs de l’app et les échecs d’envoi ou d’effacement côté serveur.

**Sortie** — Les versions distribuées correspondent aux versions validées. Tout écart est consigné.
En cas de fuite ou de perte de données, suspendre la diffusion concernée si possible, protéger les comptes
touchés et vérifier le correctif sur appareil avant reprise. Toute intervention en production reste à décider séparément.

## W6 — Observer le premier mois et décider de la suite

- [ ] **3–9 février** — Examiner les incidents, les chronos figés, les erreurs de sélection et les tickets liés au widget. Traiter les blocages dès leur signalement.
- [ ] **16 février** — Recontacter les volontaires et demander qui a conservé le widget, à quelle fréquence et pour quelle action. Noter les effectifs par plateforme.
- [ ] **4 mars** — Présenter le bilan à Yoss. Choisir l’amélioration la plus utile au regard des erreurs observées et du coût technique. Reporter le développement si le besoin reste incertain.

| Indicateur | 9 février | 16 février | 4 mars | Source |
|---|---|---|---|---|
| Incidents de confidentialité ou d’intégrité confirmés | — | — | — | Registre des anomalies |
| Parents ayant gardé le widget / répondants l’ayant installé | — | — | — | Retours volontaires |
| Erreurs de choix de session / essais observés | — | — | — | Observations sur petit iPhone |
| Échecs d’envoi et d’effacement / tentatives, séparés par plateforme | — | — | — | Journaux agrégés disponibles |

**Sortie** — Noter la décision et ses motifs. Si un chiffre manque, écrire « non mesuré ».
Les envois serveur ne mesurent ni la consultation du widget ni son affichage effectif.

## W7 — Prototyper les boutons du petit widget iPhone

Ce sprint est proposé pour la 1.1.1 si les retours confirment la difficulté du choix de session.

- [ ] **Jours 1–2** — Reproduire le problème avec deux sessions. Examiner les capacités de la version installée d’Expo Widgets et le coût de maintenance d’une éventuelle modification native.
- [ ] **Jours 3–4** — Sur une branche dédiée, cibler une session par appui. Conserver le sélecteur actuel en cas d’ambiguïté ou de format incompatible.
- [ ] **Jour 5** — Vérifier sur appareils compatibles, si possible iOS 17 et 18, le changement d’enfant, les droits, la fin de session depuis l’autre téléphone, le double appui et l’annulation.
- [ ] Comparer les erreurs et le nombre d’actions au parcours actuel. Documenter les versions essayées et la possibilité de revenir au sélecteur.

**Sortie** — Retenir le prototype seulement si le parcours est plus simple et qu’aucune mauvaise session
ne peut être arrêtée dans les scénarios testés. Sinon conserver le sélecteur et consigner le motif.

## W8 — Valider la 1.1.1

- [ ] **Semaine 1** — Intégrer le prototype retenu, mettre à jour l’aide et les tests de rendu, d’accessibilité et de navigation. Vérifier une installation neuve et une mise à jour depuis la version publique.
- [ ] **Semaine 1** — Rejouer C01 à C07, F01 à F08 et U01 à U04 dans une copie datée des tableaux, y compris sur Android. Réserver la journée d’expiration.
- [ ] **Semaine 2 si nécessaire** — Corriger les régressions, refaire les scénarios touchés et consigner la décision sur les deux plateformes.

**Sortie** — Appliquer les mêmes critères que W4 et W5. Traiter séparément toute proposition
d’élargissement des envois iOS, de personnalisation, de refonte ou d’optimisation. Leur inclusion dans
la 1.1.1 reste à décider sur la base de W6.

## Journal des essais

Ajouter une ligne par exécution. Une référence peut regrouper plusieurs contrôles réalisés sur une même
compilation si leur résultat est identique. Conserver les captures sensibles hors du dépôt. Ne jamais
copier de jeton, d’adresse, de prénom réel ou de données de santé dans le suivi.

| Réf. | Date | Version, compilation ou commit | Appareil | Cas | Attendu et observé | Verdict | Preuve anonymisée ou anomalie |
|---|---|---|---|---|---|---|---|
| R00 | 20/12/2026 | b4fcebe | Tests automatisés | Widget | 282 tests app et 137 serveur réussis | OK | 16 suites app et 3 serveur, avant la 1.0.39 |
| R01 | 20/12/2026 | 5b9a418 (1.0.38 déclarée) | Tests automatisés | Widget, W0 | 282 tests app (16 suites) et 137 serveur (3 suites) réussis | OK | Répétition avant la 1.0.39 |
| R02 | 20/12/2026 | Production | Configuration | `app_config/widgetPush` | Lecture seule : `enabled: true`, `ios: false`, autres réglages absents (valeurs par défaut) | OK | Voir W0, aucun identifiant recopié |
| R03 | 21–22/12/2026 | Production | Configuration | Versions de consentement et `widgetCap` des appareils avec widget | Lecture seule : 10 appareils, 2 en consentement 2.2 (Android, app 1.0.16 et 1.0.17, `widgetCap: 1`, aucun enfant accessible) | OK | Voir W0 point 2 ; anciennes versions ni effaçables à distance ni expirantes ; aucun identifiant recopié |
| R04 | 27/12/2026 | 2486a86 (1.0.39, iPhone 72, Android 54) | Tests automatisés | Widget, W0 | 282 tests app (16 suites) et 137 serveur (3 suites) réussis | OK | Premier passage sur la candidate |
| R05 | 28/12/2026 | 1.0.39 (Android 54) | Émulateur Android 15 (Pixel) | C01, C02, C04, C06, C07, F01, F02, F03, F06, F07 | Pose et retrait, déconnexion en ligne et hors ligne, retrait du consentement : widget vidé immédiatement ; bascule rapide entre enfants sans fuite ; lecture seule sans boutons d’écriture ; arrêt distinct des sessions ; sieste hors ligne comptée une fois | OK, C06 partiel, F02 avec réserve | A03, A05, A06, A07 ; comptes de test A, B, C |
| R06 | 29/12/2026 | 1.0.39 (Android 54) | Samsung S21 Ultra, Android 15 | C01, C05 | Notice affichée une fois ; change fictif affiché en 1 min ; mode avion 21:25, essai arrêté vers 21:45 (téléphone repris) | C01 OK, C05 interrompu | A08 |
| R07 | 31/12/2026–01/01/2027 | 1.0.39 (Android 54) | Émulateur Android 15 (Pixel) | F05, C05 | Sieste lancée à 09:54:21, mode avion et veille à 09:55:10. 20 min, 59 min → 1h01, « màj 09:54 » à 11:57 (2 h + 3 min), « oubliée ? » à 15:56, 4h01 sans remise à zéro. Masquage à 09:55:41 le 01/01 (attendu 09:55:21) ; reste « SuiviBaby / Ouvrez SuiviBaby pour mettre à jour », ni prénom ni donnée | OK | Heure du masquage prise dans le journal système ; A03, A04, A09 |
| R08 | 01/01/2027 | 1.0.39 (Android 54) | Émulateur Android 15 (Pixel) | Réouverture après C05 | L’accueil propose une fin plausible pour la sieste oubliée (enregistrée 1h30) ; le widget se remplit à nouveau | OK avec anomalie | A01 (petit widget), A02 |

## Registre des anomalies

| ID | Cas et plateforme | Écart et reproduction | Gravité | Responsable | Version cible | Correctif ou PR | Nouvel essai et état |
|---|---|---|---|---|---|---|---|
| A01 | F01, Android petit format | Dernier repas vieux de 4 j 4h25 affiché « il y a 4h25 » et « à 06:06 » sans la date. La zone de repos du petit format utilise le motif « H'h'mm » de l’horloge native, qui repart de zéro toutes les 24 h, et n’a pas la bascule en jours du grand format (23 h 50). Reproduit en R08 | Moyenne | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A02 | Journal, Android | Une sieste de plus de 24 h reste « en cours » au Journal (100h12) alors que l’accueil l’écarte | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A03 | F02, F05, Android | Lecteur d’écran : « 0 minute » pour une session de moins d’1 h (l’affichage dit 20 min) ; correct au-delà d’1 h | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A04 | F05, Android | Total de sommeil figé entre deux redessins (ex. 2h01 pendant que la tuile dit 4h01) ; écart d’1 min entre tuile et total | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A05 | F01, Android | Total de sommeil tronqué « 🌙 … » dans la bande du petit format | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A06 | C04, Android | Après retrait du consentement, « Aucun repas noté » laisse croire qu’aucun repas n’existe | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A07 | C01, Android | « màj 00:00 » vu à la pose du widget | Mineure | Développement | 1.0.40 | — | À reconfirmer (non corrigé : heure des dernières données) |
| A08 | C05, Samsung | « il y a 2 j » pour 39 h 17 (arrondi) | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |
| A09 | F05, Android | « oubliée ? » reste violet (grisé « à vérifier ») au lieu de l’ambre prévu par le code | Mineure | Développement | 1.0.40 | PR #229 | Corrigé, à revérifier sur appareil |

## Décisions

| Date cible | Objet | iPhone | Samsung | Éléments de décision et risques résiduels | Décidé par |
|---|---|---|---|---|---|
| 06/01/2027 | Essais du widget avec les parents | En attente | En attente | — | — |
| 17/01/2027 | Soumission de la candidate 1.0.39 | En attente | En attente | — | — |
| 01/02/2027 | Publication du 2 février | En attente | En attente | — | — |
| 04/03/2027 | Périmètre de la 1.1.1 | En attente | En attente | — | — |
| À fixer | Publication de la 1.1.1 | En attente | En attente | — | — |
