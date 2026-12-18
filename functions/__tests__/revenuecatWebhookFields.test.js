/* global describe, it, expect, jest, beforeEach, afterEach */
// Webhook RevenueCat sur un Firestore en mémoire : champs écrits dans
// subscriptions/{uid} (date de fin effacée sans expiration_at_ms).
require("./setup");
const admin = require("firebase-admin");
const { memoryStore } = require("./memoryFirestore");
const fns = require("../index");

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

const send = async (event) => {
  const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
  await fns.revenueCatWebhook(
    { method: "POST", headers: { authorization: "Bearer topsecret" }, body: { event: { app_user_id: "u1", event_timestamp_ms: NOW, ...event } } },
    res,
  );
  return res;
};

describe("revenueCatWebhook — date de fin et type de période", () => {
  const originalSecret = process.env.REVENUECAT_WEBHOOK_SECRET;
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.REVENUECAT_WEBHOOK_SECRET = "topsecret";
    admin.auth.mockReturnValue({ getUser: jest.fn(async (uid) => ({ uid })) });
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.REVENUECAT_WEBHOOK_SECRET;
    else process.env.REVENUECAT_WEBHOOK_SECRET = originalSecret;
  });

  it("droit promotionnel à vie (sans expiration_at_ms) : l'ancienne date de fin est effacée", async () => {
    const docs = memoryStore({
      "subscriptions/u1": { tier: "premium", status: "active", expiresAt: new Date(NOW - DAY).toISOString(), lastEventTimestampMs: NOW - DAY },
    });
    const res = await send({ id: "promo-1", type: "NON_RENEWING_PURCHASE", entitlement_ids: ["premium"], product_id: "rc_promo_premium_lifetime", period_type: "PROMOTIONAL" });
    expect(res.status).toHaveBeenCalledWith(200);
    const sub = docs.get("subscriptions/u1");
    expect(sub).not.toHaveProperty("expiresAt");
    expect(sub).toMatchObject({ tier: "premium", status: "active", billingPeriod: "lifetime" });
  });

  it("achat Google Play fait en anonyme : rattaché au uid Firebase trouvé en alias, période lue dans le forfait de base", async () => {
    const docs = memoryStore({});
    const res = await send({
      id: "anon-1",
      type: "INITIAL_PURCHASE",
      app_user_id: "$RCAnonymousID:87774ae4",
      original_app_user_id: "$RCAnonymousID:87774ae4",
      aliases: ["$RCAnonymousID:87774ae4", "$RCAnonymousID:39e49074", "u1"],
      entitlement_ids: ["premium"],
      product_id: "premium:annual",
      period_type: "TRIAL",
      store: "PLAY_STORE",
      expiration_at_ms: NOW + 14 * DAY,
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium", status: "active", billingPeriod: "annual" });
  });

  it("achat anonyme sans aucun uid Firebase : ignoré, rien n'est écrit", async () => {
    const docs = memoryStore({});
    const res = await send({
      id: "anon-2",
      type: "INITIAL_PURCHASE",
      app_user_id: "$RCAnonymousID:aaa",
      aliases: ["$RCAnonymousID:aaa"],
      entitlement_ids: ["premium"],
      product_id: "premium:monthly",
    });
    expect(res.send).toHaveBeenCalledWith("OK - skipped anonymous");
    expect(docs.size).toBe(0);
  });

  it("alias malformé (chemin Firestore) : écarté, l'alias valide suivant est retenu", async () => {
    const docs = memoryStore({});
    await send({
      id: "anon-3",
      type: "INITIAL_PURCHASE",
      app_user_id: "$RCAnonymousID:aaa",
      aliases: ["a/b", "u1"],
      entitlement_ids: ["premium"],
      product_id: "premium:monthly",
    });
    expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium", billingPeriod: "monthly" });
    expect(docs.has("subscriptions/a/b")).toBe(false);
  });

  it("deux uid Firebase en alias : aucun choix, rien n'est écrit", async () => {
    const docs = memoryStore({});
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await send({
      id: "anon-4",
      type: "INITIAL_PURCHASE",
      app_user_id: "$RCAnonymousID:aaa",
      aliases: ["$RCAnonymousID:aaa", "u1", "u2"],
      entitlement_ids: ["premium"],
      product_id: "premium:annual",
    });
    expect(res.send).toHaveBeenCalledWith("OK - ambiguous user");
    expect(docs.size).toBe(0);
    expect(error.mock.calls[0][0]).toMatch(/UNATTRIBUTED PURCHASE .*event=anon-4 product=premium:annual/);
    error.mockRestore();
  });

  it("app_user_id réel : prioritaire sur les alias", async () => {
    const docs = memoryStore({});
    await send({
      id: "real-1",
      type: "INITIAL_PURCHASE",
      app_user_id: "u1",
      aliases: ["u2"],
      entitlement_ids: ["premium"],
      product_id: "premium:annual",
    });
    expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium" });
    expect(docs.has("subscriptions/u2")).toBe(false);
  });

  describe("achat « À vie » à côté d'un abonnement", () => {
    const LIFETIME = { tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime", lastEventTimestampMs: NOW - DAY };

    it("renouvellement de l'annuel : l'achat à vie reste, l'annuel est gardé à part", async () => {
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME } });
      const exp = NOW + 30 * 60 * 1000;
      await send({ id: "lt-1", type: "RENEWAL", entitlement_ids: ["premium"], product_id: "premium:annual", period_type: "NORMAL", expiration_at_ms: exp });
      const sub = docs.get("subscriptions/u1");
      expect(sub).toMatchObject({ tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime" });
      expect(sub).not.toHaveProperty("expiresAt");
      expect(sub.otherSubscription).toMatchObject({ billingPeriod: "annual", status: "active", productId: "premium:annual", expiresAt: new Date(exp).toISOString() });
    });

    it("expiration de l'annuel : le compte reste Premium à vie", async () => {
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME } });
      await send({ id: "lt-2", type: "EXPIRATION", entitlement_ids: ["premium"], product_id: "premium:annual" });
      expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium", status: "active", billingPeriod: "lifetime" });
      expect(docs.get("subscriptions/u1").otherSubscription).toMatchObject({ tier: "free", status: "expired" });
    });

    it("abonné annuel qui achète « À vie » : l'annuel est gardé à part", async () => {
      const annualEnd = new Date(NOW + 300 * DAY).toISOString();
      const docs = memoryStore({ "subscriptions/u1": { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium:annual", expiresAt: annualEnd, lastEventTimestampMs: NOW - DAY } });
      await send({ id: "lt-3", type: "NON_RENEWING_PURCHASE", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
      const sub = docs.get("subscriptions/u1");
      expect(sub).toMatchObject({ billingPeriod: "lifetime", productId: "premium_lifetime" });
      expect(sub).not.toHaveProperty("expiresAt");
      expect(sub.otherSubscription).toMatchObject({ billingPeriod: "annual", expiresAt: annualEnd });
    });

    it("achat à vie remboursé : l'annuel gardé à part reprend s'il court encore", async () => {
      const annualEnd = new Date(NOW + 300 * DAY).toISOString();
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME, otherSubscription: { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium:annual", expiresAt: annualEnd } } });
      await send({ id: "lt-4", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
      const sub = docs.get("subscriptions/u1");
      expect(sub).toMatchObject({ tier: "premium", status: "active", billingPeriod: "annual", expiresAt: annualEnd, productId: "premium:annual" });
      expect(sub).not.toHaveProperty("otherSubscription");
    });

    it("achat à vie remboursé sans autre abonnement : gratuit", async () => {
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME } });
      await send({ id: "lt-5", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
      expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "free", status: "expired" });
    });

    it("restauration : le prix et le type de période de l'achat à vie ne suivent pas l'annuel", async () => {
      const annualEnd = new Date(NOW + 300 * DAY).toISOString();
      const docs = memoryStore({ "subscriptions/u1": {
        ...LIFETIME, periodType: "NORMAL", priceAmount: 59.99, priceCurrency: "EUR", priceProductId: "premium_lifetime",
        otherSubscription: { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium:annual", expiresAt: annualEnd },
      } });
      await send({ id: "lt-6", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", entitlement_ids: ["premium"], product_id: "premium_lifetime",
        period_type: "NORMAL", price_in_purchased_currency: 59.99, currency: "EUR" });
      const sub = docs.get("subscriptions/u1");
      expect(sub).toMatchObject({ billingPeriod: "annual", lastEvent: "CANCELLATION", lastEventTimestampMs: NOW });
      for (const f of ["periodType", "priceAmount", "priceCurrency", "priceProductId", "otherSubscription"]) {
        expect(sub).not.toHaveProperty(f);
      }
    });

    it("achat à vie remboursé quand l'annuel gardé à part a expiré : gratuit, plus rien de gardé", async () => {
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME, otherSubscription: { tier: "free", status: "expired", billingPeriod: "annual", expiresAt: null } } });
      await send({ id: "lt-7", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
      const sub = docs.get("subscriptions/u1");
      expect(sub).toMatchObject({ tier: "free", status: "expired" });
      expect(sub).not.toHaveProperty("otherSubscription");
    });

    it("événement ancien de l'annuel gardé à part : ignoré", async () => {
      const recentEnd = new Date(NOW + 60 * DAY).toISOString();
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME, otherSubscription: { tier: "premium", status: "active", billingPeriod: "annual", expiresAt: recentEnd, lastEventTimestampMs: NOW } } });
      await send({ id: "lt-8", type: "CANCELLATION", event_timestamp_ms: NOW - 1000, entitlement_ids: ["premium"], product_id: "premium:annual", expiration_at_ms: NOW + DAY });
      expect(docs.get("subscriptions/u1").otherSubscription).toMatchObject({ status: "active", expiresAt: recentEnd, lastEventTimestampMs: NOW });
    });

    it("expiration de l'annuel gardé à part sans date : l'ancienne date n'est pas reportée", async () => {
      const docs = memoryStore({ "subscriptions/u1": { ...LIFETIME, otherSubscription: { tier: "premium", status: "active", billingPeriod: "annual", expiresAt: new Date(NOW + DAY).toISOString() } } });
      await send({ id: "lt-9", type: "EXPIRATION", entitlement_ids: ["premium"], product_id: "premium:annual" });
      expect(docs.get("subscriptions/u1").otherSubscription).toMatchObject({ tier: "free", status: "expired", expiresAt: null });
    });

    it("retrait d'un achat à vie que le document ne porte pas : l'annuel en cours est gardé", async () => {
      const annualEnd = new Date(NOW + 300 * DAY).toISOString();
      const docs = memoryStore({ "subscriptions/u1": { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium:annual", expiresAt: annualEnd, lastEventTimestampMs: NOW - DAY } });
      await send({ id: "lt-10", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
      expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium", status: "active", billingPeriod: "annual", expiresAt: annualEnd });
    });

    it("TRANSFER d'un achat à vie : l'abonnement gardé à part le suit et quitte la source", async () => {
      const other = { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium:annual", expiresAt: new Date(NOW + 300 * DAY).toISOString() };
      const docs = memoryStore({
        "subscriptions/src": { tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime", otherSubscription: other },
        "subscriptions/dst": { tier: "free", status: "expired" },
      });
      await send({ id: "lt-11", type: "TRANSFER", app_user_id: undefined, transferred_from: ["src"], transferred_to: ["dst"] });
      expect(docs.get("subscriptions/dst").otherSubscription).toEqual(other);
      expect(docs.get("subscriptions/src")).not.toHaveProperty("otherSubscription");
    });
  });

  it("sans date de fin, cleanupExpiredSubscriptions ne coupe plus l'accès", async () => {
    const docs = memoryStore({
      "subscriptions/u1": { tier: "premium", status: "active", expiresAt: new Date(NOW - DAY).toISOString() },
    });
    await send({ id: "promo-2", type: "NON_RENEWING_PURCHASE", entitlement_ids: ["premium"], product_id: "rc_promo_premium_lifetime" });
    await fns.cleanupExpiredSubscriptions();
    expect(docs.get("subscriptions/u1")).toMatchObject({ tier: "premium", status: "active" });
  });

  it("avec expiration_at_ms : la date de fin est écrite", async () => {
    const docs = memoryStore({});
    const exp = NOW + 14 * DAY;
    await send({ id: "trial-1", type: "INITIAL_PURCHASE", entitlement_ids: ["premium"], product_id: "premium_annual", period_type: "TRIAL", expiration_at_ms: exp });
    expect(docs.get("subscriptions/u1").expiresAt).toBe(new Date(exp).toISOString());
  });

  it("produit à vie acheté sans expiration_at_ms (INITIAL_PURCHASE) : date de fin effacée", async () => {
    const docs = memoryStore({ "subscriptions/u1": { tier: "free", status: "expired", expiresAt: new Date(NOW - DAY).toISOString() } });
    await send({ id: "life-1", type: "INITIAL_PURCHASE", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("expiresAt");
  });

  it("droit promotionnel (store PROMOTIONAL) sans date : date de fin effacée", async () => {
    const docs = memoryStore({ "subscriptions/u1": { tier: "free", status: "expired", expiresAt: new Date(NOW - DAY).toISOString() } });
    await send({ id: "promo-3", type: "INITIAL_PURCHASE", entitlement_ids: ["premium"], product_id: "rc_promo_premium", store: "PROMOTIONAL" });
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("expiresAt");
  });

  it.each([
    ["CANCELLATION", { cancel_reason: "UNSUBSCRIBE" }, "cancelled"],
    ["BILLING_ISSUE", {}, "billing_issue"],
    ["EXPIRATION", {}, "expired"],
    ["UNCANCELLATION", {}, "active"],
    ["RENEWAL", {}, "active"],
    ["PRODUCT_CHANGE", {}, "active"],
  ])("%s sans expiration_at_ms : la date de fin connue est gardée", async (type, extra, status) => {
    const known = new Date(NOW + 10 * DAY).toISOString();
    const docs = memoryStore({ "subscriptions/u1": { tier: "premium", status: "active", billingPeriod: "annual", expiresAt: known, lastEventTimestampMs: NOW - DAY } });
    await send({ id: `keep-${type}`, type, entitlement_ids: ["premium"], product_id: "premium_annual", ...extra });
    expect(docs.get("subscriptions/u1")).toMatchObject({ status, expiresAt: known });
  });

  it("TEMPORARY_ENTITLEMENT_GRANT sans date, même sur un produit à vie : la date connue est gardée", async () => {
    const known = new Date(NOW - DAY).toISOString();
    const docs = memoryStore({ "subscriptions/u1": { tier: "free", status: "expired", expiresAt: known } });
    await send({ id: "tmp-1", type: "TEMPORARY_ENTITLEMENT_GRANT", entitlement_ids: ["premium"], product_id: "premium_lifetime" });
    expect(docs.get("subscriptions/u1")).toMatchObject({ status: "active", expiresAt: known });
  });

  it("TEMPORARY_ENTITLEMENT_GRANT avec expiration_at_ms : la date est écrite", async () => {
    const docs = memoryStore({});
    const exp = NOW + DAY;
    await send({ id: "tmp-2", type: "TEMPORARY_ENTITLEMENT_GRANT", entitlement_ids: ["premium"], product_id: "premium_annual", expiration_at_ms: exp });
    expect(docs.get("subscriptions/u1").expiresAt).toBe(new Date(exp).toISOString());
  });

  it("TRANSFER vers une destination en TRIAL : type de période, prix et marqueur effacés", async () => {
    const docs = memoryStore({
      "subscriptions/src": { tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime" },
      "subscriptions/dst": {
        tier: "premium",
        status: "active",
        billingPeriod: "monthly",
        productId: "premium_monthly",
        periodType: "TRIAL",
        expiresAt: new Date(NOW + 3 * DAY).toISOString(),
        priceAmount: 4.99,
        priceCurrency: "EUR",
        priceProductId: "premium_monthly",
        trialReminderSentAt: { toMillis: () => NOW },
      },
    });
    await send({ id: "tr-2", type: "TRANSFER", app_user_id: undefined, transferred_from: ["src"], transferred_to: ["dst"] });
    const dst = docs.get("subscriptions/dst");
    expect(dst).toMatchObject({ tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime" });
    for (const f of ["periodType", "priceAmount", "priceCurrency", "priceProductId", "trialReminderSentAt", "expiresAt"]) {
      expect(dst).not.toHaveProperty(f);
    }
  });

  it("TRANSFER d'un essai : type de période et marqueur de la source suivent le droit", async () => {
    const exp = new Date(NOW + 3 * DAY).toISOString();
    const sentAt = { toMillis: () => NOW - DAY };
    const docs = memoryStore({
      "subscriptions/src": { tier: "premium", status: "active", billingPeriod: "annual", productId: "premium_annual", periodType: "TRIAL", expiresAt: exp, trialReminderSentAt: sentAt },
      "subscriptions/dst": { tier: "free", status: "expired", priceAmount: 4.99, priceCurrency: "EUR", priceProductId: "premium_monthly" },
    });
    await send({ id: "tr-3", type: "TRANSFER", app_user_id: undefined, transferred_from: ["src"], transferred_to: ["dst"] });
    const dst = docs.get("subscriptions/dst");
    expect(dst).toMatchObject({ periodType: "TRIAL", expiresAt: exp, trialReminderSentAt: sentAt });
    expect(dst).not.toHaveProperty("priceAmount");
  });

  it("TRANSFER d'un droit sans date de fin : la date de fin de la destination est effacée", async () => {
    const docs = memoryStore({
      "subscriptions/src": { tier: "premium", status: "active", billingPeriod: "lifetime", productId: "premium_lifetime" },
      "subscriptions/dst": { tier: "free", status: "expired", expiresAt: new Date(NOW - 30 * DAY).toISOString() },
    });
    await send({ id: "tr-1", type: "TRANSFER", app_user_id: undefined, transferred_from: ["src"], transferred_to: ["dst"] });
    const dst = docs.get("subscriptions/dst");
    expect(dst).toMatchObject({ tier: "premium", status: "active", billingPeriod: "lifetime" });
    expect(dst).not.toHaveProperty("expiresAt");
  });
});
