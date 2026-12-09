# Kit B : recruter de vrais parents testeurs (avant le 07/01/2027)

Demande du board du 08/12 : « recruter les testeurs par un canal nommé, noter le nombre d'inscrits et le coût
de chacun », puis observer leurs 5 premières minutes, mesurer O3 et leur envoyer le sondage de prix.

Ce kit est distinct du recrutement par échange entre développeurs (`find-12-play-testers-suivibaby.md`, à la
racine, non versionné) : celui-là sert seulement à passer le seuil de Google (12 testeurs pendant 14 jours).

## 1. Objectif

- **30 parents francophones** inscrits d'ici le 07/01, avec un bébé de 0 à 24 mois, sur Android ou iPhone.
- Les testeurs Android comptent aussi pour le seuil de Google.
- À mesurer par canal : personnes contactées, inscrits, actifs au 7e jour, rapport pour le pédiatre créé, temps
  passé et argent dépensé. Le coût par inscrit se calcule à partir de ces chiffres.

## 2. Préalables (à faire avant le premier message)

| # | Préalable | Pourquoi | Qui |
|---|---|---|---|
| P1 | Politique de confidentialité à jour (`public/privacy.html`) | De vrais parents saisiront de vraies données de santé de leur enfant | Yoss |
| P2 | iPhone : créer un **groupe externe** TestFlight avec un **lien public**, puis soumettre le build 66 (1.0.33) à l'examen bêta d'Apple | Le groupe actuel « Team (Expo) » est interne : il n'accepte que des comptes App Store Connect | Fait le 09/12 : groupe « Parents testeurs », lien public https://testflight.apple.com/join/WP5MU3cb, build 66 en attente de l'examen bêta d'Apple (le lien ne marche qu'après validation) |
| P3 | Android : ouvrir la piste Alpha à tous les pays | Décidé le 09/12 ; sans effet sur les parents français, utile pour l'échange | Fait (178 pays au 09/12) |
| P3 bis | Android : accès par le groupe Google `suivibaby-testeurs@googlegroups.com` (ouvert à tous) | La piste Alpha n'accepte que les membres de ce groupe : sans adhésion, « Devenir testeur » ne marche pas | Fait (vérifié le 09/12) |
| P4 | Formulaire d'inscription (section 5) | Pour savoir d'où vient chaque inscrit | Yoss crée le formulaire (Google Forms), le texte est ci-dessous |
| P5 | Fichier de suivi **hors du dépôt** (`/Users/yoss/Projects/suivibaby-testeurs-parents.md`) | Il contiendra des prénoms ; le dépôt GitHub est public | Yoss ou Claude |

## 3. Canaux, du moins cher au plus cher

1. **Entourage direct** : parents d'un bébé de moins de 2 ans parmi tes contacts, par WhatsApp ou SMS (message A).
   Le meilleur canal : ils répondent, utilisent vraiment l'app et disent ce qui ne va pas.
2. **Deuxième cercle** : demander à chaque inscrit de transférer le message à un ou deux parents (message B).
3. **Professionnels de la petite enfance que tu connais** : sage-femme libérale, pédiatre, auxiliaire de
   puériculture, crèche (message D). Ils voient des dizaines de parents par semaine. Ne rien laisser en salle
   d'attente sans leur accord.
4. **Groupes de parents en ligne** : groupes Facebook de parents de ta ville ou de bébés nés le même mois,
   forums de parents. Demander l'accord de l'administrateur avant de publier, un seul message par groupe
   (message C).
5. **Pas de publicité payante avant le 07/01** : le but est de mesurer le coût des canaux gratuits d'abord.

## 4. Messages

**A. Entourage (WhatsApp / SMS)**
> Coucou ! Je développe SuiviBaby, une app pour suivre les biberons, tétées, sommeil, couches et la croissance
> de bébé, avec un rapport à montrer au pédiatre. Je cherche une trentaine de parents pour la tester deux
> semaines avant sa sortie, gratuitement. Ça t'intéresse ? Inscription en 1 minute : {LIEN_FORMULAIRE}
> Tes retours, même négatifs, m'aideront beaucoup. Merci !

**B. À transférer (envoyé aux inscrits)**
> Merci de tester SuiviBaby ! Si tu connais un ou deux parents avec un bébé de moins de 2 ans qui pourraient
> aimer, tu peux leur transférer ce lien : {LIEN_FORMULAIRE}

**C. Groupe de parents (après accord de l'administrateur)**
> Bonjour à tous, je suis {PRÉNOM}, je développe une app française de suivi de bébé (repas, sommeil, couches,
> santé, courbes de croissance OMS, rapport PDF pour le pédiatre, partage avec le co-parent ou la nounou). Je
> cherche des parents pour la tester gratuitement pendant deux semaines avant sa sortie, sur Android ou
> iPhone. Inscription : {LIEN_FORMULAIRE}. Merci à l'admin d'avoir accepté ce message !

**D. Professionnel de la petite enfance**
> Bonjour {NOM}, je développe SuiviBaby, une app de suivi du bébé pour les parents. Elle produit un rapport
> pour le pédiatre à partir des saisies des parents (repas, sommeil, couches, températures, croissance). Je
> cherche des parents pour la tester avant sa sortie : accepteriez-vous de parler du test à quelques familles,
> ou de laisser une petite affichette ? Je peux aussi vous montrer un exemple de rapport : votre avis de
> professionnel m'intéresse.

**Affichette (A5, avec l'accord du lieu)**
> **Parents d'un bébé de 0 à 2 ans : testez SuiviBaby gratuitement**
> Repas, sommeil, couches, santé, courbes de croissance et un rapport pour le pédiatre.
> Deux semaines de test avant la sortie, sur Android ou iPhone.
> Inscription : {QR_CODE_FORMULAIRE}

## 5. Formulaire d'inscription (Google Forms)

Champs, dans cet ordre :
1. Prénom
2. Adresse e-mail (pour envoyer le lien de test)
3. Téléphone : Android / iPhone
4. Âge du bébé : moins de 3 mois / 3 à 6 mois / 6 à 12 mois / 12 à 24 mois / grossesse en cours
   (une tranche, jamais la date de naissance)
5. Qui s'occupe du bébé au quotidien : moi seul·e / avec l'autre parent / avec une nounou ou une crèche
6. Comment avez-vous connu le test ? Un proche / un professionnel de santé / un groupe de parents / autre
7. Case obligatoire : « J'accepte que mon prénom et mon e-mail servent uniquement à m'envoyer le lien de test
   et à me demander mon avis. Ils seront supprimés au plus tard 3 mois après la fin du test. »

Le formulaire ne demande aucune donnée de santé.

## 6. Accueil des inscrits (e-mail, le jour même)

> Bonjour {PRÉNOM}, merci de tester SuiviBaby !
> - Android : avec ton compte Google, rejoins d'abord le groupe des testeurs
>   (https://groups.google.com/g/suivibaby-testeurs, bouton « Rejoindre le groupe »), puis ouvre ce lien,
>   appuie sur « Devenir testeur » et installe l'app : https://play.google.com/apps/testing/com.tesfa.suivibaby
> - iPhone : installe TestFlight depuis l'App Store, puis ouvre ce lien : https://testflight.apple.com/join/WP5MU3cb
>
> Ce que je te demande : utiliser l'app au quotidien pendant deux semaines, comme tu le ferais vraiment. Si
> tu as un rendez-vous chez le pédiatre, essaie le rapport pour le pédiatre (il est offert). Dans trois jours,
> je t'enverrai 5 questions sur tes premières minutes.
> Un souci ? Réponds simplement à cet e-mail.

## 7. Retours

**J+3 : les 5 premières minutes (5 questions)**
1. Qu'avez-vous essayé de faire en premier ? Y êtes-vous arrivé·e ?
2. Qu'est-ce qui vous a fait hésiter ou bloquer ?
3. Qu'avez-vous saisi depuis ? (repas, sommeil, couches, santé, croissance)
4. Avez-vous invité quelqu'un (co-parent, nounou) ? Pourquoi ?
5. De 0 à 10, recommanderiez-vous l'app à un ami parent ?

**J+14 : bilan et prix**
1. Utilisez-vous encore l'app ? Si non, pourquoi ?
2. Avez-vous créé un rapport pour le pédiatre ? Qu'en a pensé le médecin ?
3. Laquelle de ces phrases vous donne le plus envie de Premium ? (à faire choisir par Yoss avant l'envoi)
   - A. « Premium : prêt pour chaque examen du carnet de santé, avec des rapports illimités pour le pédiatre. »
   - B. « Arrivez à chaque rendez-vous chez le pédiatre avec tout le suivi de bébé, prêt en un PDF. »
   - C. « Le suivi de bébé partagé à la maison, et un rapport clair pour le pédiatre à chaque examen. »
4. Prix (méthode Van Westendorp), pour un abonnement mensuel :
   - À partir de quel prix trouveriez-vous Premium si cher que vous ne l'achèteriez pas ?
   - À partir de quel prix le trouveriez-vous cher, tout en l'envisageant ?
   - À quel prix le trouveriez-vous bon marché, une bonne affaire ?
   - En dessous de quel prix douteriez-vous de sa qualité ?
5. Qu'est-ce qui vous ferait passer à Premium à la fin de l'essai de 14 jours ?

La garantie à tester (par exemple « essai de 14 jours, annulation en deux touches depuis le store ») reste à
décider par Yoss avec le chiffrage du CFO.

## 8. Suivi (fichier hors dépôt)

| Canal | Contactés | Inscrits | Android / iPhone | Actifs J7 | Rapport créé | Temps passé | Argent | Coût par inscrit |
|---|---|---|---|---|---|---|---|---|

Une ligne par canal, mise à jour chaque semaine. Les prénoms et e-mails restent dans le formulaire, jamais
dans le dépôt.

## 9. Calendrier

| Semaine | Actions |
|---|---|
| 09–13/12 | P1, P2, P4, P5 ; messages A à l'entourage |
| 14–20/12 | Message B aux inscrits ; message D aux professionnels connus ; questions J+3 aux premiers inscrits |
| 21/12–03/01 | Groupes de parents (message C), relances, bilans J+14 avec le sondage de prix |
| 04–06/01 | Bilan par canal pour le board : inscrits, coût, O3, prix, retours |

## 10. Règles

- Ne jamais demander de données sur l'enfant en dehors de l'app, ni de capture d'écran contenant le prénom
  d'un enfant.
- Un seul message par groupe, toujours avec l'accord de l'administrateur.
- Être honnête sur ce qui marche et ce qui ne marche pas encore.
- Répondre à chaque retour sous 48 h et noter les bugs (écran, message, téléphone, version) pour la recette.
