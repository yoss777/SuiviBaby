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
