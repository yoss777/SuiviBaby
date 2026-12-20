// types/promo.ts
// Types for the promotional & referral system

import type { Timestamp } from "firebase/firestore";
import type { TipCategory } from "./content";

// ============================================
// PROMOTIONS
// ============================================

export type PromoType = "partner" | "premium" | "referral" | "seasonal";

export const PROMO_TYPE_LABELS: Record<PromoType, string> = {
  partner: "Partenaire",
  premium: "Premium",
  referral: "Parrainage",
  seasonal: "Offre saisonnière",
};

export const PROMO_TYPE_ICONS: Record<PromoType, string> = {
  partner: "handshake",
  premium: "crown",
  referral: "user-plus",
  seasonal: "gift",
};

export interface Promotion {
  id: string;
  title: string;
  description: string;
  shortDescription?: string; // For banner display
  imageUrl?: string;
  promoCode?: string;
  deepLink: string; // URL to open
  type: PromoType;
  category?: TipCategory; // Link to baby category
  ageMinMonths?: number;
  ageMaxMonths?: number;
  priority: number; // 1=highest
  startDate: Timestamp | Date;
  endDate: Timestamp | Date;
  active: boolean;
  maxImpressions?: number;
  conditions?: string; // Legal conditions text
}

// ============================================
// USER PROMO STATE
// ============================================

export interface UserPromos {
  seenPromos: string[];
  dismissedPromos: string[];
  clickedPromos: string[];
  lastPromoShownAt?: Timestamp | Date;
  referralCode?: string;
  /** Mois Premium réellement versés au parrain (écrit par le serveur). */
  referralCount: number;
  /** Même valeur, champ de référence du serveur (plafond de 10). */
  referralRewardsGranted?: number;
  referralRewards: string[]; // List of rewards claimed
  /** Written by the server when this account used someone's code. */
  referredBy?: string;
}

export const DEFAULT_USER_PROMOS: UserPromos = {
  seenPromos: [],
  dismissedPromos: [],
  clickedPromos: [],
  referralCount: 0,
  referralRewards: [],
};
