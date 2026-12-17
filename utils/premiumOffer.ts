// utils/premiumOffer.ts
// Prices and trial text shown on the Premium screen. Store prices (RevenueCat
// packages) always win over the fallback constants: the price displayed must be
// the price charged (App Store 3.1.2, Google Play subscription policy, French
// consumer law on price display).

export type BillingCycle = "monthly" | "annual" | "lifetime";

/** Shape of the RevenueCat StoreProduct fields we use (keeps this file testable). */
export interface OfferProduct {
  price: number;
  priceString: string;
  currencyCode: string;
  introPrice?: {
    price: number;
    priceString: string;
    periodNumberOfUnits: number;
    periodUnit: string; // "DAY" | "WEEK" | "MONTH" | "YEAR"
  } | null;
}

/**
 * Prix TTC France (board prix du 17/12/2026, 2e passage). Affichés seulement tant
 * que les offres du store ne sont pas chargées. Pas de prix de lancement.
 */
export const FALLBACK_PRICES: Record<BillingCycle, { price: number; label: string }> = {
  monthly: { price: 4.99, label: "4,99 €" },
  annual: { price: 29.99, label: "29,99 €" },
  lifetime: { price: 69.99, label: "69,99 €" },
};

export interface DisplayPrices {
  monthly: string;
  annual: string;
  lifetime: string;
  /** Annual price divided by 12, rounded up to the cent, in the store currency. */
  annualPerMonth: string;
  /**
   * « moins de 2,50 € » when the division is not exact (29,99 / 12 = 2,4992),
   * « 2,50 € » when it is. Never rounds the monthly cost down.
   */
  annualPerMonthPhrase: string;
  /** Saving of the annual plan versus 12 monthly payments, in % (rounded). */
  annualSavingsPercent: number | null;
  /** « 14 jours offerts », only when the annual store product has a free trial. */
  annualTrial: string | null;
  /** True when every price comes from the store. */
  fromStore: boolean;
}

function formatMoney(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency: currencyCode }).format(amount);
  } catch {
    return `${amount.toFixed(currencyDigits(currencyCode)).replace(".", ",")} ${currencyCode}`;
  }
}

/** Decimals the currency is shown with: 2 for EUR, 0 for JPY or CLP. */
function currencyDigits(currencyCode: string): number {
  try {
    return (
      new Intl.NumberFormat("fr-FR", { style: "currency", currency: currencyCode }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** Tolerance on floating-point store prices (29.99 * 100 is 2998.9999…). */
const FLOAT_TOLERANCE = 1e-6;

const UNIT_LABELS: Record<string, [string, string]> = {
  DAY: ["jour", "jours"],
  WEEK: ["semaine", "semaines"],
  MONTH: ["mois", "mois"],
  YEAR: ["an", "ans"],
};

/**
 * « 14 jours offerts » for a free introductory period, null otherwise.
 * Weeks are given in days: the App Store reports the 14-day trial as 2 WEEK,
 * Google Play as 14 DAY, and both must read the same. « offert » also avoids
 * the feminine agreement that « semaines » would need.
 */
export function freeTrialLabel(product: OfferProduct | undefined): string | null {
  const intro = product?.introPrice;
  if (!intro || intro.price !== 0 || intro.periodNumberOfUnits <= 0) return null;
  let n = intro.periodNumberOfUnits;
  let unitKey = intro.periodUnit;
  if (unitKey === "WEEK") {
    n *= 7;
    unitKey = "DAY";
  }
  const labels = UNIT_LABELS[unitKey];
  if (!labels) return null;
  const unit = n > 1 ? labels[1] : labels[0];
  return `${n} ${unit} ${n > 1 ? "offerts" : "offert"}`;
}

export function getDisplayPrices(products: Partial<Record<BillingCycle, OfferProduct>>): DisplayPrices {
  const { monthly, annual, lifetime } = products;
  // The per-month amount is derived from the annual price: its currency must be
  // the annual one (fallback in euros when the annual product is missing).
  const currency = annual?.currencyCode ?? "EUR";
  const monthlyPrice = monthly?.price ?? FALLBACK_PRICES.monthly.price;
  const annualPrice = annual?.price ?? FALLBACK_PRICES.annual.price;
  // Compare like with like: both prices from the store (same currency), or both
  // fallback prices. A store price mixed with a fallback price gives no saving.
  const bothFromStore = !!monthly && !!annual && monthly.currencyCode === annual.currencyCode;
  const neitherFromStore = !monthly && !annual;
  const savings =
    (bothFromStore || neitherFromStore) &&
    Number.isFinite(monthlyPrice) && monthlyPrice > 0 &&
    Number.isFinite(annualPrice) && annualPrice > 0
      ? Math.floor((1 - annualPrice / (monthlyPrice * 12)) * 100 + FLOAT_TOLERANCE) // jamais arrondi vers le haut : −49 %, pas −50 %
      : null;

  // Round up to the smallest shown unit: 29,99 / 12 = 2,4992 → « moins de 2,50 € »,
  // never « 2,49 € » ; 2 990 JPY / 12 = 249,17 → « moins de 250 ¥ », never « 249 ¥ ».
  const scale = 10 ** currencyDigits(currency);
  const exactUnits = (annualPrice * scale) / 12;
  const perMonthUnits = Math.ceil(exactUnits - FLOAT_TOLERANCE);
  const perMonthExact = Math.abs(perMonthUnits - exactUnits) < FLOAT_TOLERANCE;
  const perMonth = formatMoney(perMonthUnits / scale, currency);

  return {
    monthly: monthly?.priceString ?? FALLBACK_PRICES.monthly.label,
    annual: annual?.priceString ?? FALLBACK_PRICES.annual.label,
    lifetime: lifetime?.priceString ?? FALLBACK_PRICES.lifetime.label,
    annualPerMonth: perMonth,
    annualPerMonthPhrase: perMonthExact ? perMonth : `moins de ${perMonth}`,
    annualSavingsPercent: savings !== null && savings > 0 ? savings : null,
    annualTrial: freeTrialLabel(annual),
    fromStore: !!(monthly && annual && lifetime),
  };
}

/** Store name for the user's platform (App Store guideline 2.3.10: no other platform). */
export function storeName(os: string): string {
  return os === "ios" ? "l'App Store" : "Google Play";
}

/** One-line disclosure shown right under the purchase button. */
export function purchaseDisclosure(cycle: BillingCycle, prices: DisplayPrices, os: string): string {
  if (cycle === "lifetime") {
    return `Paiement unique de ${prices.lifetime}, sans renouvellement. Accès Premium pour la durée d'exploitation de SuiviBaby (CGU §9.7).`;
  }
  const amount = cycle === "annual" ? `${prices.annual}/an` : `${prices.monthly}/mois`;
  const start = cycle === "annual" && prices.annualTrial ? `${capitalize(prices.annualTrial)}, puis ${amount}.` : `${amount}.`;
  return `${start} Renouvellement automatique, résiliable à tout moment dans ${storeName(os)} au moins 24 h avant l'échéance.`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
