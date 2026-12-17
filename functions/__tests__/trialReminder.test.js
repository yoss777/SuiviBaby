/* global describe, it, expect, jest, beforeEach, afterEach */
// Rappel J-3 avant la fin de l'essai (D1 du board) : sélection des comptes,
// envoi unique (trialReminderSentAt), e-mail et push, erreurs isolées.
require("./setup");
const { memoryStore } = require("./memoryFirestore");
const { Expo } = require("expo-server-sdk");
const { Resend } = require("resend");
const admin = require("firebase-admin");

const expoClient = {
  sendPushNotificationsAsync: jest.fn(),
  chunkPushNotifications: jest.fn((m) => [m]),
};
Expo.mockImplementation(() => expoClient);
Expo.isExpoPushToken = jest.fn((t) => typeof t === "string" && t.startsWith("ExponentPushToken["));
const fns = require("../index");
const { buildTrialReminder, isTrialReminderDue, runTrialEndingReminders } = require("../src/billing/trialReminder");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-17T09:00:00Z"); // 10:00 à Paris
const iso = (ms) => new Date(ms).toISOString();
const trial = (extra = {}) => ({
  tier: "premium",
  status: "active",
  periodType: "TRIAL",
  billingPeriod: "annual",
  productId: "premium_annual",
  expiresAt: iso(NOW + 3 * DAY),
  ...extra,
});
const pushed = () => expoClient.sendPushNotificationsAsync.mock.calls.flatMap(([chunk]) => chunk);

describe("isTrialReminderDue", () => {
  it("retient un essai actif qui finit dans 3 jours (± 12 h)", () => {
    expect(isTrialReminderDue(trial(), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 2.5 * DAY) }), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 3.5 * DAY) }), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ status: "trial" }), NOW)).toBe(true);
  });

  it("passage à l'heure d'hiver : la fin de fenêtre est élargie d'une heure", () => {
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 3.5 * DAY + 60 * 60 * 1000) }), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 3.5 * DAY + 61 * 60 * 1000) }), NOW)).toBe(false);
  });

  it("rattrapage : un essai qui finit entre + 1,5 j et + 2,5 j sans marqueur est retenu", () => {
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 2 * DAY) }), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 1.5 * DAY) }), NOW)).toBe(true);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 2 * DAY), trialReminderSentAt: { toMillis: () => NOW - DAY } }), NOW)).toBe(false);
  });

  it("écarte le reste : hors fenêtre, pas un essai, résilié, gratuit, déjà prévenu, sans date", () => {
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 1.4 * DAY) }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ expiresAt: iso(NOW + 3.6 * DAY) }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ periodType: "INTRO" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ periodType: "PROMOTIONAL" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ periodType: "NORMAL" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ periodType: undefined }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ status: "cancelled" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ status: "billing_issue" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ tier: "free" }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ trialReminderSentAt: { toMillis: () => NOW - DAY } }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ expiresAt: undefined }), NOW)).toBe(false);
    expect(isTrialReminderDue(trial({ expiresAt: "pas une date" }), NOW)).toBe(false);
  });
});

describe("buildTrialReminder", () => {
  it("date JJ/MM/AAAA (Paris) et prix inconnu : renvoi au prix du store", () => {
    const c = buildTrialReminder(trial({ expiresAt: "2026-12-20T23:30:00.000Z" }));
    expect(c.endDate).toBe("21/12/2026");
    expect(c.text).toContain("Votre essai SuiviBaby Premium se termine le 21/12/2026.");
    expect(c.text).toContain("Sans résiliation avant cette date (sur iPhone, au moins 24 h avant), votre abonnement annuel démarre et le prix annuel affiché par votre store sera prélevé.");
    expect(c.text).toContain("iPhone : Réglages → votre nom → Abonnements");
    expect(c.text).toContain("Android : Google Play → Paiements et abonnements");
    expect(c.push.body).not.toMatch(/€/);
  });

  it("prix mémorisé pour ce produit : montant annoncé", () => {
    const c = buildTrialReminder(trial({ priceAmount: 29.99, priceCurrency: "EUR", priceProductId: "premium_annual" }));
    expect(c.text).toMatch(/démarre et 29,99\s€ sera prélevé\./);
  });

  it("prix d'un autre produit : pas annoncé", () => {
    const c = buildTrialReminder(trial({ priceAmount: 4.99, priceCurrency: "EUR", priceProductId: "premium_monthly" }));
    expect(c.text).toContain("le prix annuel affiché par votre store");
  });
});

describe("runTrialEndingReminders", () => {
  let resend;
  let getUser;
  let logSpy;
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    expoClient.sendPushNotificationsAsync.mockImplementation(async (chunk) => chunk.map(() => ({ status: "ok", id: "x" })));
    resend = { emails: { send: jest.fn(async () => ({ data: { id: "mail" } })) } };
    getUser = jest.fn(async (uid) => ({ uid, email: `${uid}@exemple.fr` }));
    admin.auth.mockReturnValue({ getUser });
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("ne vise que les essais en cours dans la fenêtre, puis marque trialReminderSentAt", async () => {
    const docs = memoryStore({
      "subscriptions/due": trial(),
      "subscriptions/paid": trial({ periodType: "NORMAL" }),
      "subscriptions/cancelled": trial({ status: "cancelled" }),
      "subscriptions/tooSoon": trial({ expiresAt: iso(NOW + 1 * DAY) }),
      "subscriptions/tooLate": trial({ expiresAt: iso(NOW + 5 * DAY) }),
      "subscriptions/lifetime": { tier: "premium", status: "active", billingPeriod: "lifetime" },
      "device_tokens/t1": { userId: "due", enabled: true, token: "ExponentPushToken[a]" },
      "device_tokens/t2": { userId: "due", enabled: false, token: "ExponentPushToken[off]" },
    });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });

    expect(stats).toMatchObject({ due: 1, emailed: 1, pushed: 1, errors: 0 });
    expect(resend.emails.send).toHaveBeenCalledTimes(1);
    expect(resend.emails.send.mock.calls[0][0]).toMatchObject({ to: "due@exemple.fr", subject: "Votre essai SuiviBaby Premium se termine le 20/12/2026" });
    expect(pushed()).toEqual([expect.objectContaining({ to: "ExponentPushToken[a]", data: { type: "trial_reminder", route: "/settings/premium" } })]);
    expect(docs.get("subscriptions/due").trialReminderSentAt.toMillis()).toBe(NOW);
    for (const id of ["paid", "cancelled", "tooSoon", "tooLate", "lifetime"]) {
      expect(docs.get(`subscriptions/${id}`)).not.toHaveProperty("trialReminderSentAt");
    }
  });

  it("idempotent : un second passage n'envoie rien", async () => {
    memoryStore({ "subscriptions/u1": trial(), "device_tokens/t1": { userId: "u1", enabled: true, token: "ExponentPushToken[a]" } });
    await runTrialEndingReminders({ resend, nowMs: NOW });
    const second = await runTrialEndingReminders({ resend, nowMs: NOW + 60_000 });
    expect(second.due).toBe(0);
    expect(resend.emails.send).toHaveBeenCalledTimes(1);
    expect(expoClient.sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("idempotent : marqueur posé entre la requête et la transaction (exécution concurrente) → pas d'envoi", async () => {
    memoryStore({ "subscriptions/u1": trial() }, {
      txRetries: 1,
      beforeRetry: (docs) => docs.set("subscriptions/u1", { ...docs.get("subscriptions/u1"), trialReminderSentAt: { toMillis: () => NOW } }),
    });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ due: 1, skipped: 1, emailed: 0 });
    expect(resend.emails.send).not.toHaveBeenCalled();
  });

  it("une erreur sur un compte ne bloque pas les autres", async () => {
    const docs = memoryStore({ "subscriptions/bad": trial(), "subscriptions/good": trial() });
    getUser.mockImplementation(async (uid) => {
      if (uid === "bad") throw Object.assign(new Error("auth down"), { code: "auth/internal-error" });
      return { uid, email: `${uid}@exemple.fr` };
    });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ due: 2, emailed: 1, errors: 1 });
    expect(resend.emails.send.mock.calls[0][0].to).toBe("good@exemple.fr");
    // Rien n'est parti pour « bad » : le marqueur est retiré (relance manuelle possible).
    expect(docs.get("subscriptions/bad")).not.toHaveProperty("trialReminderSentAt");
    expect(docs.get("subscriptions/good")).toHaveProperty("trialReminderSentAt");
  });

  it("e-mail en échec mais push livré : le rappel compte comme envoyé", async () => {
    const docs = memoryStore({ "subscriptions/u1": trial(), "device_tokens/t1": { userId: "u1", enabled: true, token: "ExponentPushToken[a]" } });
    resend.emails.send.mockResolvedValue({ error: { name: "validation_error", message: "bad" } });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ emailed: 0, pushed: 1, errors: 1 });
    expect(docs.get("subscriptions/u1")).toHaveProperty("trialReminderSentAt");
  });

  it("e-mail en échec sans jeton push : erreur et marqueur retiré", async () => {
    const docs = memoryStore({ "subscriptions/u1": trial() });
    resend.emails.send.mockResolvedValue({ error: { name: "validation_error", message: "bad" } });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ emailed: 0, pushed: 0, errors: 1 });
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("trialReminderSentAt");
  });

  it("envoi en échec la veille : rattrapé le lendemain (J-2), une seule fois", async () => {
    const docs = memoryStore({ "subscriptions/u1": trial() });
    resend.emails.send.mockResolvedValueOnce({ error: { name: "application_error", message: "down" } });
    const first = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(first).toMatchObject({ emailed: 0, errors: 1 });
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("trialReminderSentAt");

    const next = await runTrialEndingReminders({ resend, nowMs: NOW + DAY });
    expect(next).toMatchObject({ due: 1, emailed: 1, errors: 0 });
    expect(resend.emails.send.mock.calls[1][0].subject).toBe("Votre essai SuiviBaby Premium se termine le 20/12/2026");
    expect(docs.get("subscriptions/u1").trialReminderSentAt.toMillis()).toBe(NOW + DAY);

    const after = await runTrialEndingReminders({ resend, nowMs: NOW + 2 * DAY });
    expect(after.due).toBe(0);
  });

  it("ni e-mail ni jeton push : skipped, pas de marqueur", async () => {
    const docs = memoryStore({ "subscriptions/u1": trial() });
    getUser.mockImplementation(async (uid) => ({ uid }));
    const info = jest.spyOn(require("firebase-functions/logger"), "info").mockImplementation(() => {});
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    const messages = info.mock.calls.map(([m]) => m);
    info.mockRestore();
    expect(messages).toContain("sendTrialEndingReminders: skipped, ni e-mail ni jeton push");
    expect(messages).not.toContain("sendTrialEndingReminders: rappel envoyé");
    expect(stats).toMatchObject({ due: 1, skipped: 1, emailed: 0, pushed: 0, errors: 0 });
    expect(resend.emails.send).not.toHaveBeenCalled();
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("trialReminderSentAt");
  });

  it("push désactivé par l'utilisateur : e-mail seul", async () => {
    memoryStore({
      "subscriptions/u1": trial(),
      "user_preferences/u1": { notifications: { push: false } },
      "device_tokens/t1": { userId: "u1", enabled: true, token: "ExponentPushToken[a]" },
    });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ emailed: 1, pushed: 0 });
    expect(expoClient.sendPushNotificationsAsync).not.toHaveBeenCalled();
  });

  it("compte supprimé ou en cours de suppression : rien n'est envoyé", async () => {
    memoryStore({ "subscriptions/gone": trial(), "subscriptions/leaving": trial(), "users/leaving": { pendingDeletion: true } });
    getUser.mockImplementation(async () => { throw Object.assign(new Error("nope"), { code: "auth/user-not-found" }); });
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ due: 2, skipped: 2, emailed: 0, errors: 0 });
    expect(resend.emails.send).not.toHaveBeenCalled();
  });

  it("tâche planifiée : client Resend construit avec RESEND_API_KEY", async () => {
    const saved = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "re_test";
    try {
      memoryStore({});
      await fns.sendTrialEndingReminders();
      expect(Resend).toHaveBeenCalledWith("re_test");
    } finally {
      if (saved === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = saved;
    }
  });
});

describe("revenueCatWebhook — type de période et prix", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.REVENUECAT_WEBHOOK_SECRET = "topsecret";
    admin.auth.mockReturnValue({ getUser: jest.fn(async (uid) => ({ uid })) });
  });
  afterEach(() => delete process.env.REVENUECAT_WEBHOOK_SECRET);

  const send = (event) =>
    fns.revenueCatWebhook(
      { method: "POST", headers: { authorization: "Bearer topsecret" }, body: { event: { app_user_id: "u1", event_timestamp_ms: Date.now(), ...event } } },
      { status: jest.fn().mockReturnThis(), send: jest.fn() },
    );

  it("enregistre periodType ; un essai à 0 n'écrit pas de prix", async () => {
    const docs = memoryStore({});
    await send({ id: "e1", type: "INITIAL_PURCHASE", period_type: "TRIAL", entitlement_ids: ["premium"], product_id: "premium_annual", expiration_at_ms: Date.now() + 14 * DAY, price: 0, price_in_purchased_currency: 0, currency: "EUR" });
    const sub = docs.get("subscriptions/u1");
    expect(sub.periodType).toBe("TRIAL");
    expect(sub).not.toHaveProperty("priceAmount");
  });

  it("renouvellement payant : periodType NORMAL et prix dans la devise d'achat (pas event.price en USD)", async () => {
    const docs = memoryStore({ "subscriptions/u1": trial({ lastEventTimestampMs: 1 }) });
    await send({ id: "e2", type: "RENEWAL", period_type: "NORMAL", entitlement_ids: ["premium"], product_id: "premium_annual", expiration_at_ms: Date.now() + 365 * DAY, price: 32.5, price_in_purchased_currency: 29.99, currency: "EUR" });
    expect(docs.get("subscriptions/u1")).toMatchObject({ periodType: "NORMAL", priceAmount: 29.99, priceCurrency: "EUR", priceProductId: "premium_annual" });
  });

  it("achat en période INTRO ou PROMOTIONAL : aucun rappel", async () => {
    memoryStore({});
    const exp = NOW + 3 * DAY;
    await send({ id: "e4", app_user_id: "intro", type: "INITIAL_PURCHASE", period_type: "INTRO", entitlement_ids: ["premium"], product_id: "premium_annual", expiration_at_ms: exp });
    await send({ id: "e5", app_user_id: "promo", type: "INITIAL_PURCHASE", period_type: "PROMOTIONAL", entitlement_ids: ["premium"], product_id: "premium_annual", expiration_at_ms: exp });
    admin.auth.mockReturnValue({ getUser: jest.fn(async (uid) => ({ uid, email: `${uid}@exemple.fr` })) });
    const resend = { emails: { send: jest.fn(async () => ({ data: { id: "mail" } })) } };
    const stats = await runTrialEndingReminders({ resend, nowMs: NOW });
    expect(stats).toMatchObject({ candidates: 2, due: 0, emailed: 0 });
    expect(resend.emails.send).not.toHaveBeenCalled();
  });

  it("period_type inconnu : ignoré", async () => {
    const docs = memoryStore({});
    await send({ id: "e3", type: "INITIAL_PURCHASE", period_type: "<script>", entitlement_ids: ["premium"], expiration_at_ms: Date.now() + DAY });
    expect(docs.get("subscriptions/u1")).not.toHaveProperty("periodType");
  });
});
