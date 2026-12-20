// services/promoService.ts
// Fetches promotions and manages user promo state from Firestore

import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { httpsCallable } from "@/config/callable";
import { auth, db, functions } from "../config/firebase";
import { captureServiceError } from "@/utils/errorReporting";
import { createEmailNotVerifiedError, isEmailNotVerifiedError } from "@/utils/emailVerification";
import type { Promotion, UserPromos } from "@/types/promo";
import { DEFAULT_USER_PROMOS } from "@/types/promo";

const getUserId = () => {
  const user = auth.currentUser;
  if (!user) throw new Error("Utilisateur non connecté");
  return user.uid;
};

// ============================================
// PROMOTIONS
// ============================================

/**
 * Fetch active promotions for a given baby age.
 * Filters by date validity and age range client-side.
 */
export async function fetchActivePromos(
  ageMonths: number,
): Promise<Promotion[]> {
  try {
    const ref = collection(db, "promotions");
    const q = query(ref, where("active", "==", true), limit(20));
    const snapshot = await getDocs(q);
    const now = new Date();

    return snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }) as Promotion)
      .filter((p) => {
        // Check date validity
        const start = p.startDate instanceof Timestamp
          ? p.startDate.toDate()
          : new Date(p.startDate as unknown as string);
        const end = p.endDate instanceof Timestamp
          ? p.endDate.toDate()
          : new Date(p.endDate as unknown as string);
        if (now < start || now > end) return false;

        // Check age range (if specified)
        if (p.ageMinMonths != null && ageMonths < p.ageMinMonths) return false;
        if (p.ageMaxMonths != null && ageMonths > p.ageMaxMonths) return false;

        return true;
      })
      .sort((a, b) => a.priority - b.priority);
  } catch (e) {
    console.error("[promoService] fetchActivePromos error:", e);
    captureServiceError(e, { service: "promo", operation: "fetchActivePromos" });
    return [];
  }
}

/**
 * Fetch a single promotion by ID
 */
export async function fetchPromoById(
  promoId: string,
): Promise<Promotion | null> {
  try {
    const docRef = doc(db, "promotions", promoId);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) return null;
    return { id: docSnap.id, ...docSnap.data() } as Promotion;
  } catch (e) {
    console.error("[promoService] fetchPromoById error:", e);
    captureServiceError(e, { service: "promo", operation: "fetchPromoById" });
    return null;
  }
}

// ============================================
// USER PROMO STATE
// ============================================

/**
 * Get the user's promo state
 */
export async function getUserPromoState(): Promise<UserPromos> {
  try {
    const userId = getUserId();
    const docRef = doc(db, "user_promos", userId);
    const docSnap = await getDoc(docRef);

    let state: UserPromos;
    if (docSnap.exists()) {
      state = { ...DEFAULT_USER_PROMOS, ...docSnap.data() } as UserPromos;
    } else {
      // Pas d'écriture ici : si getDoc a répondu depuis le cache alors que le
      // serveur a déjà créé le document (code parrainage), un setDoc complet
      // effacerait referralCode → refus des règles (SUIVIBABY-2, 1.0.11+15).
      // trackImpression / dismissPromo créent le document en merge.
      state = { ...DEFAULT_USER_PROMOS };
    }

    // The referral code is created by the server (firestore.rules forbid the
    // client from writing it); an old app-generated code is kept if free.
    if (!state.referralCode) {
      const referralCode = await ensureReferralCode();
      if (referralCode) state = { ...state, referralCode };
    }
    return state;
  } catch (e) {
    console.error("[promoService] getUserPromoState error:", e);
    captureServiceError(e, { service: "promo", operation: "getUserPromoState" });
    return DEFAULT_USER_PROMOS;
  }
}

/**
 * Track that a promo was shown (impression)
 */
export async function trackImpression(promoId: string): Promise<void> {
  try {
    const userId = getUserId();
    const docRef = doc(db, "user_promos", userId);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      await updateDoc(docRef, {
        seenPromos: arrayUnion(promoId),
        lastPromoShownAt: new Date(),
        updatedAt: new Date(),
      });
    } else {
      // merge: never overwrite a referral code the server wrote meanwhile.
      await setDoc(
        docRef,
        { ...DEFAULT_USER_PROMOS, seenPromos: [promoId], lastPromoShownAt: new Date() },
        { merge: true },
      );
    }
  } catch (e) {
    console.error("[promoService] trackImpression error:", e);
    captureServiceError(e, { service: "promo", operation: "trackImpression" });
  }
}

/**
 * Track that a promo was clicked
 */
export async function trackClick(promoId: string): Promise<void> {
  try {
    const userId = getUserId();
    const docRef = doc(db, "user_promos", userId);
    await updateDoc(docRef, {
      clickedPromos: arrayUnion(promoId),
      updatedAt: new Date(),
    });
  } catch (e) {
    console.error("[promoService] trackClick error:", e);
    captureServiceError(e, { service: "promo", operation: "trackClick" });
  }
}

/**
 * Dismiss a promo (won't show again)
 */
export async function dismissPromo(promoId: string): Promise<void> {
  try {
    const userId = getUserId();
    const docRef = doc(db, "user_promos", userId);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      await updateDoc(docRef, {
        dismissedPromos: arrayUnion(promoId),
        updatedAt: new Date(),
      });
    } else {
      await setDoc(
        docRef,
        { ...DEFAULT_USER_PROMOS, dismissedPromos: [promoId] },
        { merge: true },
      );
    }
  } catch (e) {
    console.error("[promoService] dismissPromo error:", e);
    captureServiceError(e, { service: "promo", operation: "dismissPromo" });
  }
}

// ============================================
// REFERRAL
// ============================================

/**
 * Ask the server for the user's referral code (created on first call).
 * Returns null if the call fails; the referral card is then hidden.
 */
// One request at a time, and no retry storm after a failure (each drawer
// opening used to call again): retry after 5 minutes.
let pendingReferralCode: Promise<string | null> | null = null;
let referralCodeFailedAt = 0;

async function ensureReferralCode(): Promise<string | null> {
  if (pendingReferralCode) return pendingReferralCode;
  if (Date.now() - referralCodeFailedAt < 5 * 60 * 1000) return null;
  pendingReferralCode = (async () => {
    try {
      const call = httpsCallable<unknown, { referralCode: string }>(functions, "ensureReferralCode");
      const { data } = await call({});
      return data?.referralCode ?? null;
    } catch (e) {
      referralCodeFailedAt = Date.now();
      console.error("[promoService] ensureReferralCode error:", e);
      captureServiceError(e, { service: "promo", operation: "ensureReferralCode" });
      return null;
    } finally {
      pendingReferralCode = null;
    }
  })();
  return pendingReferralCode;
}

// Same format the server accepts (normalizeReferralCode + regex).
export const REFERRAL_CODE_MIN_LENGTH = 4;
export const REFERRAL_CODE_MAX_LENGTH = 20;

/** Uppercase, keep only A-Z, 0-9 and "-": what the code field accepts. */
export function normalizeReferralCodeInput(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, REFERRAL_CODE_MAX_LENGTH);
}

const REFERRAL_CODE_FORMAT = new RegExp(
  `^[A-Z0-9-]{${REFERRAL_CODE_MIN_LENGTH},${REFERRAL_CODE_MAX_LENGTH}}$`,
);

export function isReferralCodeFormatValid(code: string): boolean {
  return REFERRAL_CODE_FORMAT.test(code);
}

/**
 * Refus d'un parrainage survenu au versement, après la saisie (écrit par le
 * serveur dans user_promos.referralRefusal, effacé à la saisie suivante).
 * canRetry : le code est libéré, un code d'une autre famille peut être saisi.
 */
export interface ReferralRefusal {
  reason: string;
  canRetry: boolean;
}

export interface ReferralEntryStatus {
  used: boolean;
  refusal: ReferralRefusal | null;
}

function parseReferralRefusal(raw: unknown): ReferralRefusal | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { reason?: unknown; canRetry?: unknown };
  if (typeof r.reason !== "string") return null;
  return { reason: r.reason, canRetry: r.canRetry === true };
}

/**
 * Code de parrainage déjà utilisé, et refus éventuel au versement. Lit
 * user_promos seulement, sans créer le code de l'utilisateur. null si la
 * lecture échoue : le serveur tranche de toute façon.
 */
export async function readReferralEntryStatus(): Promise<ReferralEntryStatus | null> {
  try {
    const snap = await getDoc(doc(db, "user_promos", getUserId()));
    const data = snap.exists() ? snap.data() : undefined;
    return { used: Boolean(data?.referredBy), refusal: parseReferralRefusal(data?.referralRefusal) };
  } catch (e) {
    console.error("[promoService] readReferralEntryStatus error:", e);
    captureServiceError(e, { service: "promo", operation: "readReferralEntryStatus" });
    return null;
  }
}

/** Has this account already used a referral code? null if unreadable. */
export async function hasUsedReferralCode(): Promise<boolean | null> {
  const status = await readReferralEntryStatus();
  return status ? status.used : null;
}

/**
 * Interrupteur app_config/referral (écrit en console, lu ici et par le
 * serveur). Tout est MASQUÉ par défaut (document absent, illisible, champ
 * non booléen, lecture en cours) : le parrainage n'apparaît que si son
 * ouverture est explicite, pour ne jamais montrer une offre que le serveur
 * refuserait (décision du 20/12 : programme fermé au lancement).
 * - showInApp: true ET acceptCodes: true → carte et saisie affichées
 *   (acceptCodes est aussi exigé par le serveur) ;
 * - entryVisible.ios / .android: false → saisie masquée sur cette
 *   plateforme seulement (repli iOS après un refus d'Apple ; les codes déjà
 *   saisis restent versés).
 */
export interface ReferralAppConfig {
  showInApp: boolean;
  entryVisible: boolean;
}

/**
 * Accès Premium payant (abonnement en cours, essai, achat à vie, ancien
 * abonné) : le serveur n'y ajoute aucun mois de parrainage. Un mois de
 * parrainage seul n'en fait pas partie.
 */
export function hasPaidPremiumAccess(p: {
  hasActiveSubscription: boolean;
  billingPeriod: string;
  isGrandfathered: boolean;
  isTrial: boolean;
  /** Droit Premium effectif, toutes sources confondues. */
  isPremium: boolean;
  /** subscriptions/{uid} ne décrit qu'un mois de parrainage (isPureReferralMonth). */
  pureReferralMonth: boolean;
}): boolean {
  if (p.hasActiveSubscription || p.billingPeriod === "lifetime" || p.isGrandfathered || p.isTrial) return true;
  // Premium accordé côté serveur (offert, achat traité par le webhook) : payant
  // sauf s'il ne s'agit que d'un mois de parrainage, comme le serveur.
  return p.isPremium && !p.pureReferralMonth;
}

/**
 * Même règle que le serveur (referralRewards.isPureReferralMonth) : un achat
 * change expiresAt, le document n'est alors plus un simple mois offert.
 */
export function isPureReferralMonth(data: Record<string, unknown> | null | undefined): boolean {
  return (
    !!data &&
    data.source === "referral_reward" &&
    typeof data.referralRewardEnd === "string" &&
    data.referralRewardEnd === data.expiresAt
  );
}

/** Lit subscriptions/{uid} ; null si illisible (la carte reste neutre). */
export async function readPureReferralMonth(): Promise<boolean | null> {
  try {
    const snap = await getDoc(doc(db, "subscriptions", getUserId()));
    return isPureReferralMonth(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
  } catch (e) {
    captureServiceError(e, { service: "promo", operation: "readPureReferralMonth" });
    return null;
  }
}

/** La carte apparaît après le premier événement enregistré sur un enfant suivi. */
export function hasRecordedAnEvent(children: { lastEventAt?: { any?: unknown } | null }[]): boolean {
  return children.some((c) => c.lastEventAt?.any != null);
}

export const DEFAULT_REFERRAL_APP_CONFIG: Readonly<ReferralAppConfig> = Object.freeze({ showInApp: false, entryVisible: false });

/** Lecture pure, testable : platform = Platform.OS. */
export function parseReferralAppConfig(data: unknown, platform: string): ReferralAppConfig {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const perPlatform = (d.entryVisible && typeof d.entryVisible === "object" ? d.entryVisible : {}) as Record<string, unknown>;
  // Ouverture explicite seulement (le serveur, lui, traite un acceptCodes
  // absent comme ouvert : le document de production existe et le fixe).
  // La carte invite à partager son code : inutile si les codes sont refusés.
  const showInApp = d.showInApp === true && d.acceptCodes === true;
  return {
    showInApp,
    entryVisible: showInApp && perPlatform[platform] !== false,
  };
}

export async function getReferralAppConfig(platform: string): Promise<ReferralAppConfig> {
  try {
    const snap = await getDoc(doc(db, "app_config", "referral"));
    return parseReferralAppConfig(snap.exists() ? snap.data() : null, platform);
  } catch (e) {
    captureServiceError(e, { service: "promo", operation: "getReferralAppConfig" });
    return DEFAULT_REFERRAL_APP_CONFIG;
  }
}

/** Error code thrown by redeemReferralCode when the account was referred. */
export const REFERRAL_ALREADY_USED = "referral-already-used";

/** True for the error redeemReferralCode throws when the account was already referred. */
export function isReferralAlreadyUsedError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === REFERRAL_ALREADY_USED;
}

const GENERIC_REFERRAL_ERROR = "Le code n'a pas pu être vérifié. Réessayez dans un instant.";

/** "18 janvier 2027", or null for a missing / invalid date. */
export function formatRewardEnd(expiresAt: string | null): string | null {
  if (!expiresAt) return null;
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

export interface ReferralRedeemResult {
  /**
   * rewarded: the month is active now. kept: the account already has
   * unlimited access, nothing was added. pending: the code is taken, the
   * month starts once the account is 24 h old (or the next day if the daily
   * limit is reached).
   */
  outcome: "rewarded" | "kept" | "pending" | "refused";
  /** ISO end of the free month, when rewarded. */
  expiresAt: string | null;
  /** ISO time from which the pending month is planned. */
  plannedAt: string | null;
  /**
   * pending + "no-child": the month waits until a child is added to (or
   * shared with) this account. refused + "same-household": the code is
   * taken but gives no month (same child followed by both accounts).
   */
  reason?: "no-child" | "same-household" | null;
  /** refused: the code was freed, another family's code can be entered. */
  retryable?: boolean;
}

/**
 * "21 décembre" : jour local prévu pour le mois en attente. null si la date
 * manque, est illisible ou déjà passée (l'écran dit alors « prochainement »).
 * Pas d'heure : la tâche passe toutes les heures et le plafond du jour peut
 * décaler le versement.
 */
export function formatPlannedAt(plannedAt: string | null, nowMs: number = Date.now()): string | null {
  if (!plannedAt) return null;
  const date = new Date(plannedAt);
  if (Number.isNaN(date.getTime()) || date.getTime() <= nowMs) return null;
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
}

/**
 * Use someone's referral code: one month of Premium for this account, given
 * once the account is 24 h old (the server checks the code, the verified
 * e-mail and that it is the first one).
 * Errors come back as short French messages for the screen.
 */
export async function redeemReferralCode(code: string): Promise<ReferralRedeemResult> {
  try {
    const call = httpsCallable<
      { referralCode: string },
      {
        success?: boolean;
        status?: "rewarded" | "pending" | "refused";
        filleulRewarded?: boolean;
        expiresAt?: string | null;
        plannedAt?: string | null;
        reason?: string | null;
        retryable?: boolean;
      }
    >(functions, "validateReferralCode");
    const { data } = await call({ referralCode: normalizeReferralCodeInput(code) });
    if (data?.success !== true) {
      // Never announce a free month on an unexpected answer.
      captureServiceError(new Error("validateReferralCode: unexpected response"), {
        service: "promo",
        operation: "redeemReferralCode",
      });
      throw Object.assign(new Error(GENERIC_REFERRAL_ERROR), { mapped: true });
    }
    if (data.status === "refused") {
      return {
        outcome: "refused",
        expiresAt: null,
        plannedAt: null,
        reason: "same-household",
        retryable: data.retryable === true,
      };
    }
    if (data.status === "pending") {
      return {
        outcome: "pending",
        expiresAt: null,
        plannedAt: data.plannedAt ?? null,
        reason: data.reason === "no-child" ? "no-child" : null,
      };
    }
    // Servers before #206 answered without filleulRewarded: they always rewarded.
    const rewarded = data.filleulRewarded !== false;
    return {
      outcome: rewarded ? "rewarded" : "kept",
      expiresAt: rewarded ? (data.expiresAt ?? null) : null,
      plannedAt: null,
    };
  } catch (caught: unknown) {
    if ((caught as { mapped?: boolean })?.mapped) throw caught;
    if (isEmailNotVerifiedError(caught)) throw createEmailNotVerifiedError();
    const error = caught as { code?: unknown; details?: { reason?: unknown } | null };
    switch (error?.code) {
      case "functions/invalid-argument":
        throw new Error("Ce code n'a pas le bon format.");
      case "functions/not-found":
        throw new Error("Ce code n'existe pas. Vérifiez-le auprès de la personne qui vous l'a donné.");
      case "functions/already-exists": {
        const used = new Error("Vous avez déjà utilisé un code de parrainage.") as Error & { code: string };
        used.code = REFERRAL_ALREADY_USED;
        throw used;
      }
      case "functions/resource-exhausted":
        throw new Error("Trop de tentatives. Réessayez dans une minute.");
      case "functions/unauthenticated":
        throw new Error("Reconnectez-vous puis réessayez.");
      case "functions/unavailable":
      case "functions/deadline-exceeded":
        throw new Error("Pas de connexion. Vérifiez votre réseau puis réessayez.");
      default:
        if (error?.code === "functions/failed-precondition" && error.details?.reason === "own-code") {
          throw new Error("Vous ne pouvez pas utiliser votre propre code.");
        }
        if (error?.code === "functions/failed-precondition" && error.details?.reason === "same-household") {
          throw new Error(
            "Ce code vient d'une personne qui suit déjà le même enfant que vous : il ne donne pas de mois Premium. Vous pouvez utiliser le code d'une autre famille.",
          );
        }
        if (error?.code === "functions/failed-precondition" && error.details?.reason === "program-closed") {
          throw new Error("Le parrainage n'est pas disponible pour le moment.");
        }
        console.error("[promoService] redeemReferralCode error:", caught);
        captureServiceError(caught, { service: "promo", operation: "redeemReferralCode" });
        throw new Error(GENERIC_REFERRAL_ERROR);
    }
  }
}

/**
 * Get the user's referral code (creates one if missing)
 */
export async function getReferralCode(): Promise<string | null> {
  const state = await getUserPromoState();
  return state.referralCode ?? null;
}
