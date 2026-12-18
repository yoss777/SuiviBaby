// contexts/PremiumContext.tsx
// État global du statut Premium de l'utilisateur.
// Gère le cache offline (AsyncStorage TTL 7j), le mode dev toggle,
// et fusionne RevenueCat (achats en store) avec Firestore (droits hors store).

import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { listenToSubscriptionDoc } from "@/services/userRepository";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { useAuth } from "@/contexts/AuthContext";
import {
  initRevenueCat,
  loginRevenueCat,
  logoutRevenueCat,
  getTierFromCustomerInfo,
  getStatusFromCustomerInfo,
  getBillingPeriodFromCustomerInfo,
  getExpiresAtFromCustomerInfo,
  getStoreSubscriptionInfo,
  addCustomerInfoListener,
  type StoreSubscriptionInfo,
} from "@/services/revenueCatService";
import { captureServiceError } from "@/utils/errorReporting";
import {
  entitledTier,
  mergeSubscriptionSources,
  msUntilEntitlementEnds,
  type SourceSnapshot,
} from "@/utils/premiumEntitlement";

// ============================================
// TYPES
// ============================================

export type PremiumTier = "free" | "premium" | "family";

export type PremiumFeature =
  | "unlimited_history"
  | "pdf_export"
  | "unlimited_voice"
  | "unlimited_sharing"
  | "advanced_stats"
  | "oms_curves"
  | "ai_insights"
  | "widgets"
  | "night_mode_premium" // night mode de base est gratuit, features premium la nuit
  | "pediatre_report"
  | "milestones_capsule";

export type SubscriptionStatus =
  | "active"
  | "trial"
  | "expired"
  | "billing_issue"
  | "cancelled"
  | "grandfathered";

interface SubscriptionData {
  tier: PremiumTier;
  status: SubscriptionStatus;
  billingPeriod?: BillingPeriod;
  expiresAt?: string;
  grandfathered?: boolean;
  startDate?: string;
}

export type BillingPeriod = "monthly" | "annual" | "lifetime" | "unknown";

interface PremiumContextValue {
  tier: PremiumTier;
  status: SubscriptionStatus;
  billingPeriod: BillingPeriod;
  isPremium: boolean;
  isFamily: boolean;
  isGrandfathered: boolean;
  isTrial: boolean;
  hasBillingIssue: boolean;
  checkFeatureAccess: (feature: PremiumFeature) => boolean;
  /** Mode dev uniquement — toggle pour simuler Premium */
  devOverrideTier: (tier: PremiumTier | null) => void;
  devOverrideBilling: (period: BillingPeriod | null) => void;
  isLoading: boolean;
  /**
   * Abonnement du store en cours, d'après RevenueCat. null tant que RevenueCat
   * n'a pas répondu (hors connexion, compte pas encore identifié).
   */
  storeSubscription: StoreSubscriptionInfo | null;
}

// ============================================
// FEATURE ACCESS MAP
// ============================================

const PREMIUM_FEATURES: Set<PremiumFeature> = new Set([
  "unlimited_history",
  "pdf_export",
  "unlimited_voice",
  "unlimited_sharing",
  "ai_insights",
  "widgets",
  "pediatre_report",
  "milestones_capsule",
]);

// Fonctionnalités gratuites pour tous (décision Q7, 2026-11-07) : gardées dans
// le type PremiumFeature pour ne rien casser, mais jamais bloquées.
// Partage illimité pour tous depuis le 2026-11-11.
const FREE_FEATURES: ReadonlySet<PremiumFeature> = new Set<PremiumFeature>(["advanced_stats", "oms_curves", "unlimited_sharing"]);

/** Vrai si la fonctionnalité est accessible à tous, quel que soit l'abonnement. */
export function isAlwaysFreeFeature(feature: PremiumFeature): boolean {
  return FREE_FEATURES.has(feature);
}

// Features réservées au tier Family (offre Famille plus proposée à la vente,
// produits conservés dans les stores pour les abonnés existants)
const FAMILY_ONLY_FEATURES: Set<PremiumFeature> = new Set([
  // Pour l'instant, family = premium + 5 comptes liés.
  // Les features family-only seront ajoutées ici.
]);

// ============================================
// CACHE
// ============================================

const CACHE_KEY = "@suivibaby_premium_cache";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours

interface CachedPremiumState {
  /** Account the state belongs to: several accounts can share a device. */
  uid: string;
  tier: PremiumTier;
  status: SubscriptionStatus;
  grandfathered: boolean;
  /** Fin de la période payée : sans elle, un abonné annulé restait Premium hors ligne. */
  expiresAt?: string | null;
  billingPeriod?: BillingPeriod;
  cachedAt: number;
}

async function loadCache(uid: string): Promise<CachedPremiumState | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const cached: CachedPremiumState = JSON.parse(raw);
    // Another account's tier must never leak (legacy entries have no uid).
    if (cached.uid !== uid) return null;
    if (Date.now() - cached.cachedAt > CACHE_TTL_MS) return null;
    return cached;
  } catch {
    return null;
  }
}

async function saveCache(state: Omit<CachedPremiumState, "cachedAt">) {
  try {
    await AsyncStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ ...state, cachedAt: Date.now() })
    );
  } catch (error) {
    // Sans copie locale, le droit n'est plus connu hors ligne : on le signale.
    captureServiceError(error, { service: "premium", operation: "saveCache" });
  }
}

// ============================================
// CONTEXT
// ============================================

const PremiumContext = createContext<PremiumContextValue | null>(null);

export function PremiumProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser } = useAuth();
  // Deux sources tenues à part puis fusionnées (mergeSubscriptionSources) :
  // un « free » RevenueCat ne doit pas effacer un droit Firestore ouvert
  // (parrainage, attribution manuelle).
  const [rcSnap, setRcSnap] = useState<SourceSnapshot | null>(null);
  const [storeSubscription, setStoreSubscription] = useState<StoreSubscriptionInfo | null>(null);
  const [fsSnap, setFsSnap] = useState<SourceSnapshot | null>(null);
  const [cachedSnap, setCachedSnap] = useState<SourceSnapshot | null>(null);
  const [grandfathered, setGrandfathered] = useState(false);
  // Réévalue le droit quand la période payée d'un abonné annulé se termine.
  const [entitlementClock, setEntitlementClock] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [devOverride, setDevOverride] = useState<PremiumTier | null>(null);
  const [devBillingOverride, setDevBillingOverride] = useState<BillingPeriod | null>(null);
  const uid = firebaseUser?.uid ?? null;

  // Step 1: Init RevenuCat SDK on mount (no user yet)
  useEffect(() => {
    initRevenueCat().catch(() => {});
  }, []);

  // Step 2: When user changes, listen to RevenueCat and Firestore together
  useEffect(() => {
    setRcSnap(null);
    setStoreSubscription(null);
    setFsSnap(null);
    setCachedSnap(null);
    setGrandfathered(false);
    if (!uid) {
      setIsLoading(false);
      logoutRevenueCat().catch(() => {});
      return;
    }
    setIsLoading(true);

    let cancelled = false;
    // Set once RevenuCat or Firestore answered: the cache must not override it.
    let liveResolved = false;

    // Instant state from this account's cache while RevenuCat / Firestore load.
    loadCache(uid).then((cached) => {
      if (cancelled || liveResolved || !cached) return;
      setCachedSnap({
        tier: cached.tier,
        status: cached.status,
        expiresAt: cached.expiresAt ?? null,
        billingPeriod: cached.billingPeriod ?? "unknown",
      });
      setGrandfathered(cached.grandfathered);
    });

    // Compte RevenueCat identifié par logIn(uid) (voir tryLogin).
    let rcIdentified = false;
    const applyRc = (info: Parameters<typeof getTierFromCustomerInfo>[0]) => {
      liveResolved = true;
      setRcSnap({
        tier: getTierFromCustomerInfo(info),
        status: getStatusFromCustomerInfo(info),
        billingPeriod: getBillingPeriodFromCustomerInfo(info),
        expiresAt: getExpiresAtFromCustomerInfo(info),
      });
      // Abonnement du store : seulement une fois le compte identifié. Une info
      // émise avant logIn (identifiant anonyme ou compte précédent) masquerait
      // à tort le lien de résiliation d'un abonné.
      if (rcIdentified) {
        const next = getStoreSubscriptionInfo(info);
        setStoreSubscription((prev) =>
          prev &&
          prev.hasActiveSubscription === next.hasActiveSubscription &&
          prev.managementURL === next.managementURL
            ? prev
            : next,
        );
      }
    };

    // Connexion RevenueCat avec le uid Firebase. null : SDK absent ou échec
    // (hors connexion au démarrage) ; Firestore décide seul en attendant.
    // Retentée à chaque retour au premier plan jusqu'à réussir ; l'achat, lui,
    // refait l'identification (ensureIdentified) et ne part jamais en anonyme.
    let loginInFlight = false;
    const tryLogin = async () => {
      if (rcIdentified || loginInFlight) return;
      loginInFlight = true;
      try {
        const customerInfo = await loginRevenueCat(uid);
        if (cancelled) return;
        if (customerInfo) {
          rcIdentified = true;
          applyRc(customerInfo);
          setIsLoading(false);
        }
      } catch (error) {
        captureServiceError(error, { service: "premium", operation: "revenueCatLogin" });
      } finally {
        loginInFlight = false;
      }
    };
    tryLogin();
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") tryLogin();
    });

    // RevenuCat real-time listener
    const removeRCListener = addCustomerInfoListener((info) => {
      if (cancelled) return;
      applyRc(info);
    });

    // Firestore : droits hors store et statut historique (absents de RevenueCat).
    const unsubFirestore = listenToSubscriptionDoc(
      uid,
      (snap) => {
        if (cancelled) return;
        liveResolved = true;
        if (snap.exists()) {
          const data = snap.data() as SubscriptionData;
          // ISO (écrit par le webhook RevenueCat) ; Timestamp Firestore accepté par prudence.
          const rawExpires = data.expiresAt as unknown;
          const docExpiresAt =
            typeof rawExpires === "string"
              ? rawExpires
              : rawExpires && typeof (rawExpires as { toDate?: () => Date }).toDate === "function"
                ? (rawExpires as { toDate: () => Date }).toDate().toISOString()
                : null;
          setFsSnap({
            tier: data.tier ?? "free",
            status: data.status ?? "active",
            billingPeriod: data.billingPeriod ?? "unknown",
            expiresAt: docExpiresAt,
          });
          // Même lecture que le serveur (subscriptionStateFrom).
          setGrandfathered(data.grandfathered === true || data.status === "grandfathered");
        } else {
          // Aucun document : la copie locale n'a plus cours.
          setFsSnap(null);
          setCachedSnap(null);
          setGrandfathered(false);
        }
        setIsLoading(false);
      },
      (error: unknown) => {
        // Copie locale gardée faute de mieux : on le signale.
        captureServiceError(error, { service: "premium", operation: "subscriptionListener" });
        if (!cancelled) setIsLoading(false);
      }
    );

    return () => {
      cancelled = true;
      appStateSub.remove();
      removeRCListener();
      unsubFirestore();
    };
  }, [uid]);

  const merged = useMemo(
    () => (rcSnap || fsSnap ? mergeSubscriptionSources(rcSnap, fsSnap) : cachedSnap),
    // entitlementClock : recalcul à l'échéance d'une des sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rcSnap, fsSnap, cachedSnap, entitlementClock],
  );
  const tier: PremiumTier = merged?.tier ?? "free";
  const status: SubscriptionStatus = merged?.status ?? "active";
  const expiresAt = merged?.expiresAt ?? null;
  const billingPeriod: BillingPeriod = merged?.billingPeriod ?? "unknown";

  // Copie locale : l'état fusionné, jamais celui d'une seule source.
  useEffect(() => {
    if (!uid || (!rcSnap && !fsSnap)) return;
    saveCache({ uid, tier, status, grandfathered, expiresAt, billingPeriod });
  }, [uid, rcSnap, fsSnap, tier, status, grandfathered, expiresAt, billingPeriod]);

  // Abonné annulé : l'écran repasse en gratuit (ou sur l'autre source) à la
  // fin de la période payée, même app ouverte. setTimeout plafonné (~24,8 j).
  useEffect(() => {
    const remaining = msUntilEntitlementEnds({ tier, status, expiresAt });
    if (remaining === null) return;
    const timer = setTimeout(
      () => setEntitlementClock((n) => n + 1),
      Math.min(remaining + 1000, 2_000_000_000),
    );
    return () => clearTimeout(timer);
  }, [tier, status, expiresAt, entitlementClock]);

  const grantedTier = useMemo(
    () => entitledTier({ tier, status, expiresAt }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tier, status, expiresAt, entitlementClock],
  );
  const effectiveTier = devOverride ?? grantedTier;

  const isPremium = effectiveTier === "premium" || effectiveTier === "family";
  const isFamily = effectiveTier === "family";
  const isTrial = status === "trial";
  const hasBillingIssue = status === "billing_issue";

  const checkFeatureAccess = useCallback(
    (feature: PremiumFeature): boolean => {
      if (isAlwaysFreeFeature(feature)) return true;

      // Grandfathered users keep existing features but not new Premium ones
      if (grandfathered && !devOverride) {
        // Grandfathered = accès historique illimité + partage illimité + export PDF
        // Mais PAS : IA, widgets, rapport pédiatre, capsules
        const grandfatheredFeatures: Set<PremiumFeature> = new Set([
          "unlimited_history",
          "pdf_export",
          "unlimited_voice",
          "unlimited_sharing",
        ]);
        if (grandfatheredFeatures.has(feature)) return true;
      }

      // Free tier — no premium features
      if (!isPremium) return false;

      // Family-only check
      if (FAMILY_ONLY_FEATURES.has(feature) && !isFamily) return false;

      // Premium or Family — all premium features
      return PREMIUM_FEATURES.has(feature);
    },
    [isPremium, isFamily, grandfathered, devOverride]
  );

  const effectiveBilling = devBillingOverride ?? billingPeriod;

  const devOverrideTier = useCallback((newTier: PremiumTier | null) => {
    if (__DEV__) {
      setDevOverride(newTier);
    }
  }, []);

  const devOverrideBilling = useCallback((period: BillingPeriod | null) => {
    if (__DEV__) {
      setDevBillingOverride(period);
    }
  }, []);

  const value = useMemo<PremiumContextValue>(
    () => ({
      tier: effectiveTier,
      status,
      billingPeriod: effectiveBilling,
      isPremium,
      isFamily,
      isGrandfathered: grandfathered,
      isTrial,
      hasBillingIssue,
      checkFeatureAccess,
      devOverrideTier,
      devOverrideBilling,
      isLoading,
      storeSubscription,
    }),
    [effectiveTier, status, effectiveBilling, isPremium, isFamily, grandfathered, isTrial, hasBillingIssue, checkFeatureAccess, devOverrideTier, devOverrideBilling, isLoading, storeSubscription]
  );

  return (
    <PremiumContext.Provider value={value}>{children}</PremiumContext.Provider>
  );
}

export function usePremium(): PremiumContextValue {
  const context = useContext(PremiumContext);
  if (!context) {
    throw new Error("usePremium must be used within PremiumProvider");
  }
  return context;
}
