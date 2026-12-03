# Calendrier des examens obligatoires — cadrage (R7)

> 2026-12-03. Plan stratégique : calendrier **gratuit**, rappel J-3, essai Premium proposé avant
> un examen (O2). Cadrage établi avec quatre avis ECC (source officielle, santé, produit,
> architecture). Décisions E1 à E6 validées par Yoss le 2026-12-03 (« ok pour tes recommandations »).

## 1. Source officielle (vérifiée le 2026-12-03)

Arrêté du 26 février 2019, **modifié par l'arrêté du 14 novembre 2024 (en vigueur au
1er janvier 2025)** : l'examen « avant la fin du 1er mois » est supprimé, un examen « au cours de
la 7e année » est créé. Toujours **20 examens**, pris en charge à 100 % (hors dépassements).

| # | Période officielle | Certificat |
|---|---|---|
| 1 | Dans les huit jours qui suivent la naissance | oui |
| 2 | Au cours de la deuxième semaine | |
| 3–7 | Au cours du 2e, 3e, 4e, 5e, 6e mois | |
| 8 | Au cours du neuvième mois | oui |
| 9 | Au cours du douzième mois | |
| 10 | Au cours du treizième mois | |
| 11 | Entre seize et dix-huit mois | |
| 12 | Au cours du 24e ou du 25e mois | oui |
| 13–17 | Au cours de la 3e, 4e, 5e, 6e, 7e année | |
| 18 | Entre huit et neuf ans | |
| 19 | Entre onze et treize ans | |
| 20 | Entre quinze et seize ans | |

Aucune fenêtre de tolérance officielle. Sources : Légifrance (JORFTEXT000050500751,
JORFTEXT000038175215, CSP R2132-1 à R2132-3), service-public F967, ameli. Les reformulations des
sites grand public (« 1 mois », « 8 mois »…) ne sont pas reprises. La table sera relue par le
professionnel de santé (D6 du rapport) avant le 07/01.

## 2. Ce que fait la V1

- **Écran « Examens »** : les 20 examens de l'enfant, calculés depuis sa date de naissance, avec la
  période officielle convertie en dates (« entre le 2 et le 31 janvier »), les 3 certificats
  signalés sans pression, et le statut : à venir, période en cours, noté le…, non noté.
- **Carte d'accueil** (de J-7 à la fin de la période) : « L'examen du 2e mois approche », bouton
  « Préparer la visite » (rapport), puis « L'examen a eu lieu ? ».
- **« Fait le… »** : date du jour par défaut, modifiable, annulable ; « Masquer » pour un examen non noté.
- **Rapport** : nouvelle période « Depuis le dernier examen » (par défaut dès qu'un examen est
  noté), 7 jours au minimum (les examens de la 1re et de la 2e semaine), 12 mois au plus.
- **Rappel** : une notification locale par enfant, pour le prochain examen seulement, 3 jours avant
  le début de la période, à 10 h, heures calmes respectées, sans prénom sur l'écran verrouillé
  (« L'examen du 2e mois approche. Vous pouvez préparer la visite. »), interrupteur dans les
  réglages des notifications.
- **Mention permanente** : « Calendrier indicatif. Les dates d'examen sont fixées avec votre
  médecin. Cette application ne remplace pas un avis médical. »
- Prématurité : l'âge réel fait foi ; si un terme est saisi, mention « Pour un enfant né
  prématurément, le médecin peut adapter les rendez-vous. »

## 3. Lignes rouges

- Aucun statut négatif : jamais « en retard », « manqué », « urgent », ni rouge, ni compte à rebours.
- Rien sur les vaccins, le contenu de l'examen, le développement ou les dépistages ; aucun conseil.
- Aucune donnée de santé dans les notifications, les journaux techniques ou les mesures d'usage
  (événements agrégés, sans date ni âge).
- Aucune vente liée à l'inquiétude : pas d'essai dans la notification, pas de notification J-5.

## 4. Données (RGPD art. 9)

La date d'un examen fait révèle un suivi médical : donnée de santé, couverte par le consentement
santé existant (`health-consent`). Finalité à ajouter à la politique de confidentialité et au
registre ; reprise par l'export et la suppression de l'enfant. Visible par ceux qui voient déjà
les données de santé de l'enfant ; seul un Parent la modifie.

## 5. Architecture

- `constants/mandatoryExams.ts` (table sourcée), `utils/examSchedule.ts` (calcul pur en jours locaux),
  `services/examRepository.ts`, `hooks/useExams.ts`, `services/examReminderService.ts`, écran
  `app/settings/exams.tsx` (accès : carte d'accueil et lien de l'onglet Croissance), carte d'accueil.
- **Stockage** : sous-collection `children/{childId}/exams/{clé}` (`doneAt`, `markedBy`,
  `updatedAt`). Identifiant déterministe (écriture idempotente), aucun conflit entre co-parents,
  aucun impact sur les 18 types d'événements, les statistiques ni les widgets. Règle : lecture avec
  accès à l'enfant, écriture par un Parent, clé et date validées. Écriture Firestore directe
  (exception documentée à la règle « événements par le serveur »), hors ligne gérée par Firestore.
- **Rappels** : locaux (dates connues d'avance), identifiants `exam-<childId>`, replanifiés à
  l'ouverture comme les rappels existants, annulés à la déconnexion et à la suppression de
  l'enfant ; limite iOS de 64 notifications respectée (1 par enfant).
- Rapport : `defaultReportPeriod` prend la date du dernier examen ; choix `lastExam`.

## 6. Planning

| Étape | Contenu | Durée |
|---|---|---:|
| 1 | Table sourcée et calcul pur, tests (heure d'été, formats de date) | 1 j |
| 2 | Stockage, règles, écran, « Fait le… », export et suppression | 1 j |
| 3 | Carte d'accueil, période du rapport | 1 j |
| 4 | Rappel J-3 et réglage | 0,5 à 1 j |

Soit 3,5 à 4 jours plus la revue ECC. Les deux jalons du rapport étant finis avec deux semaines
d'avance, le calendrier peut démarrer maintenant pour une 1.0.30 vers le 18/12 (au lieu du
06/01). Premier élément coupé en cas de retard : le rappel J-3. Tests sur appareil : rappel à
10 h, autorisation refusée, heures calmes, deux enfants, co-parent qui note un examen, date de
naissance modifiée, heure d'été, réinstallation, mode économie d'énergie Android, grande police,
lecteur d'écran.

## 7. Décisions de Yoss (validées le 2026-12-03)

Interprétation retenue des périodes (texte officiel, âges révolus comme ameli) : « au cours du
Ne mois » = entre N−1 et N mois révolus (examen du 2e mois : entre 1 et 2 mois) ; « au cours de
la Ne année » = entre N−1 et N ans ; « entre X et Y » = de X à Y. À confirmer par le
professionnel de santé, avec deux points de détail relevés en revue :
- le 8e jour est à la fois le dernier jour de l'examen des 8 premiers jours et le premier de la
  2e semaine (l'appli met en avant le premier tant qu'il n'est pas noté) ;
- toutes les périodes en mois finissent la veille de l'anniversaire, « entre 8 et 9 ans » compris
  (fin la veille des 9 ans).

| # | Question | Recommandation |
|---|---|---|
| E1 | Stockage | Sous-collection par enfant (pas un champ de la fiche, pas un nouveau type d'événement) |
| E2 | Examens affichés | Les 20, avec les 13 premiers mis en avant (0–3 ans) |
| E3 | Période du rapport | « Depuis le dernier examen » par défaut dès qu'un examen est noté, 7 jours au minimum |
| E4 | Rappel | Activé par défaut, J-3 à 10 h, sans prénom sur l'écran verrouillé ; autorisation demandée depuis la carte |
| E5 | Essai Premium avant un examen (O2) | Après le lancement du 02/02, dans l'app seulement (écran « Préparer la visite »), texte neutre, une fois par examen, derrière un interrupteur à distance |
| E6 | Rappels existants | Les rappels actuels affichent le prénom sur l'écran verrouillé : le retirer aussi (chantier séparé, petit) |
