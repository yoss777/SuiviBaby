// services/revenueCatService.ts
// Service wrapper pour RevenuCat — initialisation, achats, restore, listener.

import { Platform } from "react-native";
import Purchases, {
  type CustomerInfo,
  type PurchasesOffering,
  type PurchasesPackage,
  INTRO_ELIGIBILITY_STATUS,
  LOG_LEVEL,
} from "react-native-purchases";
import { auth } from "@/config/firebase";
import { captureServiceError } from "@/utils/errorReporting";
import type { IntroEligibility } from "@/utils/premiumOffer";

// ============================================
// CONFIG
// ============================================

// Clés SDK publiques RevenueCat (projet SuiviBaby, apps créées le 17/12/2026).
// Elles sont faites pour être embarquées dans l'app ; la clé secrète sk_ ne doit jamais être ici.
const RC_API_KEYS: Record<string, string> = {
  ios: "appl_EeoPuHswMjOgYjPafgkiJUixXsT",
  android: "goog_FXjgAWuDzAhYKLkFmcBNVlzOZXd",
  test: "test_BHbHbhlPMXdgMEKwlhISZchIPkO", // Test Store (simulateur uniquement)
};

function getApiKey(): string | null {
  if (__DEV__) {
    // En dev sur simulateur, utiliser la clé test
    return RC_API_KEYS.test;
  }
  const key = Platform.OS === "ios" ? RC_API_KEYS.ios : RC_API_KEYS.android;
  // Ne pas initialiser si la clé est un placeholder
  if (key.includes("PLACEHOLDER")) return null;
  return key;
}

// Entitlement IDs (doivent matcher ceux configurés dans RevenuCat dashboard)
export const ENTITLEMENT_PREMIUM = "premium";
export const ENTITLEMENT_FAMILY = "family";

// ============================================
// INITIALIZATION
// ============================================

let isInitialized = false;
let initPromise: Promise<void> | null = null;
/**
 * Compte Firebase auquel les achats doivent être rattachés. Retenu même quand
 * Purchases.logIn échoue (hors connexion au démarrage) : l'achat et la
 * restauration refont alors l'identification avant de passer par le store.
 */
let expectedAppUserId: string | null = null;

/** Achat ou restauration refusés : RevenueCat n'a pas pu identifier le compte. */
export class RevenueCatIdentityError extends Error {
  readonly isRevenueCatIdentityError = true;
  readonly cause: unknown;
  constructor(cause?: unknown) {
    super("RevenueCat : compte non identifié, achat bloqué");
    this.name = "RevenueCatIdentityError";
    this.cause = cause;
  }
}

/** Sans instanceof : fiable même si la sous-classe d'Error est mal transpilée. */
export function isRevenueCatIdentityError(error: unknown): error is RevenueCatIdentityError {
  return (error as { isRevenueCatIdentityError?: unknown } | null)?.isRevenueCatIdentityError === true;
}

/**
 * Initialise le SDK RevenuCat. À appeler une seule fois au démarrage.
 * Les appels suivants retournent la même promesse (singleton).
 */
export function initRevenueCat(userId?: string): Promise<void> {
  if (isInitialized) return Promise.resolve();
  if (initPromise) return initPromise;

  // Sans await dans le corps, un échec se produit pendant l'appel : remettre
  // initPromise à null dans le catch était aussitôt écrasé et bloquait toute
  // nouvelle tentative jusqu'au redémarrage. On le libère après coup.
  const attempt = (async (): Promise<boolean> => {
    try {
      const apiKey = getApiKey();
      if (!apiKey) {
        console.warn("[RevenueCat] No valid API key for this platform — skipping init");
        return false;
      }

      if (__DEV__) {
        Purchases.setLogLevel(LOG_LEVEL.DEBUG);
      }

      Purchases.configure({
        apiKey,
        appUserID: userId ?? undefined,
      });

      isInitialized = true;
      return true;
    } catch (error) {
      console.error("[RevenueCat] Init failed:", error);
      captureServiceError(error, { service: "revenueCat", operation: "initRevenueCat" });
      return false;
    }
  })();
  initPromise = attempt.then((ok) => {
    if (!ok) initPromise = null;
  });

  return initPromise;
}

/**
 * Identifie l'utilisateur après login (merge anonymous → authenticated).
 */
export async function loginRevenueCat(userId: string): Promise<CustomerInfo | null> {
  expectedAppUserId = userId;
  if (!isInitialized) return null;
  try {
    const { customerInfo } = await Purchases.logIn(userId);
    // Compte changé pendant l'appel : cette réponse ne concerne plus personne.
    if (expectedAppUserId !== userId) return null;
    return customerInfo;
  } catch (error) {
    console.error("[RevenueCat] Login failed:", error);
    captureServiceError(error, { service: "revenueCat", operation: "loginRevenueCat" });
    return null;
  }
}

/**
 * Déconnecte l'utilisateur (retour à anonymous).
 * No-op si l'utilisateur courant est déjà anonyme — sinon le SDK lève
 * "LogOut was called but the current user is anonymous" qui pollue les logs.
 */
export async function logoutRevenueCat(): Promise<void> {
  expectedAppUserId = null;
  if (!isInitialized) return;
  try {
    if (await Purchases.isAnonymous()) return;
    await Purchases.logOut();
  } catch (error) {
    console.error("[RevenueCat] Logout failed:", error);
    captureServiceError(error, { service: "revenueCat", operation: "logoutRevenueCat" });
  }
}

// ============================================
// CUSTOMER INFO
// ============================================

/**
 * Récupère les infos d'abonnement actuelles.
 */
export async function getCustomerInfo(): Promise<CustomerInfo | null> {
  if (!isInitialized) return null;
  try {
    return await Purchases.getCustomerInfo();
  } catch (error) {
    console.error("[RevenueCat] getCustomerInfo failed:", error);
    captureServiceError(error, { service: "revenueCat", operation: "getCustomerInfo" });
    return null;
  }
}

/** Abonnement du store encore en cours (à résilier) et page pour le gérer. */
export interface StoreSubscriptionInfo {
  hasActiveSubscription: boolean;
  /** Page de gestion du store où l'abonnement a été pris (null si inconnue). */
  managementURL: string | null;
}

/**
 * Abonnement renouvelable encore actif, quel que soit le droit affiché : un
 * achat « À vie » peut cohabiter avec un annuel pas encore résilié. Un
 * abonnement résilié mais pas échu compte encore (le store l'affiche).
 */
export function getStoreSubscriptionInfo(customerInfo: CustomerInfo): StoreSubscriptionInfo {
  return {
    hasActiveSubscription: (customerInfo.activeSubscriptions ?? []).length > 0,
    managementURL: customerInfo.managementURL ?? null,
  };
}

/**
 * Vérifie si l'utilisateur a un entitlement actif.
 */
export function hasEntitlement(
  customerInfo: CustomerInfo,
  entitlementId: string
): boolean {
  return customerInfo.entitlements.active[entitlementId]?.isActive === true;
}

/**
 * Détermine le tier à partir des entitlements actifs.
 */
export function getTierFromCustomerInfo(
  customerInfo: CustomerInfo
): "free" | "premium" | "family" {
  if (hasEntitlement(customerInfo, ENTITLEMENT_FAMILY)) return "family";
  if (hasEntitlement(customerInfo, ENTITLEMENT_PREMIUM)) return "premium";
  return "free";
}

/**
 * Détermine le status de l'abonnement.
 */
export function getStatusFromCustomerInfo(
  customerInfo: CustomerInfo
): "active" | "trial" | "expired" | "billing_issue" | "cancelled" {
  const premiumEntitlement =
    customerInfo.entitlements.active[ENTITLEMENT_FAMILY] ??
    customerInfo.entitlements.active[ENTITLEMENT_PREMIUM];

  if (!premiumEntitlement) return "expired";

  if (premiumEntitlement.periodType === "TRIAL") return "trial";

  // Achat à vie : willRenew vaut false et il n'y a pas de date de fin. Ce
  // n'est pas une annulation (le serveur l'enregistre « active ») ; sans ce
  // cas, la règle de droit (utils/premiumEntitlement) le passait en gratuit.
  if (premiumEntitlement.willRenew === false && !premiumEntitlement.expirationDate) return "active";

  // Check billing issue via managementURL or willRenew
  if (premiumEntitlement.willRenew === false) return "cancelled";

  return "active";
}

/**
 * Fin de la période payée de l'abonnement actif (ISO), null pour l'achat à
 * vie ou sans abonnement. Gardée avec la copie locale : un abonnement annulé
 * ne doit plus être vu Premium après cette date, même hors ligne.
 */
export function getExpiresAtFromCustomerInfo(customerInfo: CustomerInfo): string | null {
  const entitlement =
    customerInfo.entitlements.active[ENTITLEMENT_FAMILY] ??
    customerInfo.entitlements.active[ENTITLEMENT_PREMIUM];
  return entitlement?.expirationDate ?? null;
}

/**
 * Détermine le billing period (monthly, annual, lifetime) depuis CustomerInfo.
 */
export function getBillingPeriodFromCustomerInfo(
  customerInfo: CustomerInfo
): "monthly" | "annual" | "lifetime" | "unknown" {
  const entitlement =
    customerInfo.entitlements.active[ENTITLEMENT_FAMILY] ??
    customerInfo.entitlements.active[ENTITLEMENT_PREMIUM];

  if (!entitlement) return "unknown";

  // Sur Google Play, productIdentifier est l'ID de l'abonnement ("premium") :
  // la période est dans le forfait de base (productPlanIdentifier, ex. "annual").
  const productId = [
    entitlement.productIdentifier,
    entitlement.productPlanIdentifier,
  ]
    .filter(Boolean)
    .join(":")
    .toLowerCase();
  if (productId.includes("lifetime")) return "lifetime";
  if (productId.includes("annual")) return "annual";
  if (productId.includes("monthly")) return "monthly";
  return "unknown";
}

// ============================================
// OFFERINGS & PURCHASES
// ============================================

/**
 * Récupère les offerings disponibles (plans + prix localisés).
 */
export async function getOfferings(): Promise<{
  default: PurchasesOffering | null;
  family: PurchasesOffering | null;
}> {
  try {
    // S'assurer que le SDK est initialisé avant d'appeler. Sans clé valide
    // (clés de production pas encore posées), il ne l'est jamais : appeler
    // Purchases lèverait "There is no singleton instance".
    await initRevenueCat();
    if (!isInitialized) return { default: null, family: null };
    const offerings = await Purchases.getOfferings();
    if (!offerings.current) {
      // Pas d'erreur levée, mais l'écran Premium n'a aucun prix à afficher :
      // offre courante absente du tableau de bord ou produits non récupérés.
      captureServiceError(new Error("RevenueCat : offerings.current est null"), {
        service: "revenueCat",
        operation: "getOfferings",
        extra: { reason: "current-null" },
      });
    }
    return {
      default: offerings.current,
      family: offerings.all["family"] ?? null,
    };
  } catch (error) {
    console.error("[RevenueCat] getOfferings failed:", error);
    captureServiceError(error, { service: "revenueCat", operation: "getOfferings" });
    return { default: null, family: null };
  }
}

/**
 * Éligibilité du compte à l'essai gratuit (offre d'introduction) d'un produit.
 * Ne lève jamais : en cas d'erreur, renvoie « unknown », et l'écran affiche
 * alors le prix normal, sans essai.
 * Sur Android, RevenueCat renvoie toujours « unknown » : voir `trialShownFor`.
 */
export async function getIntroEligibility(productId: string): Promise<IntroEligibility> {
  try {
    await initRevenueCat();
    if (!isInitialized) return "unknown";
    const result = await Purchases.checkTrialOrIntroductoryPriceEligibility([productId]);
    switch (result[productId]?.status) {
      case INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE:
        return "eligible";
      case INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_INELIGIBLE:
      case INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS:
        return "ineligible";
      default:
        return "unknown";
    }
  } catch (error) {
    console.error("[RevenueCat] checkTrialOrIntroductoryPriceEligibility failed:", error);
    captureServiceError(error, { service: "revenueCat", operation: "getIntroEligibility" });
    return "unknown";
  }
}

/**
 * Sans cette vérification, un achat fait après un logIn échoué partait sous un
 * identifiant anonyme : le webhook ne savait pas à quel compte l'attribuer
 * (constaté en 1.0.35 après un démarrage hors connexion).
 */
async function ensureIdentified(): Promise<void> {
  // Repli sur la session Firebase : un achat ne part jamais en anonyme si un
  // compte est connecté, même avant le premier loginRevenueCat.
  const userId = expectedAppUserId ?? auth.currentUser?.uid ?? null;
  if (!userId) return;
  try {
    if ((await Purchases.getAppUserID()) === userId) return;
    await Purchases.logIn(userId);
    if ((await Purchases.getAppUserID()) !== userId) {
      throw new Error("RevenueCat : logIn sans effet");
    }
  } catch (error) {
    captureServiceError(error, { service: "revenueCat", operation: "ensureIdentified" });
    throw new RevenueCatIdentityError(error);
  }
}

/**
 * Achète un package (déclenche le flow natif Apple/Google).
 */
export async function purchasePackage(
  pkg: PurchasesPackage
): Promise<{ success: boolean; customerInfo: CustomerInfo | null }> {
  try {
    await initRevenueCat();
    if (!isInitialized) {
      throw new Error("RevenueCat non configuré : achat impossible");
    }
    await ensureIdentified();
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return { success: true, customerInfo };
  } catch (error: any) {
    if (error.userCancelled) {
      // L'utilisateur a annulé — pas une erreur
      return { success: false, customerInfo: null };
    }
    console.error("[RevenueCat] Purchase failed:", error);
    if (!isRevenueCatIdentityError(error)) {
      captureServiceError(error, { service: "revenueCat", operation: "purchasePackage" });
    }
    throw error;
  }
}

/**
 * Restaure les achats précédents (obligatoire Apple/Google).
 */
/**
 * RevenueCat error code returned by a restore when the store receipt already
 * belongs to another App User ID and the project's restore behavior is
 * "Keep with original App User ID" (PURCHASES_ERROR_CODE.RECEIPT_ALREADY_IN_USE_ERROR).
 */
const RECEIPT_ALREADY_IN_USE_ERROR_CODE = "7";

/** The store purchase belongs to another SuiviBaby account on this device. */
export function isReceiptOwnedByAnotherAccount(error: unknown): boolean {
  const code = (error as { code?: string | number } | null)?.code;
  return code !== undefined && String(code) === RECEIPT_ALREADY_IN_USE_ERROR_CODE;
}

export type RestoreFailureKind = "other-account" | "network" | "configuration" | "other";

const OTHER_ACCOUNT_CODES = new Set(["7", "13"]);
const NETWORK_CODES = new Set(["10", "32", "35"]);
const CONFIGURATION_CODES = new Set(["11", "14", "23"]);

/** Cause d'un échec de « Restaurer mes achats » (codes RevenueCat). */
export function classifyRestoreError(error: unknown): RestoreFailureKind {
  // L'identification se refait en ligne : son échec est presque toujours réseau.
  if (isRevenueCatIdentityError(error)) {
    const kind = classifyRestoreError(error.cause);
    return kind === "other" ? "network" : kind;
  }
  const raw = (error as { code?: string | number } | null | undefined)?.code;
  const code = raw === undefined || raw === null ? "" : String(raw);
  const readable = String(
    (error as { userInfo?: { readableErrorCode?: unknown } } | null | undefined)?.userInfo
      ?.readableErrorCode ?? "",
  );
  if (OTHER_ACCOUNT_CODES.has(code)) return "other-account";
  if (NETWORK_CODES.has(code) || readable === "NETWORK_ERROR" || readable === "OFFLINE_CONNECTION_ERROR") {
    return "network";
  }
  if (CONFIGURATION_CODES.has(code)) return "configuration";
  return "other";
}

/** Aussi utilisé quand RevenueCat n'est pas configuré (restorePurchases renvoie null). */
export const RESTORE_NOT_CONFIGURED_MESSAGE =
  "La restauration des achats n'est pas disponible pour le moment. Réessayez plus tard ou contactez le support si le problème persiste.";

export function restoreFailureMessage(kind: RestoreFailureKind): { title: string; message: string } {
  switch (kind) {
    case "other-account":
      return {
        title: "Abonnement lié à un autre compte",
        message:
          "Cet abonnement est rattaché à un autre compte SuiviBaby. Connectez-vous avec le compte qui a effectué l'achat pour en profiter.",
      };
    case "network":
      return {
        title: "Connexion indisponible",
        message: "Impossible de restaurer les achats : vérifiez votre connexion internet puis réessayez.",
      };
    case "configuration":
      return { title: "Restauration indisponible", message: RESTORE_NOT_CONFIGURED_MESSAGE };
    default:
      return {
        title: "Erreur",
        message: "La restauration des achats a échoué. Réessayez, ou contactez le support si le problème persiste.",
      };
  }
}

/**
 * Retourne null quand RevenueCat n'est pas configuré (clé absente) : l'appelant
 * doit l'annoncer, pas rester muet.
 */
export async function restorePurchases(): Promise<CustomerInfo | null> {
  try {
    await initRevenueCat();
    if (!isInitialized) return null;
    await ensureIdentified();
    return await Purchases.restorePurchases();
  } catch (error) {
    console.error("[RevenueCat] Restore failed:", error);
    if (!isRevenueCatIdentityError(error)) {
      captureServiceError(error, { service: "revenueCat", operation: "restorePurchases" });
    }
    throw error;
  }
}

// ============================================
// LISTENER
// ============================================

/**
 * Ajoute un listener pour les changements d'abonnement en temps réel.
 * Retourne une fonction pour retirer le listener.
 */
export function addCustomerInfoListener(
  callback: (info: CustomerInfo) => void
): () => void {
  if (!isInitialized) return () => {};
  Purchases.addCustomerInfoUpdateListener(callback);
  return () => {
    Purchases.removeCustomerInfoUpdateListener(callback);
  };
}
