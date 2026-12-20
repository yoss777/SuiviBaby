// app/settings/premium.tsx
// Page pricing in-app — comparaison Gratuit vs Premium.
// Décision Q7 (2026-11-07) : Premium est la seule offre payante. L'offre Famille
// n'est plus proposée (produits laissés dans les stores, tier "family" conservé
// pour les éventuels abonnés existants, traités comme Premium).

import { SkeletonBlock, SkeletonList } from "@/components/ui/Skeleton";
import { InfoModal } from "@/components/ui/InfoModal";
import { getNeutralColors, neutralColors } from "@/constants/dashboardColors";
import { usePremium, type PremiumTier } from "@/contexts/PremiumContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  getOfferings,
  getIntroEligibility,
  purchasePackage,
  isRevenueCatIdentityError,
  restorePurchases,
  classifyRestoreError,
  restoreFailureMessage,
  RESTORE_NOT_CONFIGURED_MESSAGE,
  getTierFromCustomerInfo,
  isReceiptOwnedByAnotherAccount,
} from "@/services/revenueCatService";
import { Ionicons } from "@expo/vector-icons";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getReferralAppConfig } from "@/services/promoService";
import {
  ActivityIndicator,
  LayoutAnimation,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  UIManager,
  View,
} from "react-native";
import type { PurchasesPackage } from "react-native-purchases";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { configureLayoutAnimation } from "@/utils/motion";
import {
  cancelSubscriptionUrl,
  canPurchase,
  defaultSubscriptionPage,
  firstChargeNotice,
  getDisplayPrices,
  lifetimeOverSubscriptionNotice,
  LIFETIME_NOTHING_TO_CANCEL,
  ownsLifetime,
  purchaseDisclosure,
  showCancelSubscriptionLink,
  showLifetimeOption,
  storeName,
  trialShownFor,
  type BillingCycle,
  type IntroEligibility,
  type OfferProduct,
  type OffersStatus,
} from "@/utils/premiumOffer";
import { captureServiceError } from "@/utils/errorReporting";
import { announceError } from "@/utils/a11yAnnounce";
import { FREE_LIMITS, PREMIUM_LIMITS } from "@/services/premiumGatingService";

// Enable LayoutAnimation on Android
if (
  Platform.OS === "android" &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

/** Lien de rétractation (D1 du board), ouvert dans le navigateur. */
const WITHDRAWAL_URL = "https://suivibaby.com/retractation";

const OFFERS_ERROR_MESSAGE = "Prix indisponibles pour le moment.";

/** Clé du package RevenueCat de chaque formule. */
const PACKAGE_KEYS: Record<BillingCycle, string> = {
  monthly: "premium_monthly",
  annual: "premium_annual",
  lifetime: "lifetime",
};

interface PlanConfig {
  tier: PremiumTier;
  name: string;
  features: string[];
}

// Ne lister que ce qui est livré et réellement appliqué (docs/PREMIUM_OFFRE_CIBLE.md).
// Décisions du 2026-11-11 : enfants et partage illimités pour tous ; voix
// Premium plafonnée à 50 par jour, annoncée telle quelle.
const PLANS: PlanConfig[] = [
  {
    tier: "free",
    name: "Gratuit",
    features: [
      "Enfants illimités",
      "18 types d'événements",
      "Statistiques et courbes OMS",
      "Partage illimité avec la famille",
      `${FREE_LIMITS.voiceCommandsPerDay} commandes vocales par jour`,
      "1 rapport pour le pédiatre offert, pour 2 enfants au plus",
      "Sombre la nuit (22 h – 7 h)",
    ],
  },
  {
    tier: "premium",
    name: "Premium",
    features: [
      // Le résultat pour le parent d'abord ; jamais le calendrier d'examens, qui est gratuit.
      "Un rapport pour le pédiatre à jour avant chaque rendez-vous",
      `Jusqu'à ${PREMIUM_LIMITS.voiceCommandsPerDay} commandes vocales par jour`,
      "Tout le plan Gratuit",
    ],
  },
];

function faqItems(os: string) {
  const store = storeName(os);
  return [
    {
      q: "Puis-je résilier à tout moment ?",
      a: `Oui, depuis les réglages d'abonnement de ${store}, ou avec « Résilier mon abonnement » sur cet écran. Vous gardez Premium jusqu'à la fin de la période payée. L'achat « À vie » n'est pas un abonnement : il n'y a rien à résilier.`,
    },
    {
      q: "Puis-je être remboursé ?",
      a: `Pour un achat effectué à partir du 2 janvier 2027, vous avez 14 jours après l'achat (après la souscription, si un essai gratuit l'a précédée) pour vous rétracter, sans motif, avec le lien « Se rétracter du contrat ici » : l'achat « À vie » est alors remboursé intégralement ; pour un abonnement, seule la part du service déjà fournie reste due si vous avez demandé qu'il commence pendant ce délai. Vous pouvez aussi passer par la page de remboursement de ${store} ou écrire à support@suivibaby.com.`,
    },
    {
      q: "Y a-t-il un essai gratuit ?",
      a: `Lorsqu'un essai gratuit est proposé (formule annuelle), sa durée est affichée sous le bouton et par ${store} avant l'achat. Si vous résiliez au moins 24 heures avant la fin de l'essai, vous ne payez rien.`,
    },
    {
      q: "Mes données sont-elles conservées si je repasse en Gratuit ?",
      a: "Oui, toutes vos données restent intactes. Seules les fonctionnalités Premium sont désactivées.",
    },
  ];
}

export default function PremiumScreen() {
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const router = useRouter();
  const FAQ_ITEMS = useMemo(() => faqItems(Platform.OS), []);
  const {
    tier: currentTier,
    billingPeriod: currentBilling,
    isGrandfathered,
    devOverrideTier,
    devOverrideBilling,
    isLoading: isPremiumLoading,
    storeSubscription,
  } = usePremium();
  const [selectedPlan, setSelectedPlan] = useState<"free" | "premium">(
    "premium",
  );
  // Saisie d'un code ouverte à distance (app_config/referral) ; masquée par
  // défaut, tant que la lecture n'a pas répondu et si elle échoue.
  const [referralEntryVisible, setReferralEntryVisible] = useState(false);
  useEffect(() => {
    let active = true;
    getReferralAppConfig(Platform.OS).then((config) => {
      if (active) setReferralEntryVisible(config.entryVisible);
    });
    return () => {
      active = false;
    };
  }, []);
  // Abonné annuel : la carte Annuel est désactivée (« Actuel ») ; présélectionner
  // la suite logique, sinon le bouton reste figé sur « Abonnement actuel ».
  // Dérivé à chaque rendu : currentBilling n'arrive qu'après le chargement.
  const [pickedCycle, setBillingCycle] = useState<BillingCycle | null>(null);
  const [rcPackages, setRcPackages] = useState<
    Record<string, PurchasesPackage>
  >({});
  const [offersStatus, setOffersStatus] = useState<OffersStatus>("loading");
  // iOS : éligibilité à l'essai, null tant qu'elle n'est pas connue.
  const [introEligibility, setIntroEligibility] =
    useState<IntroEligibility | null>(null);
  const lifetimeVisible = showLifetimeOption(offersStatus, !!rcPackages.lifetime);
  // Détenteur de « À vie » : rien d'autre à acheter, la carte « À vie » reste choisie.
  const holdsLifetime = ownsLifetime(currentTier, currentBilling);
  const billingCycle: BillingCycle = holdsLifetime
    ? "lifetime"
    : pickedCycle && (pickedCycle !== "lifetime" || lifetimeVisible)
      ? pickedCycle
      : currentBilling === "annual"
        ? lifetimeVisible
          ? "lifetime"
          : "monthly"
        : "annual";
  const [tabsWidth, setTabsWidth] = useState(0);
  const tabIndicatorX = useSharedValue(1); // index initial = 1 (Premium)
  const PLAN_TABS = ["free", "premium"] as const;
  // 10 = padding*2, 6 = gap entre deux onglets
  const tabWidth =
    tabsWidth > 0
      ? (tabsWidth - 10 - 6 * (PLAN_TABS.length - 1)) / PLAN_TABS.length
      : 0;
  const animatedIndicatorStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: withTiming(5 + tabIndicatorX.value * (tabWidth + 6), {
          duration: 250,
        }),
      },
    ],
    width: tabWidth,
  }));
  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  // Prix des stores (RevenueCat) ; repli sur les prix TTC France tant qu'ils chargent.
  // L'essai n'est annoncé qu'aux comptes qui y ont droit (voir trialShownFor).
  // Un abonné qui change de formule n'a pas d'essai (règle des deux stores).
  const trialEligible =
    currentTier === "free" && trialShownFor(Platform.OS, introEligibility);
  const prices = useMemo(
    () =>
      getDisplayPrices(
        {
          monthly: rcPackages.premium_monthly?.product as OfferProduct | undefined,
          annual: rcPackages.premium_annual?.product as OfferProduct | undefined,
          lifetime: rcPackages.lifetime?.product as OfferProduct | undefined,
        },
        { trialEligible },
      ),
    [rcPackages, trialEligible],
  );
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    title: "",
    message: "",
  });

  const mountedRef = useRef(true);
  // Remis à true à chaque montage : sinon StrictMode ou Fast Refresh figent l'écran.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Seule la dernière requête met l'écran à jour (« Réessayer » répété).
  const requestIdRef = useRef(0);

  // Charger les offerings RevenuCat (prix localisés). Un échec n'est plus muet :
  // message visible, bouton « Réessayer », achat bloqué et erreur signalée.
  // offerings.current null est signalé par getOfferings.
  const loadOfferings = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => mountedRef.current && requestId === requestIdRef.current;
    try {
      const offerings = await getOfferings();
      if (!isCurrent()) return;
      const pkgs: Record<string, PurchasesPackage> = {};
      if (offerings.default) {
        for (const pkg of offerings.default.availablePackages) {
          if (pkg.packageType === "MONTHLY") pkgs["premium_monthly"] = pkg;
          else if (pkg.packageType === "ANNUAL") pkgs["premium_annual"] = pkg;
          else if (pkg.packageType === "LIFETIME") pkgs["lifetime"] = pkg;
        }
      }
      setRcPackages(pkgs);
      // Offre absente, ou présente mais sans abonnement : rien d'achetable.
      if (!offerings.default || (!pkgs.premium_annual && !pkgs.premium_monthly)) {
        if (offerings.default) {
          captureServiceError(new Error("Offre RevenueCat sans abonnement mensuel ni annuel"), {
            service: "revenueCat",
            operation: "premiumScreen.emptyOffering",
          });
        }
        setOffersStatus("error");
        announceError(OFFERS_ERROR_MESSAGE);
        return;
      }
      // Sur Android, RevenueCat renvoie toujours « inconnu » : inutile d'appeler,
      // Google Play ne renvoie que les offres auxquelles le compte a droit.
      // Sur iOS, l'écran reste en chargement jusqu'à la réponse : sinon le texte
      // sous le bouton annonce un prélèvement immédiat à un compte qui aura l'essai.
      const annualId = pkgs.premium_annual?.product.identifier;
      if (Platform.OS === "ios" && annualId) {
        const eligibility = await getIntroEligibility(annualId);
        if (!isCurrent()) return;
        setIntroEligibility(eligibility);
      }
      setOffersStatus("loaded");
    } catch (error) {
      captureServiceError(error, {
        service: "revenueCat",
        operation: "premiumScreen.loadOfferings",
      });
      if (!isCurrent()) return;
      setOffersStatus("error");
      announceError(OFFERS_ERROR_MESSAGE);
    }
  }, []);

  useEffect(() => {
    loadOfferings();
  }, [loadOfferings]);

  const handleRetryOfferings = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setOffersStatus("loading");
    setIntroEligibility(null);
    loadOfferings();
  }, [loadOfferings]);

  const handleSubscribe = useCallback(
    async (plan: PlanConfig) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      const pkg =
        plan.tier === "premium" ? rcPackages[PACKAGE_KEYS[billingCycle]] : undefined;

      if (!pkg) {
        setModalConfig({
          visible: true,
          title: "Indisponible",
          message: "Ce plan n'est pas encore disponible. Réessayez plus tard.",
        });
        return;
      }

      // Formule avant l'achat : le contexte passe à « lifetime » juste après.
      const subscriptionNotice =
        billingCycle === "lifetime"
          ? lifetimeOverSubscriptionNotice(currentBilling, Platform.OS)
          : null;
      setPurchasing(true);
      try {
        const result = await purchasePackage(pkg);
        if (result.success) {
          setModalConfig({
            visible: true,
            title: "Bienvenue dans Premium !",
            message:
              billingCycle === "lifetime"
                ? `Votre achat est confirmé. Premium est actif sans limite de durée.${subscriptionNotice ? `\n\n${subscriptionNotice}` : ""}`
                : "Votre abonnement est actif. Profitez de toutes les fonctionnalités Premium.",
          });
        }
      } catch (error) {
        setModalConfig(
          isRevenueCatIdentityError(error)
            ? {
                visible: true,
                title: "Connexion indisponible",
                message:
                  "Impossible de relier l'achat à votre compte SuiviBaby. Vérifiez votre connexion internet puis réessayez. Aucun paiement n'a été demandé.",
              }
            : {
                visible: true,
                title: "Erreur",
                message: "L'achat a échoué. Veuillez réessayer.",
              },
        );
      } finally {
        setPurchasing(false);
      }
    },
    [billingCycle, rcPackages, currentBilling],
  );

  const handleRestore = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const info = await restorePurchases();
      if (!info) {
        // SDK non configuré : ne pas rester muet.
        setModalConfig({
          visible: true,
          title: "Restauration indisponible",
          message: RESTORE_NOT_CONFIGURED_MESSAGE,
        });
        return;
      }
      if (getTierFromCustomerInfo(info) === "free") {
        setModalConfig({
          visible: true,
          title: "Aucun achat à restaurer",
          message:
            `Aucun achat actif n'a été trouvé pour ce compte SuiviBaby sur votre compte ${storeName(Platform.OS)}.`,
        });
        return;
      }
      setModalConfig({
        visible: true,
        title: "Achats restaurés",
        message: "Vos achats précédents ont été restaurés avec succès.",
      });
    } catch (error) {
      const { title, message } = restoreFailureMessage(classifyRestoreError(error));
      setModalConfig({ visible: true, title, message });
    }
  }, []);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: nc.background }]}
      edges={["bottom"]}
    >
      <Stack.Screen
        options={{ title: "Premium", headerBackTitle: "Retour" }}
      />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isPremiumLoading ? (
          // The subscription is not known yet: don't show "Gratuit" as the current plan.
          <>
            <View style={styles.header}>
              <FontAwesome name="crown" size={36} color={nc.todayAccent} />
              <SkeletonBlock width="60%" height={22} />
            </View>
            <SkeletonList rows={3} />
          </>
        ) : (
          <>
        {/* Header */}
        <View style={styles.header}>
          <FontAwesome
            name="crown"
            size={36}
            color={nc.todayAccent}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
            {currentTier === "free"
              ? "Choisissez votre plan"
              : "Gérez votre abonnement"}
          </Text>
          <Text style={[styles.subtitle, { color: nc.textLight }]}>
            {currentTier === "free"
              ? "Abonnements résiliables à tout moment, actifs jusqu'à la fin de la période payée."
              : "Changez de plan ou de cycle à tout moment."}
          </Text>
        </View>

        {/* Grandfathered notice */}
        {isGrandfathered && (
          <View
            style={[
              styles.grandfatheredBanner,
              {
                backgroundColor: nc.todayAccent + "15",
                borderColor: nc.todayAccent + "30",
              },
            ]}
          >
            <FontAwesome name="heart" size={16} color={nc.todayAccent} />
            <Text style={[styles.grandfatheredText, { color: nc.todayAccent }]}>
              Merci d&apos;être un early adopter ! Vos données restent accessibles
              sans limite.
            </Text>
          </View>
        )}

        {/* Plan toggle : Gratuit / Premium (sliding indicator) */}
        <View
          style={[
            styles.cycleToggle,
            { backgroundColor: nc.backgroundCard, borderColor: nc.borderLight },
          ]}
          onLayout={(e) => setTabsWidth(e.nativeEvent.layout.width)}
          accessibilityRole="tablist"
        >
          {tabWidth > 0 && (
            <Animated.View
              style={[
                styles.tabIndicator,
                { backgroundColor: nc.todayAccent },
                animatedIndicatorStyle,
              ]}
            />
          )}
          {PLAN_TABS.map((key, index) => {
            const labels = {
              free: "Gratuit",
              premium: "Premium",
            };
            return (
              <TouchableOpacity
                key={key}
                style={styles.cycleButton}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  tabIndicatorX.value = index;
                  configureLayoutAnimation(
                    LayoutAnimation.Presets.easeInEaseOut,
                  );
                  setSelectedPlan(key);
                }}
                accessibilityRole="tab"
                accessibilityLabel={`Plan ${labels[key]}`}
                accessibilityState={{ selected: selectedPlan === key }}
              >
                <View style={styles.tabLabelRow}>
                  <Text
                    style={[
                      styles.cycleButtonText,
                      { color: selectedPlan === key ? nc.onTodayAccent : nc.textLight },
                    ]}
                  >
                    {labels[key]}
                  </Text>
                  {(key === currentTier ||
                    (key === "premium" && currentTier === "family")) && (
                    <View style={[styles.activeTabDot, { backgroundColor: selectedPlan === key ? nc.onTodayAccent : nc.success }]} />
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {selectedPlan === "free" &&
          (() => {
            const freePlan = PLANS[0];
            const isCurrentFree = currentTier === "free";
            const borderColor = isCurrentFree ? nc.success : nc.todayAccent;
            return (
              <View
                style={[
                  styles.planCard,
                  {
                    backgroundColor: nc.backgroundCard,
                    borderColor,
                    borderWidth: isCurrentFree ? 1.5 : 2,
                  },
                ]}
              >
                <View style={styles.radioRow}>
                  <Text style={[styles.planName, { color: nc.textStrong }]}>
                    Gratuit
                  </Text>
                </View>
                <View style={styles.featuresList}>
                  {freePlan.features.map((feature, i) => (
                    <View key={i} style={styles.featureRow}>
                      <Ionicons
                        name="checkmark-circle"
                        size={18}
                        color={borderColor}
                      />
                      <Text
                        style={[styles.featureText, { color: nc.textNormal }]}
                      >
                        {feature}
                      </Text>
                    </View>
                  ))}
                </View>
                {!isCurrentFree && (
                  <TouchableOpacity
                    style={[
                      styles.subscribeButton,
                      { backgroundColor: nc.todayAccent },
                    ]}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      Linking.openURL(
                        Platform.OS === "ios"
                          ? "https://apps.apple.com/account/subscriptions"
                          : "https://play.google.com/store/account/subscriptions",
                      );
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Gérer mon abonnement"
                    accessibilityHint="Ouvre les paramètres d'abonnement du store pour annuler ou modifier"
                  >
                    <Text
                      style={[styles.subscribeButtonText, { color: nc.onTodayAccent }]}
                    >
                      Gérer mon abonnement
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })()}

        {/* Plan Premium */}
        {selectedPlan === "premium" &&
          (() => {
            const plan = PLANS[1];
            const isCurrentPlan = plan.tier === currentTier;
            const cardBorderColor = isCurrentPlan ? nc.success : nc.todayAccent;

            return (
              <View
                style={[
                  styles.planCard,
                  {
                    backgroundColor: nc.backgroundCard,
                    borderColor: cardBorderColor,
                    borderWidth: 2,
                  },
                ]}
              >
                <View style={styles.radioRow}>
                  <Text style={[styles.planName, { color: nc.textStrong }]}>
                    {plan.name}
                  </Text>
                </View>

                {/* Features */}
                <View style={styles.featuresList}>
                  {plan.features.map((feature, i) => (
                    <View key={i} style={styles.featureRow}>
                      <Ionicons
                        name="checkmark-circle"
                        size={18}
                        color={cardBorderColor}
                      />
                      <Text
                        style={[styles.featureText, { color: nc.textNormal }]}
                      >
                        {feature}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Options de facturation */}
                <View
                  style={styles.billingOptions}
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Formule de facturation"
                >
                  {[
                    {
                      key: "annual" as BillingCycle,
                      label: "Annuel",
                      price: prices.annual,
                      // Le montant réellement prélevé d'abord : 2,50 € n'est qu'un repère,
                      // pas un tarif mensuel (board prix du 17/12/2026).
                      sub: [
                        `facturés une fois par an, soit ${prices.annualPerMonthPhrase}/mois`,
                        prices.annualSavingsPercent ? `-${prices.annualSavingsPercent} % par rapport au mensuel` : null,
                      ]
                        .filter(Boolean)
                        .join(" · "),
                      // « Meilleur prix » était faux : l'achat à vie revient moins cher à long terme.
                      // Sans essai (prix de repli, essai déjà utilisé), l'économie tient lieu de badge.
                      badge:
                        prices.annualTrial ??
                        (prices.annualSavingsPercent ? `-${prices.annualSavingsPercent} %` : null),
                      spokenPrice: `${prices.annual} par an${prices.annualTrial ? `, ${prices.annualTrial}` : ""}, facturés une fois par an, soit ${prices.annualPerMonthPhrase} par mois${prices.annualSavingsPercent ? `, moins ${prices.annualSavingsPercent} % par rapport au mensuel` : ""}`,
                    },
                    {
                      key: "monthly" as BillingCycle,
                      label: "Mensuel",
                      price: prices.monthly,
                      sub: "sans engagement",
                      badge: null as string | null,
                      spokenPrice: `${prices.monthly} par mois, sans engagement`,
                    },
                    {
                      key: "lifetime" as BillingCycle,
                      label: "À vie",
                      price: prices.lifetime,
                      sub: "paiement unique, sans abonnement",
                      badge: null as string | null,
                      spokenPrice: `${prices.lifetime}, paiement unique, sans abonnement`,
                    },
                  ]
                    // L'acheteur à vie garde sa ligne « Actuel » même si le produit a disparu du store.
                    .filter(
                      (opt) =>
                        opt.key !== "lifetime" ||
                        lifetimeVisible ||
                        (isCurrentPlan && currentBilling === "lifetime"),
                    )
                    .map((opt) => {
                    const isCurrentBilling =
                      isCurrentPlan && currentBilling === opt.key;
                    const isSelected = billingCycle === opt.key;
                    // Formules qu'un détenteur de « À vie » n'a plus à prendre.
                    const lockedByLifetime = holdsLifetime && !isCurrentBilling;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[
                          styles.billingOption,
                          {
                            borderColor: isSelected
                              ? nc.todayAccent
                              : nc.border,
                          },
                          isSelected &&
                            !isCurrentBilling && {
                              backgroundColor: nc.todayAccent + "10",
                            },
                          isCurrentBilling && { borderColor: nc.success },
                          lockedByLifetime && { opacity: 0.5 },
                        ]}
                        onPress={() => setBillingCycle(opt.key)}
                        disabled={isCurrentBilling || lockedByLifetime}
                        activeOpacity={isCurrentBilling || lockedByLifetime ? 1 : 0.7}
                        accessibilityRole="radio"
                        // Libellé = tout le contenu visible (prix, équivalent mensuel, remise)
                        accessibilityLabel={`${opt.label}, ${opt.spokenPrice}${isCurrentBilling ? ", abonnement actuel" : ""}`}
                        accessibilityState={{
                          checked: isSelected,
                          disabled: isCurrentBilling || lockedByLifetime,
                        }}
                      >
                        <View
                          style={[
                            styles.radioOuter,
                            {
                              borderColor: isCurrentBilling
                                ? "transparent"
                                : isSelected
                                  ? nc.todayAccent
                                  : nc.textMuted,
                            },
                          ]}
                        >
                          {isSelected && !isCurrentBilling && (
                            <View
                              style={[
                                styles.radioInner,
                                { backgroundColor: nc.todayAccent },
                              ]}
                            />
                          )}
                        </View>
                        <View style={{ flex: 1 }}>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <Text
                              style={[
                                styles.billingLabel,
                                {
                                  color: isCurrentBilling
                                    ? nc.success
                                    : nc.textStrong,
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                            {isCurrentBilling && (
                              <View
                                style={[
                                  styles.currentBadgeSmall,
                                  { backgroundColor: nc.success + "20" },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.currentBadgeSmallText,
                                    { color: nc.success },
                                  ]}
                                >
                                  Actuel
                                </Text>
                              </View>
                            )}
                            {opt.badge && !isCurrentBilling && (
                              <View
                                style={[
                                  styles.savingsBadge,
                                  { backgroundColor: nc.todayAccent },
                                ]}
                              >
                                <Text style={[styles.savingsBadgeText, { color: nc.onTodayAccent }]}>
                                  {opt.badge}
                                </Text>
                              </View>
                            )}
                          </View>
                          {opt.sub && (
                            <Text
                              style={[
                                styles.billingSub,
                                { color: nc.textLight },
                              ]}
                            >
                              {opt.sub}
                            </Text>
                          )}
                        </View>
                        <Text
                          style={[
                            styles.billingPrice,
                            {
                              color: isCurrentBilling
                                ? nc.success
                                : nc.textStrong,
                            },
                          ]}
                        >
                          {opt.price}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Échec du chargement des prix : visible, annoncé, réessayable */}
                {offersStatus === "error" && (
                  <View
                    style={[
                      styles.offersError,
                      { borderColor: nc.border, backgroundColor: nc.background },
                    ]}
                    accessibilityRole="alert"
                  >
                    <Text
                      style={[styles.offersErrorText, { color: nc.textStrong }]}
                      accessibilityLiveRegion="assertive"
                    >
                      {OFFERS_ERROR_MESSAGE}
                    </Text>
                    <TouchableOpacity
                      style={styles.restoreButton}
                      onPress={handleRetryOfferings}
                      accessibilityRole="button"
                      accessibilityLabel="Réessayer de charger les prix"
                    >
                      <Text style={[styles.restoreText, { color: nc.todayAccent }]}>
                        Réessayer
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Bouton d'action */}
                {(() => {
                  const userIsPaying =
                    currentTier === "premium" || currentTier === "family";
                  const isExactSamePlan = plan.tier === currentTier;
                  const isExactSameBilling =
                    isExactSamePlan && currentBilling === billingCycle;
                  const tierLabel = "Premium";

                  let buttonLabel: string;

                  if (isExactSameBilling && currentBilling === "lifetime") {
                    buttonLabel = "Vous avez Premium à vie";
                  } else if (isExactSameBilling) {
                    buttonLabel = "Abonnement actuel";
                  } else if (billingCycle === "lifetime") {
                    buttonLabel = `Acheter ${tierLabel} à vie`;
                  } else if (isExactSamePlan) {
                    buttonLabel =
                      billingCycle === "annual"
                        ? "Passer à l'annuel"
                        : "Passer au mensuel";
                  } else if (!userIsPaying) {
                    buttonLabel = `Passer à ${tierLabel}`;
                  } else {
                    buttonLabel = `Passer à ${tierLabel}`;
                  }

                  // Pas d'achat sur les prix de repli : seulement avec ceux du store.
                  const offersReady = canPurchase(offersStatus);
                  const packageAvailable = !!rcPackages[PACKAGE_KEYS[billingCycle]];
                  const buttonDisabled =
                    isExactSameBilling || holdsLifetime || purchasing || !offersReady || !packageAvailable;
                  // Date et montant du premier prélèvement, aux vrais prix du store.
                  // Pas pour un changement de formule d'un abonné : le store
                  // applique alors ses propres règles (prorata, prise d'effet).
                  const showFirstCharge =
                    !isExactSameBilling &&
                    offersReady &&
                    !!rcPackages[PACKAGE_KEYS[billingCycle]] &&
                    (!userIsPaying || billingCycle === "lifetime");
                  // Abonné qui achète « À vie » : son abonnement continue d'être
                  // facturé tant qu'il ne le résilie pas dans le store.
                  const lifetimeNotice =
                    billingCycle === "lifetime" && !buttonDisabled
                      ? lifetimeOverSubscriptionNotice(currentBilling, Platform.OS)
                      : null;

                  return (
                    <>
                      <TouchableOpacity
                        style={[
                          styles.subscribeButton,
                          { backgroundColor: nc.todayAccent },
                          buttonDisabled && { opacity: 0.5 },
                        ]}
                        onPress={() => handleSubscribe(plan)}
                        disabled={buttonDisabled}
                        accessibilityRole="button"
                        accessibilityLabel={buttonLabel}
                        accessibilityHint={
                          !offersReady && !isExactSameBilling
                            ? "Disponible une fois les prix chargés"
                            : undefined
                        }
                        accessibilityState={{
                          disabled: buttonDisabled,
                          busy: purchasing || offersStatus === "loading",
                        }}
                      >
                        {purchasing || offersStatus === "loading" ? (
                          <ActivityIndicator color={nc.onTodayAccent} />
                        ) : (
                          <Text
                            style={[
                              styles.subscribeButtonText,
                              { color: nc.onTodayAccent },
                            ]}
                          >
                            {buttonLabel}
                          </Text>
                        )}
                      </TouchableOpacity>
                      {/* Conditions juste sous le bouton (App Store 3.1.2, Google Play) */}
                      {!isExactSameBilling && (
                        <Text style={[styles.disclosure, { color: nc.textLight }]}>
                          {purchaseDisclosure(billingCycle, prices, Platform.OS)}
                        </Text>
                      )}
                      {showFirstCharge && (
                        <Text style={[styles.firstCharge, { color: nc.textStrong }]}>
                          {firstChargeNotice(billingCycle, prices, new Date())}
                        </Text>
                      )}
                      {lifetimeNotice && (
                        <Text style={[styles.firstCharge, { color: nc.textStrong }]}>
                          {lifetimeNotice}
                        </Text>
                      )}
                      <View style={styles.legalLinks}>
                        <TouchableOpacity
                          onPress={() => router.push("/settings/terms")}
                          accessibilityRole="link"
                          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                        >
                          <Text style={[styles.legalLink, { color: nc.todayAccent }]}>
                            Conditions d&apos;utilisation
                          </Text>
                        </TouchableOpacity>
                        <Text style={[styles.legalLink, { color: nc.textLight }]} accessible={false}>
                          ·
                        </Text>
                        <TouchableOpacity
                          onPress={() => router.push("/settings/privacy")}
                          accessibilityRole="link"
                          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                        >
                          <Text style={[styles.legalLink, { color: nc.todayAccent }]}>
                            Confidentialité
                          </Text>
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        style={styles.withdrawalLink}
                        onPress={() =>
                          Linking.openURL(WITHDRAWAL_URL).catch((error) => {
                            captureServiceError(error, {
                              service: "premium",
                              operation: "openWithdrawalUrl",
                            });
                            setModalConfig({
                              visible: true,
                              title: "Lien indisponible",
                              message:
                                "Rendez-vous sur suivibaby.com/retractation ou écrivez à support@suivibaby.com.",
                            });
                          })
                        }
                        accessibilityRole="link"
                        accessibilityLabel="Se rétracter du contrat ici"
                        accessibilityHint="Ouvre la page de rétractation sur suivibaby.com"
                        hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                      >
                        <Text style={[styles.legalLink, { color: nc.todayAccent }]}>
                          Se rétracter du contrat ici
                        </Text>
                      </TouchableOpacity>
                    </>
                  );
                })()}
              </View>
            );
          })()}

        {/* Restore purchases + Manage subscription */}
        <View style={styles.linksRow}>
          <TouchableOpacity
            style={styles.restoreButton}
            onPress={handleRestore}
            accessibilityRole="button"
            accessibilityLabel="Restaurer mes achats précédents"
          >
            <Text style={[styles.restoreText, { color: nc.todayAccent }]}>
              Restaurer mes achats
            </Text>
          </TouchableOpacity>
          {currentTier === "free" && referralEntryVisible ? (
            <TouchableOpacity
              style={styles.restoreButton}
              onPress={() => router.push("/settings/referral-code" as any)}
              accessibilityRole="button"
            >
              <Text style={[styles.restoreText, { color: nc.todayAccent }]}>
                J&apos;ai un code de parrainage
              </Text>
            </TouchableOpacity>
          ) : null}
          {showCancelSubscriptionLink(currentTier, holdsLifetime, storeSubscription) ? (
            <TouchableOpacity
              style={styles.restoreButton}
              onPress={() => {
                const url = cancelSubscriptionUrl(storeSubscription?.managementURL, Platform.OS);
                Linking.openURL(url).catch((error) => {
                  captureServiceError(error, { service: "premium", operation: "openManageSubscriptions" });
                  const fallback = defaultSubscriptionPage(Platform.OS);
                  if (fallback !== url) Linking.openURL(fallback).catch(() => {});
                });
              }}
              accessibilityRole="button"
              accessibilityLabel="Résilier mon abonnement"
              accessibilityHint="Ouvre les paramètres d'abonnement du store"
            >
              <Text style={[styles.restoreText, { color: nc.textLight }]}>
                Résilier mon abonnement
              </Text>
            </TouchableOpacity>
          ) : (
            // Seulement quand RevenueCat a confirmé qu'il n'y a rien à résilier.
            holdsLifetime && storeSubscription && (
              <Text style={[styles.disclosure, styles.lifetimeNotice, { color: nc.textLight }]}>
                {LIFETIME_NOTHING_TO_CANCEL}
              </Text>
            )
          )}
        </View>

        {/* FAQ */}
        <View style={[styles.faqDivider, { borderColor: nc.borderLight }]} />
        <View style={styles.faqSection}>
          <Text style={[styles.faqTitle, { color: nc.textStrong }]}>
            Questions fréquentes
          </Text>
          {FAQ_ITEMS.map((item, index) => (
            <View
              key={index}
              style={[styles.faqItem, { borderColor: nc.borderLight }]}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={item.q}
                accessibilityState={{ expanded: expandedFaq === index }}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setExpandedFaq(expandedFaq === index ? null : index);
                }}
                activeOpacity={0.7}
              >
                <View style={styles.faqHeader}>
                  <Text style={[styles.faqQuestion, { color: nc.textStrong }]}>
                    {item.q}
                  </Text>
                  <Ionicons
                    name={expandedFaq === index ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={nc.textMuted}
                  />
                </View>
              </TouchableOpacity>
              {/* Hors du bouton : VoiceOver lit la réponse une fois dépliée. */}
              {expandedFaq === index && (
                <Text style={[styles.faqAnswer, { color: nc.textLight }]}>
                  {item.a}
                </Text>
              )}
            </View>
          ))}
        </View>

        {/* Dev toggle (dev only) */}
        {__DEV__ && (
          <View style={styles.devSection}>
            <Text style={[styles.devLabel, { color: nc.textLight }]}>
              DEV — tier: {currentTier} | billing: {currentBilling}
            </Text>
            <View style={styles.devButtons}>
              {(["free", "premium", "family"] as const).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[
                    styles.devButton,
                    {
                      borderColor: nc.border,
                      backgroundColor:
                        currentTier === t
                          ? nc.todayAccent + "20"
                          : nc.backgroundCard,
                    },
                  ]}
                  onPress={() => devOverrideTier(currentTier === t ? null : t)}
                >
                  <Text
                    style={[
                      styles.devButtonText,
                      {
                        color:
                          currentTier === t ? nc.todayAccent : nc.textLight,
                      },
                    ]}
                  >
                    {t}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={[styles.devButtons, { marginTop: 6 }]}>
              {(["monthly", "annual", "lifetime"] as const).map((b) => (
                <TouchableOpacity
                  key={b}
                  style={[
                    styles.devButton,
                    {
                      borderColor: nc.border,
                      backgroundColor:
                        currentBilling === b
                          ? nc.success + "20"
                          : nc.backgroundCard,
                    },
                  ]}
                  onPress={() =>
                    devOverrideBilling(currentBilling === b ? null : b)
                  }
                >
                  <Text
                    style={[
                      styles.devButtonText,
                      {
                        color: currentBilling === b ? nc.success : nc.textLight,
                      },
                    ]}
                  >
                    {b}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Legal */}
        <Text style={[styles.legal, { color: nc.textLight }]}>
          {`Les abonnements se renouvellent automatiquement, sauf résiliation au moins 24 h avant la fin de la période. Le paiement est débité sur votre compte ${storeName(Platform.OS)}. Prix TTC.`}
        </Text>
          </>
        )}
      </ScrollView>

      <InfoModal
        visible={modalConfig.visible}
        title={modalConfig.title}
        message={modalConfig.message}
        backgroundColor={nc.backgroundCard}
        textColor={nc.textStrong}
        onClose={() =>
          setModalConfig({ visible: false, title: "", message: "" })
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 40 },
  disclosure: { fontSize: 13, lineHeight: 18, textAlign: "center", marginTop: 10 },
  lifetimeNotice: { paddingHorizontal: 16 },
  legalLinks: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
  },
  legalLink: { fontSize: 13, fontWeight: "600", paddingVertical: 4 },
  withdrawalLink: { alignSelf: "center", marginTop: 2 },
  firstCharge: { fontSize: 13, lineHeight: 18, fontWeight: "600", textAlign: "center", marginTop: 6 },
  offersError: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
  offersErrorText: { fontSize: 14, fontWeight: "500", textAlign: "center" },
  header: { alignItems: "center", marginBottom: 24 },
  title: { fontSize: 24, fontWeight: "700", marginTop: 12 },
  subtitle: { fontSize: 15, marginTop: 6 },
  grandfatheredBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 20,
  },
  grandfatheredText: { fontSize: 13, fontWeight: "500", flex: 1 },
  cycleToggle: {
    flexDirection: "row",
    borderRadius: 14,
    padding: 5,
    gap: 6,
    marginBottom: 20,
  },
  cycleButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    zIndex: 1,
  },
  tabIndicator: {
    position: "absolute",
    top: 6,
    bottom: 6,
    borderRadius: 10,
    shadowColor: neutralColors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 2,
  },
  cycleButtonText: { fontSize: 14, fontWeight: "700" },
  tabLabelRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  activeTabDot: { width: 6, height: 6, borderRadius: 3 },
  savingsBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  // Texte sombre sur #22c55e : ≥ 4.5:1 (le blanc n'atteint que 2.3:1)
  savingsBadgeText: { color: "#052e16", fontSize: 12, fontWeight: "700" },
  planCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    marginBottom: 16,
    overflow: "hidden",
  },
  planBadge: {
    position: "absolute",
    top: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderBottomLeftRadius: 12,
  },
  planBadgeText: { color: neutralColors.white, fontSize: 12, fontWeight: "700" },
  planName: { fontSize: 20, fontWeight: "700", marginBottom: 4 },
  priceRow: { flexDirection: "row", alignItems: "baseline", marginBottom: 2 },
  price: { fontSize: 32, fontWeight: "800" },
  pricePeriod: { fontSize: 15, marginLeft: 4 },
  perMonthText: { fontSize: 13, marginBottom: 16 },
  featuresList: { marginTop: 12, gap: 8 },
  featureRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  featureText: { fontSize: 14, flex: 1 },
  radioRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 8,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  subscribeButton: {
    marginTop: 16,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  mainSubscribeButton: {
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: "center",
    marginBottom: 8,
    shadowColor: neutralColors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5,
  },
  subscribeButtonText: { fontSize: 16, fontWeight: "600" },
  currentBadge: {
    marginTop: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
  currentBadgeText: { fontSize: 14, fontWeight: "500" },
  currentBadgeSmall: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    marginLeft: "auto",
  },
  currentBadgeSmallText: { fontSize: 12, fontWeight: "600" },
  billingOptions: { gap: 10, marginTop: 16 },
  billingOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  billingLabel: { fontSize: 15, fontWeight: "600" },
  billingSub: { fontSize: 12, marginTop: 2 },
  billingPrice: { fontSize: 16, fontWeight: "700" },
  manageButton: {
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
  manageButtonText: { fontSize: 14, fontWeight: "500" },
  linksRow: { alignItems: "center", gap: 4, paddingVertical: 12 },
  devSection: { marginTop: 20, alignItems: "center" },
  devLabel: { fontSize: 12, marginBottom: 6 },
  devButtons: { flexDirection: "row", gap: 8 },
  devButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  devButtonText: { fontSize: 12, fontWeight: "600" },
  // Cible tactile ≥ 44 pt (lien texte de 14 pt)
  restoreButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  restoreText: { fontSize: 14, fontWeight: "500" },
  faqDivider: { borderTopWidth: 1, marginVertical: 16 },
  faqSection: { marginTop: 4 },
  faqTitle: { fontSize: 18, fontWeight: "700", marginBottom: 12 },
  faqItem: { borderBottomWidth: 1, paddingVertical: 14 },
  faqHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  faqQuestion: { fontSize: 15, fontWeight: "600", flex: 1, paddingRight: 8 },
  faqAnswer: { fontSize: 14, lineHeight: 20, marginTop: 8 },
  legal: { fontSize: 13, lineHeight: 18, textAlign: "center", marginTop: 20 },
});
