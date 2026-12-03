// utils/pediatricReportGrowthSvg.ts
//
// Courbe de croissance OMS du rapport pour le pédiatre, en SVG généré sur
// l'appareil (rendu net à l'impression, sans librairie). Lisible en noir et
// blanc et photocopiée : rien n'est codé par la seule couleur. P50 en trait
// plein épais, P3/P15/P85/P97 en pointillés, étiquettes directes à droite,
// points de l'enfant en noir. Aucune bande colorée « normale » / « anormale ».

import {
  OMS_MAX_DAY,
  OMS_PERCENTILES,
  type OMSMetric,
  type OMSPercentileKey,
  type OMSSex,
} from "@/constants/omsPercentiles";
import type { GrowthPoint } from "@/utils/pediatricReportAggregate";
import { formatNumber } from "@/utils/pediatricReportAggregate";

const W = 600;
const H = 180;
// Rendu 170 × 50 mm : 1 unité ≈ 0,79 pt ; textes à 13 unités ≈ 10 pt (≥ 9,5 pt).
const PAD = { left: 60, right: 58, top: 14, bottom: 40 };
const FONT = 13;
const LABEL_FONT = 12.5;
const MIN_LABEL_GAP = 14;
const DAYS_PER_MONTH = 30.4375;

export const GROWTH_METRIC_LABELS: Record<OMSMetric, { title: string; unit: string }> = {
  poids: { title: "Poids", unit: "kg" },
  taille: { title: "Taille", unit: "cm" },
  tete: { title: "Périmètre crânien", unit: "cm" },
};

const LINES: { key: OMSPercentileKey; label: string; dash?: string; width: number }[] = [
  { key: "p97", label: "P97", dash: "3 4", width: 1.2 },
  { key: "p85", label: "P85", dash: "8 4", width: 1.2 },
  { key: "p50", label: "P50", width: 2.4 },
  { key: "p15", label: "P15", dash: "8 4", width: 1.2 },
  { key: "p3", label: "P3", dash: "3 4", width: 1.2 },
];

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Pas « rond » (1, 2, 2,5, 5 × 10^n) proche de `raw`. */
function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return nice * pow;
}

/** Abscisse maximale : 6 mois au moins, arrondie au mois supérieur, 24 mois au plus. */
function maxDayFor(points: GrowthPoint[]): number {
  const last = points.reduce((m, p) => Math.max(m, p.ageDays), 0);
  const months = Math.min(24, Math.max(6, Math.ceil((last + 15) / DAYS_PER_MONTH)));
  return Math.min(OMS_MAX_DAY, Math.round(months * DAYS_PER_MONTH));
}

/**
 * SVG d'une courbe (poids, taille ou périmètre crânien) ; null sans sexe connu
 * ou sans aucune mesure dans la plage OMS (0–24 mois).
 */
export function buildGrowthSvg(
  sex: OMSSex | null | undefined,
  metric: OMSMetric,
  points: GrowthPoint[],
): string | null {
  if (!sex || points.length === 0) return null;
  const table = OMS_PERCENTILES[sex][metric];
  const maxDay = maxDayFor(points);

  let yMin = Infinity;
  let yMax = -Infinity;
  for (let d = 0; d <= maxDay; d += 1) {
    yMin = Math.min(yMin, table.p3[d]);
    yMax = Math.max(yMax, table.p97[d]);
  }
  for (const p of points) {
    yMin = Math.min(yMin, p.value);
    yMax = Math.max(yMax, p.value);
  }
  // Graduations rondes (pas de 0,5 / 1 / 2 / 5...) au lieu de valeurs comme 2,7.
  const step = niceStep((yMax - yMin) / 5);
  yMin = Math.floor(yMin / step) * step;
  yMax = Math.ceil(yMax / step) * step;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (day: number) => r1(PAD.left + (day / maxDay) * plotW);
  const y = (v: number) => r1(PAD.top + (1 - (v - yMin) / (yMax - yMin)) * plotH);

  const { title, unit } = GROWTH_METRIC_LABELS[metric];
  const parts: string[] = [];

  // Axes et graduations (mois en abscisse).
  const months = Math.round(maxDay / DAYS_PER_MONTH);
  const monthStep = months > 12 ? 2 : 1;
  for (let m = 0; m <= months; m += monthStep) {
    const xm = x(Math.min(maxDay, m * DAYS_PER_MONTH));
    parts.push(`<line x1="${xm}" y1="${PAD.top}" x2="${xm}" y2="${PAD.top + plotH}" stroke="#d1d5db" stroke-width="0.5"/>`);
    parts.push(`<text x="${xm}" y="${H - PAD.bottom + 16}" font-size="${FONT}" text-anchor="middle" fill="#111827">${m}</text>`);
  }
  for (let v = yMin; v <= yMax + step / 2; v += step) {
    const yv = y(v);
    parts.push(`<line x1="${PAD.left}" y1="${yv}" x2="${PAD.left + plotW}" y2="${yv}" stroke="#e5e7eb" stroke-width="0.5"/>`);
    parts.push(`<text x="${PAD.left - 6}" y="${yv + 4}" font-size="${FONT}" text-anchor="end" fill="#111827">${formatNumber(v, step < 1 ? 1 : 0)}</text>`);
  }
  parts.push(`<rect x="${PAD.left}" y="${PAD.top}" width="${plotW}" height="${plotH}" fill="none" stroke="#111827" stroke-width="0.8"/>`);
  parts.push(`<text x="${PAD.left + plotW / 2}" y="${H - 4}" font-size="${FONT}" text-anchor="middle" fill="#111827">Âge (mois)</text>`);
  parts.push(`<text x="16" y="${PAD.top + plotH / 2}" font-size="${FONT}" text-anchor="middle" fill="#111827" transform="rotate(-90 16 ${PAD.top + plotH / 2})">${title} (${unit})</text>`);

  // Étiquettes à droite : écart minimal entre elles, bornées au cadre (passe
  // descendante puis montante).
  const top = PAD.top + 4;
  const bottom = PAD.top + plotH;
  const ys = LINES.map((line) => y(table[line.key][maxDay]) + 4);
  for (let i = 0; i < ys.length; i += 1) {
    ys[i] = Math.max(ys[i], top, i > 0 ? ys[i - 1] + MIN_LABEL_GAP : -Infinity);
  }
  for (let i = ys.length - 1; i >= 0; i -= 1) {
    ys[i] = Math.min(ys[i], i < ys.length - 1 ? ys[i + 1] - MIN_LABEL_GAP : bottom);
  }
  const labelY: Partial<Record<OMSPercentileKey, number>> = {};
  LINES.forEach((line, i) => {
    labelY[line.key] = ys[i];
  });

  // Courbes de référence OMS (échantillonnées tous les 7 jours).
  for (const line of LINES) {
    const pts: string[] = [];
    for (let d = 0; d <= maxDay; d += 7) pts.push(`${x(d)},${y(table[line.key][d])}`);
    pts.push(`${x(maxDay)},${y(table[line.key][maxDay])}`);
    parts.push(
      `<polyline points="${pts.join(" ")}" fill="none" stroke="#4b5563" stroke-width="${line.width}"${line.dash ? ` stroke-dasharray="${line.dash}"` : ""}/>`,
    );
    parts.push(
      `<text x="${PAD.left + plotW + 5}" y="${r1(labelY[line.key] as number)}" font-size="${LABEL_FONT}" font-weight="700" fill="#111827">${line.label}</text>`,
    );
  }

  // Mesures de l'enfant : points noirs reliés.
  const sorted = [...points].sort((a, b) => a.ageDays - b.ageDays);
  if (sorted.length > 1) {
    parts.push(
      `<polyline points="${sorted.map((p) => `${x(p.ageDays)},${y(p.value)}`).join(" ")}" fill="none" stroke="#000" stroke-width="1.6"/>`,
    );
  }
  for (const p of sorted) {
    // Carré noir : distinct de la médiane P50 en noir et blanc.
    const cx = Math.min(Math.max(x(p.ageDays), PAD.left + 3.5), PAD.left + plotW - 3.5);
    const cy = Math.min(Math.max(y(p.value), PAD.top + 3.5), PAD.top + plotH - 3.5);
    parts.push(`<rect x="${r1(cx - 3.5)}" y="${r1(cy - 3.5)}" width="7" height="7" fill="#000"/>`);
  }

  const desc =
    `${title} de l'enfant (${sorted.length} mesure${sorted.length > 1 ? "s" : ""}) ` +
    `sur les repères OMS P3, P15, P50, P85 et P97, de 0 à ${months} mois.`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="170mm" height="50mm" role="img" aria-labelledby="t-${metric} d-${metric}">` +
    `<title id="t-${metric}">${title} (${unit}), repères OMS</title>` +
    `<desc id="d-${metric}">${desc}</desc>` +
    parts.join("") +
    `</svg>`
  );
}
