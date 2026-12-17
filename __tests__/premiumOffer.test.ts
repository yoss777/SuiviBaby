import {
  freeTrialLabel,
  getDisplayPrices,
  isLifetimeLaunchPeriod,
  lifetimeLaunchNote,
  purchaseDisclosure,
  storeName,
  type OfferProduct,
} from "@/utils/premiumOffer";

const DURING_LAUNCH = new Date(2027, 0, 7, 12);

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

  it("falls back to the launch prices and never rounds the monthly cost down", () => {
    const p = getDisplayPrices({}, DURING_LAUNCH);
    expect(p.annual).toBe("29,99 €");
    expect(p.lifetime).toBe("49,99 €");
    expect(p.annualPerMonth.replace(/\s/g, " ")).toBe("2,50 €");
    // 29,99 / 12 = 2,4992 : « moins de 2,50 € », jamais « 2,49 € ».
    expect(p.annualPerMonthPhrase.replace(/\s/g, " ")).toBe("moins de 2,50 €");
    expect(p.annualSavingsPercent).toBe(37);
    expect(p.fromStore).toBe(false);
    expect(p.annualTrial).toBeNull();
  });

  it("says « moins de » only when the division by 12 is not exact", () => {
    expect(getDisplayPrices({ monthly: product(3.99, "3,99 €"), annual: product(36, "36,00 €") }).annualPerMonthPhrase.replace(/\s/g, " ")).toBe("3,00 €");
  });

  it("switches the lifetime fallback to 69,99 € after 4 April 2027", () => {
    expect(isLifetimeLaunchPeriod(new Date(2027, 3, 4, 23, 59))).toBe(true);
    expect(isLifetimeLaunchPeriod(new Date(2027, 3, 5, 0, 0))).toBe(false);
    expect(lifetimeLaunchNote(DURING_LAUNCH)).toBe("prix de lancement jusqu'au 4 avril 2027");
    expect(lifetimeLaunchNote(new Date(2027, 3, 5))).toBeNull();
    expect(getDisplayPrices({}, new Date(2027, 3, 5)).lifetime).toBe("69,99 €");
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
    }, DURING_LAUNCH);
    const annual = purchaseDisclosure("annual", prices, "ios");
    expect(annual).toBe("14 jours offerts, puis 29,99 €/an. Renouvellement automatique, résiliable à tout moment dans l'App Store au moins 24 h avant l'échéance.");
    expect(annual).not.toMatch(/Google/);

    const monthly = purchaseDisclosure("monthly", prices, "android");
    expect(monthly).toMatch(/^3,99 €\/mois\./);
    expect(monthly).not.toMatch(/offert|gratuit/); // no trial on the monthly plan
    expect(monthly).toMatch(/Google Play/);

    expect(purchaseDisclosure("lifetime", prices, "ios")).toBe("Paiement unique de 49,99 €, sans renouvellement. Accès Premium pour la durée d'exploitation de SuiviBaby (CGU §9.7).");
  });
});
