import {
  cancelSubscriptionUrl,
  canPurchase,
  defaultSubscriptionPage,
  firstChargeNotice,
  formatDateFr,
  freeTrialLabel,
  getDisplayPrices as getDisplayPricesWith,
  purchaseDisclosure,
  showCancelSubscriptionLink,
  showLifetimeOption,
  storeName,
  trialEndDate,
  trialShownFor,
  type BillingCycle,
  type OfferProduct,
} from "@/utils/premiumOffer";

/** Compte éligible à l'essai (Android, ou iOS confirmé par l'App Store). */
const getDisplayPrices = (products: Partial<Record<BillingCycle, OfferProduct>>) =>
  getDisplayPricesWith(products, { trialEligible: true });

const product = (price: number, priceString: string, intro?: OfferProduct["introPrice"]): OfferProduct => ({
  price,
  priceString,
  currencyCode: "EUR",
  introPrice: intro ?? null,
});

describe("premiumOffer", () => {
  it("uses the store prices when the offerings are loaded", () => {
    const p = getDisplayPrices({
      monthly: product(4.49, "4,49 €"),
      annual: product(34.99, "34,99 €"),
      lifetime: product(89.99, "89,99 €"),
    });
    expect(p.monthly).toBe("4,49 €");
    expect(p.annual).toBe("34,99 €");
    expect(p.lifetime).toBe("89,99 €");
    expect(p.fromStore).toBe(true);
    expect(p.annualSavingsPercent).toBe(35);
  });

  it("falls back to the France prices and never rounds the monthly cost down", () => {
    const p = getDisplayPrices({});
    expect(p.monthly).toBe("4,99 €");
    expect(p.annual).toBe("29,99 €");
    expect(p.lifetime).toBe("69,99 €");
    expect(p.annualPerMonth.replace(/\s/g, " ")).toBe("2,50 €");
    // 29,99 / 12 = 2,4992 : « moins de 2,50 € », jamais « 2,49 € ».
    expect(p.annualPerMonthPhrase.replace(/\s/g, " ")).toBe("moins de 2,50 €");
    // 1 − 29,99 / (12 × 4,99) = 49,9 % : on affiche −49 %, jamais −50 %.
    expect(p.annualSavingsPercent).toBe(49);
    expect(p.fromStore).toBe(false);
    expect(p.annualTrial).toBeNull();
  });

  it("rounds up to the currency's smallest unit (JPY has no decimals)", () => {
    const jpy = (price: number, label: string): OfferProduct => ({ price, priceString: label, currencyCode: "JPY", introPrice: null });
    const p = getDisplayPrices({ monthly: jpy(500, "¥500"), annual: jpy(2990, "¥2,990") });
    // 2 990 / 12 = 249,17 : « moins de 250 ¥ », jamais « 249 ¥ ».
    expect(p.annualPerMonthPhrase.replace(/\s/g, " ")).toMatch(/^moins de 250 (¥|JPY)$/);
  });

  it("never pairs the euro fallback annual price with a store currency", () => {
    const p = getDisplayPrices({ monthly: { price: 4.99, priceString: "$4.99", currencyCode: "USD", introPrice: null } });
    expect(p.annualPerMonthPhrase.replace(/\s/g, " ")).toBe("moins de 2,50 €");
    expect(p.annualSavingsPercent).toBeNull();
  });

  it("gives no saving for a zero or exact-half price", () => {
    expect(getDisplayPrices({ monthly: product(4, "4,00 €"), annual: product(0, "0,00 €") }).annualSavingsPercent).toBeNull();
    expect(getDisplayPrices({ monthly: product(4, "4,00 €"), annual: product(24, "24,00 €") }).annualSavingsPercent).toBe(50);
    expect(getDisplayPrices({ monthly: product(4.99, "4,99 €"), annual: product(59.88, "59,88 €") }).annualSavingsPercent).toBeNull();
  });

  it("an exact 2,49 € per month stays « 2,49 € »", () => {
    expect(getDisplayPrices({ monthly: product(4.99, "4,99 €"), annual: product(29.88, "29,88 €") }).annualPerMonthPhrase.replace(/\s/g, " ")).toBe("2,49 €");
  });

  it("says « moins de » only when the division by 12 is not exact", () => {
    expect(getDisplayPrices({ monthly: product(3.99, "3,99 €"), annual: product(36, "36,00 €") }).annualPerMonthPhrase.replace(/\s/g, " ")).toBe("3,00 €");
  });

  it("announces a trial only when the annual store product has a free intro period", () => {
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" }), true)).toBe("14 jours offerts");
    // App Store reports the 14-day trial as 2 weeks: same wording, no « 2 semaines gratuits ».
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 2, periodUnit: "WEEK" }), true)).toBe("14 jours offerts");
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 1, periodUnit: "DAY" }), true)).toBe("1 jour offert");
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 1, periodUnit: "MONTH" }), true)).toBe("1 mois offert");
    // A paid intro offer is not a free trial.
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 19.99, priceString: "19,99 €", periodNumberOfUnits: 1, periodUnit: "YEAR" }), true)).toBeNull();
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 3, periodUnit: "MONTH" }), true)).toBe("3 mois offerts");
    expect(freeTrialLabel(undefined, true)).toBeNull();
  });

  it("shows no saving when a store price would be compared with a fallback price", () => {
    expect(getDisplayPrices({ annual: product(34.99, "34,99 €") }).annualSavingsPercent).toBeNull();
  });

  it("names only the user's store", () => {
    expect(storeName("ios")).toBe("l'App Store");
    expect(storeName("android")).toBe("Google Play");
  });

  it("discloses trial, price, renewal and cancellation next to the button", () => {
    const prices = getDisplayPrices({
      annual: product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 2, periodUnit: "WEEK" }),
    });
    const annual = purchaseDisclosure("annual", prices, "ios");
    expect(annual).toBe("14 jours offerts, puis 29,99 €/an. Renouvellement automatique, résiliable à tout moment dans l'App Store au moins 24 h avant l'échéance.");
    expect(annual).not.toMatch(/Google/);

    const monthly = purchaseDisclosure("monthly", prices, "android");
    expect(monthly).toMatch(/^4,99 €\/mois\./);
    expect(monthly).not.toMatch(/offert|gratuit/); // no trial on the monthly plan
    expect(monthly).toMatch(/Google Play/);

    expect(purchaseDisclosure("lifetime", prices, "ios")).toBe("Paiement unique de 69,99 €, sans renouvellement. Accès Premium pour la durée d'exploitation de SuiviBaby (CGU §9.7).");
  });

  describe("éligibilité à l'essai (D1, point 2)", () => {
    const trial14 = { price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" };

    it("iOS : essai affiché seulement si l'App Store confirme l'éligibilité", () => {
      expect(trialShownFor("ios", "eligible")).toBe(true);
      expect(trialShownFor("ios", "ineligible")).toBe(false);
      expect(trialShownFor("ios", "unknown")).toBe(false);
      expect(trialShownFor("ios", null)).toBe(false); // vérification en cours
    });

    it("Android : Google ne renvoie que les offres accessibles, le statut (toujours inconnu) est ignoré", () => {
      expect(trialShownFor("android", "unknown")).toBe(true);
      expect(trialShownFor("android", null)).toBe(true);
    });

    it("sans éligibilité : ni badge ni texte d'essai, prix normal", () => {
      expect(freeTrialLabel(product(29.99, "29,99 €", trial14), false)).toBeNull();
      const p = getDisplayPricesWith({ annual: product(29.99, "29,99 €", trial14) }, { trialEligible: false });
      expect(p.annualTrial).toBeNull();
      expect(p.annualTrialPeriod).toBeNull();
      expect(p.annual).toBe("29,99 €");
      expect(purchaseDisclosure("annual", p, "ios")).toMatch(/^29,99 €\/an\./);
    });
  });

  describe("premier prélèvement (D1, point 1)", () => {
    const now = new Date(2026, 11, 17, 10, 30); // 17/12/2026, heure locale
    const annualWith = (intro: OfferProduct["introPrice"]) =>
      getDisplayPrices({
        monthly: product(4.99, "4,99 €"),
        annual: product(29.99, "29,99 €", intro),
        lifetime: product(69.99, "69,99 €"),
      });

    it("essai de 14 DAY (Google Play) : prélèvement à la fin de l'essai", () => {
      const p = annualWith({ price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" });
      expect(firstChargeNotice("annual", p, now)).toBe(
        "Premier prélèvement de 29,99 € le 31/12/2026, sauf résiliation avant.",
      );
    });

    it("essai de 2 WEEK (App Store) : même date que 14 jours", () => {
      const p = annualWith({ price: 0, priceString: "0 €", periodNumberOfUnits: 2, periodUnit: "WEEK" });
      expect(firstChargeNotice("annual", p, now)).toBe(
        "Premier prélèvement de 29,99 € le 31/12/2026, sauf résiliation avant.",
      );
    });

    it("passe l'année et le mois correctement", () => {
      expect(formatDateFr(trialEndDate(new Date(2026, 11, 25), { units: 14, unit: "DAY" }))).toBe("08/01/2027");
      expect(formatDateFr(trialEndDate(new Date(2026, 0, 5), { units: 1, unit: "MONTH" }))).toBe("05/02/2026");
      // Fin de mois bornée : jamais de débordement sur le mois suivant.
      expect(formatDateFr(trialEndDate(new Date(2027, 0, 31), { units: 1, unit: "MONTH" }))).toBe("28/02/2027");
      expect(formatDateFr(trialEndDate(new Date(2028, 1, 29), { units: 1, unit: "YEAR" }))).toBe("28/02/2029");
    });

    it("annuel sans essai : prélevé aujourd'hui", () => {
      const p = annualWith(null);
      expect(firstChargeNotice("annual", p, now)).toBe("Prélevé aujourd'hui : 29,99 €.");
    });

    it("annuel avec essai mais compte non éligible : prélevé aujourd'hui", () => {
      const p = getDisplayPricesWith(
        { annual: product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 2, periodUnit: "WEEK" }) },
        { trialEligible: false },
      );
      expect(firstChargeNotice("annual", p, now)).toBe("Prélevé aujourd'hui : 29,99 €.");
    });

    it("mensuel : prélevé aujourd'hui, jamais d'essai", () => {
      const p = annualWith({ price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" });
      expect(firstChargeNotice("monthly", p, now)).toBe("Prélevé aujourd'hui : 4,99 €.");
    });

    it("à vie : paiement unique aujourd'hui", () => {
      const p = annualWith(null);
      expect(firstChargeNotice("lifetime", p, now)).toBe("Prélevé aujourd'hui : 69,99 €, en une seule fois.");
    });

    it("utilise le prix du store, pas le prix de repli", () => {
      const p = getDisplayPrices({
        monthly: product(5.49, "5,49 €"),
        annual: product(34.99, "34,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" }),
        lifetime: product(79.99, "79,99 €"),
      });
      expect(firstChargeNotice("annual", p, now)).toMatch(/^Premier prélèvement de 34,99 € /);
      expect(firstChargeNotice("monthly", p, now)).toBe("Prélevé aujourd'hui : 5,49 €.");
    });
  });

  describe("chargement des offres (D1, points 3 et 4)", () => {
    it("masque « À vie » seulement quand le store est chargé sans achat à vie", () => {
      expect(showLifetimeOption("loaded", false)).toBe(false);
      expect(showLifetimeOption("loaded", true)).toBe(true);
      expect(showLifetimeOption("loading", false)).toBe(true);
      expect(showLifetimeOption("error", false)).toBe(true);
    });

    it("n'autorise l'achat qu'avec les prix du store", () => {
      expect(canPurchase("loaded")).toBe(true);
      expect(canPurchase("loading")).toBe(false);
      expect(canPurchase("error")).toBe(false);
    });
  });
});

describe("lifetimeOverSubscriptionNotice", () => {
  const { lifetimeOverSubscriptionNotice } = require("@/utils/premiumOffer");
  it("abonné annuel ou mensuel : rappel de résilier dans le bon store", () => {
    expect(lifetimeOverSubscriptionNotice("annual", "android")).toBe(
      "Votre abonnement annuel continuera d'être facturé : résiliez-le dans Google Play après l'achat pour ne pas payer deux fois.",
    );
    expect(lifetimeOverSubscriptionNotice("monthly", "ios")).toContain("mensuel");
    expect(lifetimeOverSubscriptionNotice("monthly", "ios")).toContain("l'App Store");
  });
  it("pas d'abonnement store en cours : rien", () => {
    for (const b of ["lifetime", "unknown", null, undefined]) {
      expect(lifetimeOverSubscriptionNotice(b, "android")).toBeNull();
    }
  });
});

describe("ownsLifetime", () => {
  const { ownsLifetime } = require("@/utils/premiumOffer");
  it("vrai seulement pour un compte payant à vie", () => {
    expect(ownsLifetime("premium", "lifetime")).toBe(true);
    expect(ownsLifetime("family", "lifetime")).toBe(true);
    expect(ownsLifetime("free", "lifetime")).toBe(false);
    expect(ownsLifetime("premium", "annual")).toBe(false);
    expect(ownsLifetime(undefined, undefined)).toBe(false);
  });
});

describe("lien « Résilier mon abonnement »", () => {
  it("abonné (pas « À vie ») : toujours affiché, même sans abonnement vu par RevenueCat", () => {
    expect(showCancelSubscriptionLink("premium", false, { hasActiveSubscription: false })).toBe(true);
    expect(showCancelSubscriptionLink("premium", false, null)).toBe(true);
  });
  it("« À vie » : masqué seulement si RevenueCat confirme qu'aucun abonnement ne court", () => {
    expect(showCancelSubscriptionLink("premium", true, { hasActiveSubscription: false })).toBe(false);
    // « À vie » + annuel pas encore résilié (cas de la PR #182).
    expect(showCancelSubscriptionLink("premium", true, { hasActiveSubscription: true })).toBe(true);
    // RevenueCat muet : affiché.
    expect(showCancelSubscriptionLink("premium", true, null)).toBe(true);
  });
  it("compte gratuit : pas de lien", () => {
    expect(showCancelSubscriptionLink("free", false, { hasActiveSubscription: true })).toBe(false);
  });
  it("page du store : celle de RevenueCat si Apple ou Google en https, sinon celle de l'appareil", () => {
    expect(cancelSubscriptionUrl("https://apps.apple.com/account/subscriptions", "android")).toBe("https://apps.apple.com/account/subscriptions");
    expect(cancelSubscriptionUrl("https://play.google.com/store/account/subscriptions?sku=premium", "ios")).toBe("https://play.google.com/store/account/subscriptions?sku=premium");
    expect(cancelSubscriptionUrl("https://billing.stripe.com/p/x", "android")).toBe("https://play.google.com/store/account/subscriptions");
    expect(cancelSubscriptionUrl("http://play.google.com/x", "android")).toBe("https://play.google.com/store/account/subscriptions");
    expect(cancelSubscriptionUrl("pas une url", "ios")).toBe("https://apps.apple.com/account/subscriptions");
    expect(cancelSubscriptionUrl(null, "android")).toBe("https://play.google.com/store/account/subscriptions");
    expect(defaultSubscriptionPage("ios")).toBe("https://apps.apple.com/account/subscriptions");
  });
});
