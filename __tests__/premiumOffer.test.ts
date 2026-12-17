import { freeTrialLabel, getDisplayPrices, purchaseDisclosure, storeName, type OfferProduct } from "@/utils/premiumOffer";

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
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 14, periodUnit: "DAY" }))).toBe("14 jours offerts");
    // App Store reports the 14-day trial as 2 weeks: same wording, no « 2 semaines gratuits ».
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 2, periodUnit: "WEEK" }))).toBe("14 jours offerts");
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 1, periodUnit: "DAY" }))).toBe("1 jour offert");
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 1, periodUnit: "MONTH" }))).toBe("1 mois offert");
    // A paid intro offer is not a free trial.
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 19.99, priceString: "19,99 €", periodNumberOfUnits: 1, periodUnit: "YEAR" }))).toBeNull();
    expect(freeTrialLabel(product(29.99, "29,99 €", { price: 0, priceString: "0 €", periodNumberOfUnits: 3, periodUnit: "MONTH" }))).toBe("3 mois offerts");
    expect(freeTrialLabel(undefined)).toBeNull();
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
});
