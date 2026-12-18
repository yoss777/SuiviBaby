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
  /**
   * « 14 jours offerts », only when the annual store product has a free trial
   * and the account is eligible to it (see `trialShownFor`).
   */
  annualTrial: string | null;
  /** Length of that trial, to date the first charge; null without a trial. */
  annualTrialPeriod: TrialPeriod | null;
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

export interface TrialPeriod {
  units: number;
  unit: string; // "DAY" | "WEEK" | "MONTH" | "YEAR"
}

/** Éligibilité du compte à l'essai gratuit, telle que RevenueCat la renvoie. */
export type IntroEligibility = "eligible" | "ineligible" | "unknown";

/**
 * Faut-il annoncer l'essai gratuit ?
 * - iOS : seulement si l'App Store confirme que le compte y a droit. Un compte
 *   qui a déjà eu un essai ou un abonnement dans le groupe n'y a plus droit ;
 *   avec un statut inconnu, une erreur ou pendant la vérification, on affiche le
 *   prix normal plutôt qu'un essai qui ne serait pas accordé.
 * - Android : RevenueCat renvoie toujours « inconnu », mais Google Play ne
 *   renvoie dans le produit que les offres auxquelles le compte a droit :
 *   l'essai présent dans le produit suffit.
 */
export function trialShownFor(os: string, eligibility: IntroEligibility | null): boolean {
  if (os !== "ios") return true;
  return eligibility === "eligible";
}

/** Free introductory period of the product, null when there is none. */
function freeTrialPeriod(product: OfferProduct | undefined): TrialPeriod | null {
  const intro = product?.introPrice;
  if (!intro || intro.price !== 0 || intro.periodNumberOfUnits <= 0) return null;
  if (!UNIT_LABELS[intro.periodUnit]) return null;
  return { units: intro.periodNumberOfUnits, unit: intro.periodUnit };
}

/**
 * « 14 jours offerts » for a free introductory period the account is eligible
 * to (`trialEligible`), null otherwise.
 * Weeks are given in days: the App Store reports the 14-day trial as 2 WEEK,
 * Google Play as 14 DAY, and both must read the same. « offert » also avoids
 * the feminine agreement that « semaines » would need.
 */
export function freeTrialLabel(product: OfferProduct | undefined, trialEligible: boolean): string | null {
  if (!trialEligible) return null;
  const period = freeTrialPeriod(product);
  if (!period) return null;
  let n = period.units;
  let unitKey = period.unit;
  if (unitKey === "WEEK") {
    n *= 7;
    unitKey = "DAY";
  }
  const labels = UNIT_LABELS[unitKey];
  if (!labels) return null;
  const unit = n > 1 ? labels[1] : labels[0];
  return `${n} ${unit} ${n > 1 ? "offerts" : "offert"}`;
}

export function getDisplayPrices(
  products: Partial<Record<BillingCycle, OfferProduct>>,
  options: { trialEligible: boolean },
): DisplayPrices {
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
    annualTrial: freeTrialLabel(annual, options.trialEligible),
    annualTrialPeriod: options.trialEligible ? freeTrialPeriod(annual) : null,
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

/**
 * Lien « Résilier mon abonnement » : masqué seulement pour un détenteur de
 * « À vie » dont RevenueCat (compte identifié) confirme qu'aucun abonnement
 * ne court. Dans tous les autres cas (abonné, période de grâce, RevenueCat
 * muet), il reste affiché : cacher une résiliation possible serait pire
 * qu'un lien inutile.
 */
export function showCancelSubscriptionLink(
  tier: string | null | undefined,
  holdsLifetime: boolean,
  storeSubscription: { hasActiveSubscription: boolean } | null,
): boolean {
  if (!tier || tier === "free") return false;
  if (!holdsLifetime || !storeSubscription) return true;
  return storeSubscription.hasActiveSubscription;
}

const STORE_SUBSCRIPTION_PAGES: Record<"ios" | "android", string> = {
  ios: "https://apps.apple.com/account/subscriptions",
  android: "https://play.google.com/store/account/subscriptions",
};

/**
 * Page du store où résilier : celle donnée par RevenueCat si c'est bien une
 * page Apple ou Google en https, sinon celle de l'appareil.
 */
export function cancelSubscriptionUrl(managementURL: string | null | undefined, os: string): string {
  const fallback = os === "ios" ? STORE_SUBSCRIPTION_PAGES.ios : STORE_SUBSCRIPTION_PAGES.android;
  if (!managementURL) return fallback;
  try {
    const url = new URL(managementURL);
    const trusted = url.protocol === "https:" &&
      ["apps.apple.com", "play.google.com"].includes(url.hostname);
    return trusted ? managementURL : fallback;
  } catch {
    return fallback;
  }
}

/** Page générique du store de l'appareil (repli si la page donnée ne s'ouvre pas). */
export function defaultSubscriptionPage(os: string): string {
  return os === "ios" ? STORE_SUBSCRIPTION_PAGES.ios : STORE_SUBSCRIPTION_PAGES.android;
}

/** Détenteur de « À vie » sans abonnement à résilier : où demander un remboursement. */
export const LIFETIME_NOTHING_TO_CANCEL =
  "Aucun abonnement à résilier : l'achat « À vie » ne se renouvelle pas. Pour un achat effectué à partir du 2 janvier 2027, vous pouvez, dans les 14 jours suivant l'achat, vous rétracter avec le lien « Se rétracter du contrat ici » ou sur suivibaby.com/retractation ; ensuite, écrivez à support@suivibaby.com.";

/**
 * Détenteur de « À vie » : plus aucune formule à lui vendre (un abonnement
 * en plus serait prélevé pour rien).
 */
export function ownsLifetime(tier: string | null | undefined, billing: string | null | undefined): boolean {
  return !!tier && tier !== "free" && billing === "lifetime";
}

/**
 * Abonné (annuel ou mensuel) qui achète « À vie » : le store ne résilie pas
 * l'abonnement en cours, il continuerait d'être prélevé. Null sinon.
 */
export function lifetimeOverSubscriptionNotice(
  currentBilling: string | null | undefined,
  os: string,
): string | null {
  if (currentBilling !== "annual" && currentBilling !== "monthly") return null;
  const formule = currentBilling === "annual" ? "annuel" : "mensuel";
  return `Votre abonnement ${formule} continuera d'être facturé : résiliez-le dans ${storeName(os)} après l'achat pour ne pas payer deux fois.`;
}

/** Date of the end of a trial started at `now` (local calendar). */
export function trialEndDate(now: Date, period: TrialPeriod): Date {
  const end = new Date(now.getTime());
  switch (period.unit) {
    case "DAY":
      end.setDate(end.getDate() + period.units);
      break;
    case "WEEK":
      end.setDate(end.getDate() + period.units * 7);
      break;
    case "MONTH":
    case "YEAR": {
      // Borné au dernier jour du mois : 31/01 + 1 mois = 28 ou 29/02, pas 03/03.
      const months = period.unit === "MONTH" ? period.units : period.units * 12;
      const day = end.getDate();
      end.setDate(1);
      end.setMonth(end.getMonth() + months);
      const lastDay = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate();
      end.setDate(Math.min(day, lastDay));
      break;
    }
  }
  return end;
}

/** JJ/MM/AAAA, sans dépendre de la locale de l'appareil. */
export function formatDateFr(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${date.getFullYear()}`;
}

/**
 * Date et montant du premier prélèvement, sous le bouton d'achat (D1 du board) :
 * - annuel avec essai : le jour de la fin de l'essai ;
 * - annuel sans essai, mensuel : aujourd'hui ;
 * - à vie : paiement unique aujourd'hui.
 * `now` est passé en paramètre pour les tests.
 */
export function firstChargeNotice(cycle: BillingCycle, prices: DisplayPrices, now: Date): string {
  if (cycle === "lifetime") {
    return `Prélevé aujourd'hui : ${prices.lifetime}, en une seule fois.`;
  }
  if (cycle === "annual" && prices.annualTrialPeriod) {
    const date = formatDateFr(trialEndDate(now, prices.annualTrialPeriod));
    return `Premier prélèvement de ${prices.annual} le ${date}, sauf résiliation avant.`;
  }
  return `Prélevé aujourd'hui : ${cycle === "annual" ? prices.annual : prices.monthly}.`;
}

/**
 * La ligne « À vie » ne s'affiche pas quand les offres du store sont chargées
 * sans achat à vie : on ne propose pas un produit qui n'existe pas. Pendant le
 * chargement ou après un échec, elle reste visible (prix de repli) mais le
 * bouton d'achat est désactivé.
 */
export function showLifetimeOption(offersStatus: OffersStatus, hasLifetimePackage: boolean): boolean {
  return offersStatus !== "loaded" || hasLifetimePackage;
}

/** Chargement des offres RevenueCat sur l'écran Premium. */
export type OffersStatus = "loading" | "loaded" | "error";

/** Achat possible seulement avec les vrais prix du store. */
export function canPurchase(offersStatus: OffersStatus): boolean {
  return offersStatus === "loaded";
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
