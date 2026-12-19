// utils/pediatricReportHtml.ts
//
// Gabarit HTML A4 du rapport pour le pédiatre (imprimé par expo-print).
// - CSP stricte : aucune ressource distante, aucun script ; images en data: seulement.
// - Toute valeur venant des données passe par escapeHtml, libellés compris.
// - Le titre du document ne contient jamais le prénom (métadonnées du PDF).
// - Tailles en points (≥ 10 pt), contraste élevé, lisible en noir et blanc.
// - Aucune interprétation : pas de couleur d'alerte, pas de « anormal ».
// - Vides : « non saisi » = rien saisi ce jour-là ; « non renseigné » = champ vide.
// - Marque : SuiviBaby émet le document (logo et nom en tête, à droite du titre),
//   la ligne de provenance rappelle que les données viennent de la famille. Seule
//   image du document (data: embarqué) ; pas de lien, pas de suivi.

import { escapeHtml } from "@/utils/htmlEscape";
import {
  formatDateTime,
  formatDuration,
  formatLongDate,
  formatNumber,
  formatShortDate,
  formatUtcOffset,
  PRETERM_WEEKS,
  type DailyRow,
  type PediatricReportModel,
} from "@/utils/pediatricReportAggregate";
import { buildGrowthSvg, GROWTH_METRIC_LABELS } from "@/utils/pediatricReportGrowthSvg";
import { SHARE_APP_URL } from "@/constants/app";
import { REPORT_BRAND_LOGO_DATA_URI } from "@/utils/reportBrandLogo";
import type { OMSMetric } from "@/constants/omsPercentiles";

export const REPORT_DOCUMENT_TITLE = "Rapport pour le pédiatre";

export const REPORT_DISCLAIMER =
  "Document établi à partir de données saisies par les parents ou leurs proches, non vérifiées. " +
  "Il ne constitue ni un diagnostic ni un avis médical et ne remplace pas le carnet de santé.";

export const REPORT_BRAND_NAME = "SuiviBaby";

const SITE = SHARE_APP_URL.replace(/^https?:\/\//, "");

/** En tête, sous le titre : d'où viennent les données. */
export const REPORT_PROVENANCE =
  `Données saisies par les parents ou leurs proches dans l'application ${REPORT_BRAND_NAME}, non vérifiées (voir l'avertissement en fin de document).`;

/** Dernière ligne du document. */
export const REPORT_MADE_WITH =
  `Rapport créé avec l'application ${REPORT_BRAND_NAME}, pour le suivi de bébé (${SITE}).`;

export const OMS_CARNET_NOTE =
  "Courbes OMS (0 à 24 mois), différentes des courbes du carnet de santé (2018).";

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'";
const NB = " ";
const NA = "non renseigné";
const NOT_ENTERED = "non saisi";
const e = escapeHtml;

/** Libellé d'une valeur de liste ; une valeur inconnue est recopiée telle quelle (échappée). */
function label(map: Record<string, string>, value: string | undefined, fallback = NA): string {
  if (value == null || value === "") return fallback;
  return e(Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value);
}

const ROLE_LABELS: Record<string, string> = { parent: "parent", proche: "proche", nounou: "nounou" };
const SEX_LABELS: Record<string, string> = { male: "garçon", female: "fille" };
const MODE_LABELS: Record<string, string> = {
  rectale: "rectale",
  axillaire: "axillaire",
  auriculaire: "auriculaire",
  frontale: "frontale",
  autre: "autre",
};
const INTENSITY_LABELS: Record<string, string> = { leger: "léger", modere: "modéré", fort: "fort" };
const REACTION_LABELS: Record<string, string> = { aucune: "aucune", legere: "légère", importante: "importante" };
const ROUTE_LABELS: Record<string, string> = { orale: "orale", topique: "cutanée", inhalation: "inhalation", autre: "autre" };

const fmtTemp = (v: number) => `${formatNumber(v, 1)}${NB}°C`;
const fmtOpt = (v: number | null, decimals = 1) => (v == null ? NOT_ENTERED : formatNumber(v, decimals));
const fmtDur = (v: number | null) => (v == null ? NOT_ENTERED : formatDuration(v));
const dateWithYear = (d: Date) => `${formatShortDate(d)}${NB}${d.getFullYear()}`;

function section(title: string, body: string, extraClass = ""): string {
  return `<section class="block ${extraClass}"><h2>${title}</h2>${body}</section>`;
}

function table(caption: string, headers: string[], rows: string[][]): string {
  if (rows.length === 0) return `<p class="empty">${caption}${NB}: aucune saisie sur la période.</p>`;
  const head = headers.map((h) => `<th scope="col">${h}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  return `<table><caption>${caption}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

interface OptionalColumns {
  nonPrecise: boolean;
  autres: boolean;
  couchesNonPrecisees: boolean;
  sommeilNonPrecise: boolean;
}

function dailyFeedingCells(d: DailyRow, opt: OptionalColumns): string[] {
  const count = 4 + (opt.nonPrecise ? 1 : 0) + (opt.autres ? 1 : 0);
  if (!d.feeding) return Array.from({ length: count }, () => NOT_ENTERED);
  const f = d.feeding;
  return [
    String(f.tetees),
    formatNumber(f.laitInfantileMl, 0),
    formatNumber(f.laitMaternelBiberonMl, 0),
    ...(opt.nonPrecise ? [formatNumber(f.biberonNonPreciseMl, 0)] : []),
    ...(opt.autres ? [formatNumber(f.autresBiberonsMl, 0)] : []),
    String(f.solides),
  ];
}

export function renderPediatricReportHtml(model: PediatricReportModel): string {
  const h = model.header;
  const q = model.quality;
  const opt: OptionalColumns = {
    nonPrecise: model.daily.some((d) => (d.feeding?.biberonNonPreciseMl ?? 0) > 0),
    autres: model.daily.some((d) => (d.feeding?.autresBiberonsMl ?? 0) > 0),
    couchesNonPrecisees: model.daily.some((d) => (d.diapers?.nonPrecisees ?? 0) > 0),
    sommeilNonPrecise: model.daily.some((d) => (d.sleep?.unspecifiedMin ?? 0) > 0),
  };

  let termText = "";
  if (h.termWeeks != null) {
    const weeks = `${formatNumber(h.termWeeks, 0)}${NB}semaines d'aménorrhée`;
    termText = h.termWeeks < PRETERM_WEEKS ? ` (naissance prématurée, terme${NB}: ${weeks})` : ` (terme${NB}: ${weeks})`;
  }
  const born = h.sex === "female" ? "Née" : h.sex === "male" ? "Né" : "Naissance";
  const identity = [
    `<p class="who"><strong>${e(h.name)}</strong>${h.sex ? `, ${label(SEX_LABELS, h.sex, "")}` : ""}</p>`,
    `<p>${born} le ${formatLongDate(h.birthDate)}, âge${NB}: ${e(h.ageLabel)}${termText}</p>`,
    `<p>Période${NB}: du ${formatLongDate(h.period.from)} au ${formatLongDate(h.period.to)}</p>`,
    `<p>Saisies faites par${NB}: ${
      h.authorRoles.length ? h.authorRoles.map((r) => label(ROLE_LABELS, r)).join(", ") : NA
    }</p>`,
  ].join("");

  const quality = `<ul class="facts">
    <li>Jours avec au moins une saisie${NB}: ${q.daysWithEntries} sur ${q.daysInPeriod} (jours sans saisie${NB}: ${q.daysWithoutEntries}, absence de saisie et non absence d'événement)</li>
    <li>Jours saisis par domaine${NB}: alimentation ${q.feedingDays}, couches ${q.diaperDays}, sommeil ${q.sleepDays}${NB}; chaque moyenne est calculée sur les jours saisis de son domaine</li>
    ${q.incompleteSleeps > 0 ? `<li>${q.incompleteSleeps} sommeil(s) sans heure de fin, non compté(s)</li>` : ""}
    ${q.excludedEntries > 0 ? `<li>${q.excludedEntries} saisie(s) incomplète(s) (sans nom ou sans valeur), non reprise(s)</li>` : ""}
    ${q.pendingCount > 0 ? `<li>${q.pendingCount} saisie(s) en attente de synchronisation, non incluse(s)</li>` : ""}
    <li>Généré le ${formatDateTime(h.generatedAt)} (heure du téléphone, ${formatUtcOffset(h.generatedAt)})</li>
  </ul>`;

  const summary = `<table class="summary"><caption>Synthèse de la période</caption><tbody>${model.summary
    .map((s) => `<tr><th scope="row">${e(s.label)}</th><td>${e(s.value)}</td></tr>`)
    .join("")}</tbody></table>`;

  // --- Croissance
  const growthTable = table(
    "Mesures depuis la naissance (âge réel, non corrigé)",
    ["Date", "Âge", "Poids (kg)", "Plage OMS (poids)", "Taille (cm)", "Plage OMS (taille)", `P.${NB}crânien (cm)`, "Plage OMS (P. crânien)"],
    model.growth.rows.map((r) => [
      `<span class="nowrap">${dateWithYear(r.date)}</span>`,
      r.isBirth ? "naissance" : e(r.ageLabel),
      r.poidsKg != null ? formatNumber(r.poidsKg, 3) : NA,
      e(r.bands.poids ?? "sans repère OMS"),
      r.tailleCm != null ? formatNumber(r.tailleCm, 1) : NA,
      e(r.bands.taille ?? "sans repère OMS"),
      r.teteCm != null ? formatNumber(r.teteCm, 1) : NA,
      e(r.bands.tete ?? "sans repère OMS"),
    ]),
  );
  const charts = (["poids", "taille", "tete"] as OMSMetric[])
    .map((m) => {
      const svg = buildGrowthSvg(h.sex, m, model.growth.points[m]);
      return svg
        ? `<figure>${svg}<figcaption>${GROWTH_METRIC_LABELS[m].title}. ${OMS_CARNET_NOTE} Âge réel, non corrigé.</figcaption></figure>`
        : "";
    })
    .join("");
  const growth =
    growthTable +
    `<p class="note">OMS${NB}: plage de percentiles OMS, sans interprétation. ${OMS_CARNET_NOTE}${
      model.growth.beyondOmsRange ? ` Mesures au-delà de 24 mois${NB}: hors des repères OMS embarqués.` : ""
    }${h.sex ? "" : ` Sexe non renseigné ou autre${NB}: pas de repères OMS.`}</p>` +
    charts;

  // --- Santé
  const allergies = model.allergies.length
    ? `<p>${model.allergies.map(e).join(", ")} <span class="note">(signalées par le parent)</span></p>`
    : `<p class="empty">Aucune allergie saisie dans l'application.</p>`;
  const temps = table(
    "Toutes les températures de la période",
    ["Date et heure", "Température", "Voie de mesure"],
    model.temperatures.map((t) => [formatDateTime(t.date), fmtTemp(t.valeur), label(MODE_LABELS, t.modePrise)]),
  );
  const symptoms = table(
    "Symptômes notés par le parent",
    ["Date et heure", "Symptômes", "Intensité notée"],
    model.symptoms.map((s) => [formatDateTime(s.date), e(s.symptomes.join(", ") || NA), label(INTENSITY_LABELS, s.intensite)]),
  );
  const meds = table(
    "Médicaments (dose recopiée telle que saisie)",
    ["Date et heure", "Médicament", "Dose saisie", "Voie"],
    model.medications.map((m) => [formatDateTime(m.date), e(m.nom), e(m.dosage ?? NA), label(ROUTE_LABELS, m.voie)]),
  );
  const immun = table(
    "Vaccins et vitamines saisis (se reporter au carnet de santé)",
    ["Date", "Type", "Nom", "Dose saisie"],
    model.immunizations.map((i) => [
      `<span class="nowrap">${dateWithYear(i.date)}</span>`,
      i.kind === "vaccin" ? "vaccin" : "vitamine",
      e(i.nom),
      e(i.dosage ?? NA),
    ]),
  );

  // --- Alimentation, couches, sommeil
  const weeklyFeeding = table(
    "Alimentation, moyenne par jour saisi",
    [
      "Semaine",
      "Jours saisis",
      "Tétées par jour",
      "Lait infantile (ml/jour)",
      "Lait maternel au biberon (ml/jour)",
      ...(opt.nonPrecise ? ["Biberon, type non précisé (ml/jour)"] : []),
      ...(opt.autres ? ["Autres biberons : eau, jus (ml/jour)"] : []),
      "Solides par jour",
    ],
    model.weekly.map((w) => [
      e(w.label),
      String(w.feedingDays),
      fmtOpt(w.teteesPerDay),
      fmtOpt(w.laitInfantileMlPerDay, 0),
      fmtOpt(w.laitMaternelBiberonMlPerDay, 0),
      ...(opt.nonPrecise ? [fmtOpt(w.biberonNonPreciseMlPerDay, 0)] : []),
      ...(opt.autres ? [fmtOpt(w.autresBiberonsMlPerDay, 0)] : []),
      fmtOpt(w.solidesPerDay),
    ]),
  );
  const weeklyCare = table(
    "Couches et sommeil, moyenne par jour saisi",
    [
      "Semaine",
      "Couches mouillées par jour",
      "Selles par jour",
      ...(opt.couchesNonPrecisees ? ["Couches sans détail par jour"] : []),
      "Sommeil total (h/jour)",
      "Nuit (h/jour)",
      "Siestes (h/jour)",
      ...(opt.sommeilNonPrecise ? ["Nuit ou sieste non précisé (h/jour)"] : []),
    ],
    model.weekly.map((w) => [
      e(w.label),
      fmtOpt(w.mictionsPerDay),
      fmtOpt(w.sellesPerDay),
      ...(opt.couchesNonPrecisees ? [fmtOpt(w.couchesNonPreciseesPerDay)] : []),
      fmtDur(w.sleepMinutesPerDay),
      fmtDur(w.nightMinutesPerDay),
      fmtDur(w.napMinutesPerDay),
      ...(opt.sommeilNonPrecise ? [fmtDur(w.unspecifiedSleepMinutesPerDay)] : []),
    ]),
  );
  const last7 = table(
    "Détail des 7 derniers jours",
    [
      "Jour",
      "Tétées",
      "Lait infantile (ml)",
      "Lait maternel au biberon (ml)",
      ...(opt.nonPrecise ? ["Biberon, type non précisé (ml)"] : []),
      ...(opt.autres ? ["Autres biberons (ml)"] : []),
      "Solides",
      "Couches mouillées",
      "Selles",
    ],
    model.last7Days.map((d) => [
      `<span class="nowrap">${formatShortDate(d.date)}</span>`,
      ...dailyFeedingCells(d, opt),
      d.diapers ? String(d.diapers.mictions) : NOT_ENTERED,
      d.diapers ? String(d.diapers.selles) : NOT_ENTERED,
    ]),
  );
  const foods = table(
    "Nouveaux aliments",
    ["Date", "Aliment", "Réaction notée", "Allergènes notés"],
    model.newFoods.map((f) => [
      `<span class="nowrap">${formatShortDate(f.date)}</span>`,
      e(f.nom),
      label(REACTION_LABELS, f.reaction),
      e(f.allergenes.join(", ") || NA),
    ]),
  );
  const stools = model.stoolColors.length
    ? `<p>Couleurs des selles telles que saisies${NB}: ${model.stoolColors
        .map((c) => `${e(c.couleur)} (${c.count})`)
        .join(", ")}</p>`
    : `<p class="empty">Aucune couleur de selle saisie.</p>`;
  const cododo = model.cododoCount > 0 ? `<p>Sommeils en cododo saisis${NB}: ${model.cododoCount}</p>` : "";
  const notes = model.parentNotes.trim()
    ? `<p class="notes">${e(model.parentNotes).replace(/\r?\n/g, "<br>")}</p>`
    : `<p class="empty">Aucune note.</p>`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${REPORT_DOCUMENT_TITLE}</title>
<style>
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { font-family: -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif; font-size: 11pt; line-height: 1.3; color: #000; margin: 0; }
h1 { font-size: 16pt; margin: 0 8pt 0 0; min-width: 0; }
.top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; margin: 0 0 2pt; }
.brand { display: flex; flex: none; align-items: center; margin: 0; font-size: 11pt; font-weight: bold; color: #111827; white-space: nowrap; }
.brand img { display: block; flex: none; width: 18pt; height: 18pt; margin-right: 4pt; }
.provenance { font-size: 10pt; color: #111827; margin: 0 0 6pt; }
h2 { font-size: 13pt; margin: 0 0 4pt; border-bottom: 1pt solid #000; padding-bottom: 2pt; }
p { margin: 2pt 0; }
.block { margin: 0 0 8pt; break-inside: avoid; page-break-inside: avoid; }
.splittable { break-inside: auto; page-break-inside: auto; }
.who { font-size: 13pt; }
table { width: 100%; border-collapse: collapse; font-size: 10pt; margin: 4pt 0 6pt; }
caption { text-align: left; font-weight: bold; font-size: 10pt; padding: 2pt 0; }
th, td { border: 0.75pt solid #374151; padding: 2pt 4pt; text-align: left; vertical-align: top; }
thead th { font-weight: bold; vertical-align: bottom; background: #f3f4f6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
td { font-variant-numeric: tabular-nums; }
.nowrap { white-space: nowrap; }
.summary th { width: 45%; }
.facts { margin: 0; padding-left: 14pt; }
.note { font-size: 10pt; color: #374151; }
.empty { color: #374151; }
figure { margin: 6pt 0; break-inside: avoid; page-break-inside: avoid; }
figcaption { font-size: 10pt; }
.made-with { margin-top: 4pt; }
footer { margin-top: 12pt; border-top: 1pt solid #000; padding-top: 4pt; font-size: 10pt; color: #111827; }
</style>
</head>
<body>
<header>
<div class="top">
<h1>${REPORT_DOCUMENT_TITLE}</h1>
<div class="brand"><img src="${REPORT_BRAND_LOGO_DATA_URI}" alt="">${REPORT_BRAND_NAME}</div>
</div>
<p class="provenance">${REPORT_PROVENANCE}</p>
</header>
${section("Enfant", identity)}
${section("Synthèse et qualité des données", summary + quality)}
${section("Croissance", growth, "splittable")}
${section("Allergies signalées", allergies)}
${section("Températures", temps, "splittable")}
${section("Symptômes", symptoms, "splittable")}
${section("Médicaments", meds, "splittable")}
${section("Vaccins et vitamines", immun, "splittable")}
${section("Alimentation, couches et sommeil", weeklyFeeding + weeklyCare + last7 + foods + stools + cododo, "splittable")}
${section("Notes du parent pour le médecin", notes)}
<footer>
<p>${REPORT_DISCLAIMER}</p>
<p>Abréviations${NB}: OMS = Organisation mondiale de la santé${NB}; P = percentile OMS (P3 à P97)${NB}; SA = semaines d'aménorrhée${NB}; ml = millilitres${NB}; kg = kilogrammes${NB}; cm = centimètres. «${NB}Non saisi${NB}»${NB}: rien n'a été saisi ce jour-là dans ce domaine. Un sommeil est compté le jour où il commence.</p>
<p class="made-with">${REPORT_MADE_WITH}</p>
</footer>
</body>
</html>`;
}
