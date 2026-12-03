// utils/pediatricReportHtml.ts
//
// Gabarit HTML A4 du rapport pour le pédiatre (imprimé par expo-print).
// - CSP stricte : aucune ressource distante, aucun script ; images en data: seulement.
// - Toute saisie libre passe par escapeHtml (prénom, médicaments, notes...).
// - Le titre du document ne contient jamais le prénom (métadonnées du PDF).
// - Tailles en points, contraste élevé, lisible en noir et blanc.
// - Aucune interprétation : pas de couleur d'alerte, pas de « anormal ».

import { escapeHtml } from "@/utils/htmlEscape";
import {
  formatDateTime,
  formatDuration,
  formatLongDate,
  formatNumber,
  formatShortDate,
  type PediatricReportModel,
} from "@/utils/pediatricReportAggregate";
import { buildGrowthSvg, GROWTH_METRIC_LABELS } from "@/utils/pediatricReportGrowthSvg";
import type { OMSMetric } from "@/constants/omsPercentiles";

export const REPORT_DOCUMENT_TITLE = "Rapport pour le pédiatre";

export const REPORT_DISCLAIMER =
  "Document établi à partir de données saisies par les parents, non vérifiées. " +
  "Il ne constitue ni un diagnostic ni un avis médical et ne remplace pas le carnet de santé.";

export const OMS_CARNET_NOTE =
  "Courbes OMS (0 à 24 mois), différentes des courbes du carnet de santé (2018).";

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'";

const NA = "non renseigné";
const e = escapeHtml;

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

const fmtTemp = (v: number) => `${formatNumber(v, 1)} °C`;
const fmtOpt = (v: number | null, decimals = 1) => (v == null ? NA : formatNumber(v, decimals));

function section(title: string, body: string, extraClass = ""): string {
  return `<section class="block ${extraClass}"><h2>${title}</h2>${body}</section>`;
}

function table(caption: string, headers: string[], rows: string[][]): string {
  if (rows.length === 0) return `<p class="empty">${caption}\u00A0: aucune saisie sur la période.</p>`;
  const head = headers.map((h) => `<th scope="col">${h}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  return `<table><caption>${caption}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export function renderPediatricReportHtml(model: PediatricReportModel): string {
  const h = model.header;
  const q = model.quality;

  const identity = [
    `<p class="who"><strong>${e(h.name)}</strong>${h.sex ? `, ${SEX_LABELS[h.sex]}` : ""}</p>`,
    `<p>${h.sex === "female" ? "Née" : h.sex === "male" ? "Né" : "Naissance"} le ${formatLongDate(h.birthDate)}, âge : ${e(h.ageLabel)}${
      h.termWeeks ? ` (naissance prématurée, terme : ${formatNumber(h.termWeeks, 0)} semaines d'aménorrhée)` : ""
    }</p>`,
    `<p>Période : du ${formatLongDate(h.period.from)} au ${formatLongDate(h.period.to)}</p>`,
    `<p>Saisies faites par : ${
      h.authorRoles.length ? h.authorRoles.map((r) => ROLE_LABELS[r] ?? r).join(", ") : NA
    }</p>`,
  ].join("");

  const quality = `<ul class="facts">
    <li>Jours couverts : ${q.daysWithEntries} sur ${q.daysInPeriod}</li>
    <li>Jours sans aucune saisie : ${q.daysWithoutEntries} (absence de saisie, pas absence d'événement)</li>
    ${q.pendingCount > 0 ? `<li>${q.pendingCount} saisie(s) en attente de synchronisation, non incluse(s)</li>` : ""}
    <li>Moyennes calculées sur les jours saisis</li>
    <li>Généré le ${formatDateTime(h.generatedAt)} (heure du téléphone)</li>
  </ul>`;

  const summary = `<table class="summary"><caption>Synthèse de la période</caption><tbody>${model.summary
    .map((s) => `<tr><th scope="row">${e(s.label)}</th><td>${e(s.value)}</td></tr>`)
    .join("")}</tbody></table>`;

  // --- Croissance
  const growthTable = table(
    "Mesures depuis la naissance",
    ["Date", "Âge", "Poids (kg)", "Plage OMS", "Taille (cm)", "Plage OMS", "P. crânien (cm)", "Plage OMS"],
    model.growth.rows.map((r) => [
      formatShortDate(r.date) + ` ${r.date.getFullYear()}`,
      e(r.ageLabel),
      r.poidsKg != null ? formatNumber(r.poidsKg, 3) : NA,
      e(r.bands.poids ?? "—"),
      r.tailleCm != null ? formatNumber(r.tailleCm, 1) : NA,
      e(r.bands.taille ?? "—"),
      r.teteCm != null ? formatNumber(r.teteCm, 1) : NA,
      e(r.bands.tete ?? "—"),
    ]),
  );
  const charts = (["poids", "taille", "tete"] as OMSMetric[])
    .map((m) => {
      const svg = buildGrowthSvg(h.sex, m, model.growth.points[m]);
      return svg ? `<figure>${svg}<figcaption>${GROWTH_METRIC_LABELS[m].title}</figcaption></figure>` : "";
    })
    .join("");
  const growth =
    growthTable +
    `<p class="note">${OMS_CARNET_NOTE} Plages de percentiles seulement, sans interprétation.${
      model.growth.beyondOmsRange ? " Mesures au-delà de 24 mois : hors des repères OMS embarqués." : ""
    }${h.sex ? "" : " Sexe non renseigné : pas de repères OMS."}</p>` +
    charts;

  // --- Santé
  const allergies = model.allergies.length
    ? `<p>${model.allergies.map(e).join(", ")} <span class="note">(signalées par le parent)</span></p>`
    : `<p class="empty">Aucune allergie signalée.</p>`;
  const temps = table(
    "Toutes les températures de la période",
    ["Date et heure", "Température", "Voie de mesure"],
    model.temperatures.map((t) => [formatDateTime(t.date), fmtTemp(t.valeur), e(MODE_LABELS[t.modePrise ?? ""] ?? NA)]),
  );
  const symptoms = table(
    "Symptômes notés par le parent",
    ["Date et heure", "Symptômes", "Intensité notée"],
    model.symptoms.map((s) => [formatDateTime(s.date), e(s.symptomes.join(", ") || NA), e(INTENSITY_LABELS[s.intensite ?? ""] ?? s.intensite ?? NA)]),
  );
  const meds = table(
    "Médicaments (dose recopiée telle que saisie)",
    ["Date et heure", "Médicament", "Dose saisie", "Voie"],
    model.medications.map((m) => [formatDateTime(m.date), e(m.nom), e(m.dosage ?? NA), e(m.voie ?? NA)]),
  );
  const immun = table(
    "Vaccins et vitamines saisis (le carnet de santé fait foi)",
    ["Date", "Type", "Nom", "Dose saisie"],
    model.immunizations.map((i) => [
      formatShortDate(i.date) + ` ${i.date.getFullYear()}`,
      i.kind === "vaccin" ? "vaccin" : "vitamine",
      e(i.nom),
      e(i.dosage ?? NA),
    ]),
  );

  // --- Alimentation, couches, sommeil
  const weekly = table(
    "Moyennes par jour saisi, par semaine",
    ["Semaine", "Jours saisis", "Tétées", "Lait infantile (ml)", "Lait maternel au biberon (ml)", "Solides", "Couches mouillées", "Selles", "Sommeil"],
    model.feeding.weekly.map((w) => [
      e(w.label),
      String(w.daysWithEntries),
      fmtOpt(w.teteesPerDay),
      fmtOpt(w.laitInfantileMlPerDay, 0),
      fmtOpt(w.laitMaternelBiberonMlPerDay, 0),
      fmtOpt(w.solidesPerDay),
      fmtOpt(w.mictionsPerDay),
      fmtOpt(w.sellesPerDay),
      w.sleepMinutesPerDay == null ? NA : formatDuration(w.sleepMinutesPerDay),
    ]),
  );
  const last7 = table(
    "Détail des 7 derniers jours",
    ["Jour", "Tétées", "Lait infantile (ml)", "Lait maternel au biberon (ml)", "Solides"],
    model.feeding.last7Days.map((d) =>
      d.hasEntries
        ? [
            formatShortDate(d.date),
            String(d.tetees),
            formatNumber(d.laitInfantileMl, 0),
            formatNumber(d.laitMaternelBiberonMl, 0),
            String(d.solides),
          ]
        : [formatShortDate(d.date), "non saisi", "non saisi", "non saisi", "non saisi"],
    ),
  );
  const foods = table(
    "Nouveaux aliments",
    ["Date", "Aliment", "Réaction notée", "Allergènes notés"],
    model.feeding.newFoods.map((f) => [
      formatShortDate(f.date),
      e(f.nom),
      e(REACTION_LABELS[f.reaction ?? ""] ?? NA),
      e(f.allergenes.join(", ") || NA),
    ]),
  );
  const stools = model.diapers.stoolColors.length
    ? `<p>Couleurs des selles telles que saisies : ${model.diapers.stoolColors
        .map((c) => `${e(c.couleur)} (${c.count})`)
        .join(", ")}</p>`
    : `<p class="empty">Aucune couleur de selle saisie.</p>`;
  const cododo =
    model.sleep.cododoCount > 0
      ? `<p>Sommeils en cododo saisis : ${model.sleep.cododoCount}</p>`
      : "";
  const notes = model.parentNotes.trim()
    ? `<p class="notes">${e(model.parentNotes).replace(/\n/g, "<br>")}</p>`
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
body { font-family: -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif; font-size: 11pt; line-height: 1.4; color: #000; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 4pt; }
h2 { font-size: 13pt; margin: 0 0 4pt; border-bottom: 1pt solid #000; padding-bottom: 2pt; }
p { margin: 2pt 0; }
.block { margin: 0 0 10pt; break-inside: avoid; page-break-inside: avoid; }
.growth { break-inside: auto; page-break-inside: auto; }
.who { font-size: 13pt; }
table { width: 100%; border-collapse: collapse; font-size: 10pt; margin: 4pt 0 6pt; }
caption { text-align: left; font-weight: bold; font-size: 10pt; padding: 2pt 0; }
th, td { border: 0.75pt solid #374151; padding: 3pt 4pt; text-align: left; vertical-align: top; }
thead th { font-weight: bold; background: #f3f4f6; }
tr { break-inside: avoid; page-break-inside: avoid; }
td:not(:first-child) { font-variant-numeric: tabular-nums; }
.summary th { width: 45%; }
.facts { margin: 0; padding-left: 14pt; }
.note { font-size: 9.5pt; color: #374151; }
.empty { color: #374151; font-style: normal; }
.notes { white-space: normal; }
figure { margin: 6pt 0; break-inside: avoid; page-break-inside: avoid; }
figcaption { font-size: 10pt; font-weight: bold; }
footer { margin-top: 12pt; border-top: 1pt solid #000; padding-top: 4pt; font-size: 9.5pt; color: #111827; }
</style>
</head>
<body>
<h1>${REPORT_DOCUMENT_TITLE}</h1>
${section("Enfant", identity)}
${section("Synthèse et qualité des données", summary + quality)}
${section("Croissance", growth, "growth")}
${section("Allergies signalées", allergies)}
${section("Températures", temps)}
${section("Symptômes", symptoms)}
${section("Médicaments", meds)}
${section("Vaccins et vitamines", immun)}
${section("Alimentation", weekly + last7 + foods)}
${section("Couches et selles", stools)}
${section("Sommeil", cododo || `<p class="note">Durées dans le tableau « Moyennes par jour saisi ».</p>`)}
${section("Notes du parent pour le médecin", notes)}
<footer>
<p>${REPORT_DISCLAIMER}</p>
<p>Abréviations : P = percentile OMS (P3 à P97) ; ml = millilitres ; kg = kilogrammes ; cm = centimètres.</p>
</footer>
</body>
</html>`;
}
