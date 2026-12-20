/* global describe, it, expect, jest, beforeEach, afterEach */
// Parrainage à versement différé : code consommé à la saisie, mois versé
// quand le compte filleul a 24 h, plafond de 30 parrainages récompensés par
// jour UTC, plafond de 10 par parrain, alerte à 80 %.
require("./setup");
const { memoryStore } = require("./memoryFirestore");
const fns = require("../index");
const admin = require("firebase-admin");
const { Resend } = require("resend");
const { DELETED_USER_ID } = require("../lib/userPurge");
const {
  REFERRAL_DAILY_CAP,
  grantReferral,
  nextUtcDayStart,
  runReferralRewards,
  utcDay,
} = require("../src/billing/referralRewards");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);
const iso = (ms) => new Date(ms).toISOString();
const plusOneMonth = (ms) => {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
};
const sentEmails = () => Resend.mock.results.flatMap((r) => r.value.emails.send.mock.calls);

// Comptes Auth : uid → { creationTime, disabled } ; absent = supprimé.
let accounts;
beforeEach(() => {
  jest.clearAllMocks();
  accounts = {};
  admin.auth.mockReturnValue({
    getUser: jest.fn(async (uid) => {
      if (!accounts[uid]) throw Object.assign(new Error("no user"), { code: "auth/user-not-found" });
      return { uid, disabled: !!accounts[uid].disabled, metadata: { creationTime: accounts[uid].creationTime } };
    }),
  });
  process.env.RESEND_API_KEY = "re_test";
});
afterEach(() => {
  delete process.env.RESEND_API_KEY;
});

const account = (uid, ageMs) => {
  accounts[uid] = { creationTime: new Date(Date.now() - ageMs).toUTCString() };
};
const verified = (uid, data = {}) => ({ auth: { uid, token: { email: `${uid}@t.com`, email_verified: true } }, data, app: true });
const redeem = (uid, code) => fns.validateReferralCode(verified(uid, { referralCode: code }));
const CODE = { "referral_codes/SAM-AAAA-BBBB": { uid: "parrain" } };
const pending = (parrainUid, eligibleMs, extra = {}) => ({ parrainUid, filleulUid: "x", referralCode: "SAM-AAAA-BBBB", status: "pending", eligibleAt: ts(eligibleMs), ...extra });

describe("validateReferralCode — saisie", () => {
  it("rejects unauthenticated calls and unverified e-mails (reason for the app)", async () => {
    await expect(fns.validateReferralCode({ auth: null, data: {} })).rejects.toThrow("Authentification");
    memoryStore({});
    await expect(fns.validateReferralCode({ auth: { uid: "u1", token: {} }, data: { referralCode: "SAM-AAAA-BBBB" }, app: true }))
      .rejects.toMatchObject({ code: "failed-precondition", details: { reason: "email-not-verified" } });
  });

  it("rejects malformed, unknown and own codes", async () => {
    memoryStore({ ...CODE });
    account("filleul", 2 * DAY);
    await expect(redeem("filleul", "")).rejects.toThrow("invalide");
    await expect(redeem("filleul", "SAM-ZZZZ-ZZZZ")).rejects.toThrow("introuvable");
    await expect(redeem("parrain", "sam-aaaa-bbbb")).rejects.toMatchObject({ details: { reason: "own-code" } });
  });

  it("consumes the code of a new account at once and plans the month 24 h after its creation", async () => {
    const docs = memoryStore({ ...CODE });
    account("filleul", 2 * HOUR);
    const created = Date.parse(accounts.filleul.creationTime);
    const result = await redeem("filleul", "sam-aaaa-bbbb");

    expect(result).toEqual(expect.objectContaining({ success: true, status: "pending", filleulRewarded: false, expiresAt: null }));
    expect(result.plannedAt).toBe(iso(created + DAY));
    expect(result).not.toHaveProperty("parrainUid");
    const referral = docs.get("referrals/filleul");
    expect(referral).toMatchObject({ parrainUid: "parrain", filleulUid: "filleul", status: "pending" });
    expect(referral.eligibleAt.toMillis()).toBe(created + DAY);
    expect(docs.get("user_promos/filleul").referredBy).toBe("parrain");
    expect(docs.get("user_promos/parrain").referralCount).toBe(1);
    // Rien de versé avant l'échéance.
    expect(docs.has("subscriptions/filleul")).toBe(false);
    expect(docs.has("subscriptions/parrain")).toBe(false);
  });

  it("rewards an account older than 24 h immediately, the month starting now", async () => {
    const docs = memoryStore({ ...CODE });
    account("filleul", 3 * DAY);
    const before = Date.now();
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    const after = Date.now();

    expect(result).toMatchObject({ success: true, status: "rewarded", filleulRewarded: true, message: "1 mois Premium offert !" });
    expect(Date.parse(result.expiresAt)).toBeGreaterThanOrEqual(Date.parse(plusOneMonth(before)));
    expect(Date.parse(result.expiresAt)).toBeLessThanOrEqual(Date.parse(plusOneMonth(after)));
    expect(docs.get("subscriptions/filleul")).toMatchObject({ tier: "premium", status: "active", source: "referral_reward" });
    expect(docs.get("subscriptions/parrain")).toMatchObject({ tier: "premium", source: "referral_reward" });
    expect(docs.get("referrals/filleul")).toMatchObject({ status: "rewarded", filleulRewarded: true, parrainRewarded: true });
    expect(docs.get("referrals/filleul")).not.toHaveProperty("eligibleAt");
    expect(docs.get(`referral_daily/${utcDay(after)}`).granted).toBe(1);
  });

  it("waits 24 h from now when the creation time cannot be read", async () => {
    const docs = memoryStore({ ...CODE });
    const before = Date.now();
    const result = await redeem("ghost", "SAM-AAAA-BBBB");
    expect(result.status).toBe("pending");
    expect(docs.get("referrals/ghost").eligibleAt.toMillis()).toBeGreaterThanOrEqual(before + DAY);
  });

  it("refuses a second code, even after referredBy was removed, and an old random-id referral", async () => {
    const docs = memoryStore({ ...CODE, "referral_codes/SAM-CCCC-DDDD": { uid: "other" } });
    account("filleul", 2 * HOUR);
    await redeem("filleul", "SAM-AAAA-BBBB");
    docs.set("user_promos/filleul", {});
    await expect(redeem("filleul", "SAM-CCCC-DDDD")).rejects.toThrow("deja utilise");

    memoryStore({ ...CODE, "referrals/old-random-id": { parrainUid: "x", filleulUid: "f2" } });
    account("f2", 2 * HOUR);
    await expect(redeem("f2", "SAM-AAAA-BBBB")).rejects.toThrow("deja utilise");
  });

  it("refuses an old code shared by two accounts, accepts one held by a single account", async () => {
    memoryStore({ "user_promos/parrain": { referralCode: "SAM-PARR-X1Y2" }, "user_promos/copycat": { referralCode: "SAM-PARR-X1Y2" } });
    account("filleul", 2 * HOUR);
    await expect(redeem("filleul", "SAM-PARR-X1Y2")).rejects.toThrow("introuvable");

    const docs = memoryStore({ "user_promos/parrain": { referralCode: "SAM-PARR-X1Y2" } });
    await expect(redeem("filleul", "SAM-PARR-X1Y2")).resolves.toMatchObject({ success: true, status: "pending" });
    expect(docs.get("referrals/filleul")).toMatchObject({ parrainUid: "parrain" });
  });
});

describe("grantReferral — versement", () => {
  const T = Date.UTC(2027, 0, 10, 12, 0, 0);

  it("computes the month from the payout, not from the code entry", async () => {
    const docs = memoryStore({ "referrals/f": pending("p", T) });
    const paidAt = T + 5 * HOUR;
    const result = await grantReferral(admin.firestore(), "f", paidAt);
    expect(result).toMatchObject({ status: "rewarded", filleulRewarded: true, parrainRewarded: true, expiresAt: plusOneMonth(paidAt) });
    expect(docs.get("subscriptions/f")).toMatchObject({ startDate: iso(paidAt), expiresAt: plusOneMonth(paidAt) });
    expect(docs.get("user_promos/p").referralRewardsGranted).toBe(1);
  });

  it("does nothing before the due date", async () => {
    const docs = memoryStore({ "referrals/f": pending("p", T + HOUR) });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ status: "pending", reason: "waiting", plannedAtMs: T + HOUR });
    expect(docs.get("referrals/f").status).toBe("pending");
    expect(docs.has("subscriptions/f")).toBe(false);
  });

  it("is a no-op on an already rewarded or missing referral", async () => {
    memoryStore({ "referrals/f": { parrainUid: "p", status: "rewarded" }, "referrals/old": { parrainUid: "p", filleulUid: "old" } });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toEqual({ status: "rewarded" });
    await expect(grantReferral(admin.firestore(), "old", T)).resolves.toEqual({ status: "rewarded" });
    await expect(grantReferral(admin.firestore(), "none", T)).resolves.toEqual({ status: "missing" });
  });

  it("still rewards the referred user when the referrer has had 10 months", async () => {
    const docs = memoryStore({ "referrals/f": pending("p", T), "user_promos/p": { referralRewardsGranted: 10 } });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ filleulRewarded: true, parrainRewarded: false });
    expect(docs.get("subscriptions/f")).toMatchObject({ source: "referral_reward" });
    expect(docs.has("subscriptions/p")).toBe(false);
    expect(docs.get("user_promos/p").referralRewardsGranted).toBe(10);
  });

  it("rewards the 10th month of a referrer at 9", async () => {
    const docs = memoryStore({ "referrals/f": pending("p", T), "user_promos/p": { referralRewardsGranted: 9 } });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ parrainRewarded: true });
    expect(docs.get("user_promos/p").referralRewardsGranted).toBe(10);
  });

  it("never overwrites a paid subscription that appeared during the 24 h", async () => {
    const paid = { tier: "premium", status: "active", billingPeriod: "monthly", expiresAt: iso(T + 20 * DAY) };
    const family = { tier: "family", status: "active" };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/f": paid, "subscriptions/p": family });
    const result = await grantReferral(admin.firestore(), "f", T);
    expect(result).toMatchObject({ status: "rewarded", filleulRewarded: false, parrainRewarded: false, expiresAt: null });
    expect(docs.get("subscriptions/f")).toEqual(paid);
    expect(docs.get("subscriptions/p")).toEqual(family);
    // Rien de versé : le plafond du jour n'est pas entamé.
    expect(docs.has(`referral_daily/${utcDay(T)}`)).toBe(false);
  });

  it("extends a referral month still running instead of cutting it", async () => {
    const running = { tier: "premium", status: "active", source: "referral_reward", expiresAt: iso(T + 10 * DAY) };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/p": running });
    await grantReferral(admin.firestore(), "f", T);
    expect(docs.get("subscriptions/p").expiresAt).toBe(plusOneMonth(T + 10 * DAY));
  });

  it("pays only the referred user when the referrer's account was deleted", async () => {
    const docs = memoryStore({ "referrals/f": pending(DELETED_USER_ID, T) });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ filleulRewarded: true, parrainRewarded: false });
    expect(docs.has(`subscriptions/${DELETED_USER_ID}`)).toBe(false);
    expect(docs.has(`user_promos/${DELETED_USER_ID}`)).toBe(false);
  });

  it("does not pay twice when another run rewarded it between two attempts", async () => {
    const day = utcDay(T);
    const docs = memoryStore({ "referrals/f": pending("p", T) }, {
      txRetries: 1,
      // L'autre exécution a versé entre les deux tentatives.
      beforeRetry: (d) => {
        d.set("referrals/f", { parrainUid: "p", status: "rewarded" });
        d.set(`referral_daily/${day}`, { granted: 1 });
        d.set("subscriptions/f", { tier: "premium", status: "active", source: "referral_reward", expiresAt: "other-run" });
      },
    });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toEqual({ status: "rewarded" });
    expect(docs.get(`referral_daily/${day}`).granted).toBe(1);
    expect(docs.get("subscriptions/f").expiresAt).toBe("other-run");
    expect(docs.has("user_promos/p")).toBe(false);
  });

  it("rechecks the daily cap on a retry when another run filled it", async () => {
    const day = utcDay(T);
    const docs = memoryStore({ "referrals/f": pending("p", T), [`referral_daily/${day}`]: { granted: 29 } }, {
      txRetries: 1,
      beforeRetry: (d) => d.set(`referral_daily/${day}`, { granted: 30 }),
    });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ status: "pending", reason: "daily-cap" });
    expect(docs.get("referrals/f").status).toBe("pending");
    expect(docs.get(`referral_daily/${day}`).granted).toBe(30);
    expect(docs.has("subscriptions/f")).toBe(false);
  });
});

describe("processReferralRewards — tâche horaire et plafond du jour", () => {
  const T = Date.UTC(2027, 0, 10, 12, 0, 0);
  const day = utcDay(T);
  const seedDue = (n, extra = {}) => {
    const data = { ...extra };
    for (let i = 0; i < n; i += 1) {
      data[`referrals/f${i}`] = pending(`p${i}`, T - (n - i) * HOUR);
      accounts[`f${i}`] = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    }
    return data;
  };

  it("rewards the 29th and 30th of the day, then holds the 31st until the next UTC day", async () => {
    const docs = memoryStore(seedDue(3, { [`referral_daily/${day}`]: { granted: 28 } }));
    const stats = await runReferralRewards(admin.firestore(), T);

    expect(stats).toMatchObject({ due: 3, rewarded: 2, deferred: 1 });
    expect(docs.get(`referral_daily/${day}`).granted).toBe(REFERRAL_DAILY_CAP);
    expect(docs.get("referrals/f0").status).toBe("rewarded");
    expect(docs.get("referrals/f1").status).toBe("rewarded");
    expect(docs.get("referrals/f2").status).toBe("pending");
    expect(docs.get("referrals/f2").eligibleAt).toBeDefined();
    expect(docs.has("subscriptions/f2")).toBe(false);

    // Même jour, heure suivante : toujours en attente.
    await runReferralRewards(admin.firestore(), T + HOUR);
    expect(docs.get("referrals/f2").status).toBe("pending");

    // Jour UTC suivant : versé, compteur du nouveau jour à 1, mois à partir du versement.
    const nextDay = nextUtcDayStart(T) + 30 * 60 * 1000;
    await runReferralRewards(admin.firestore(), nextDay);
    expect(docs.get("referrals/f2").status).toBe("rewarded");
    expect(docs.get(`referral_daily/${utcDay(nextDay)}`).granted).toBe(1);
    expect(docs.get("subscriptions/f2").expiresAt).toBe(plusOneMonth(nextDay));
  });

  it("answers the user with the next UTC day when the cap is reached at entry", async () => {
    const now = Date.now();
    const docs = memoryStore({ ...CODE, [`referral_daily/${utcDay(now)}`]: { granted: REFERRAL_DAILY_CAP } });
    account("filleul", 3 * DAY);
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    expect(result).toMatchObject({ status: "pending", filleulRewarded: false });
    expect(Date.parse(result.plannedAt)).toBe(nextUtcDayStart(Date.now()));
    expect(docs.get("referrals/filleul").status).toBe("pending");
  });

  it("leaves future referrals alone and is idempotent", async () => {
    const docs = memoryStore({ "referrals/f0": pending("p0", T - HOUR), "referrals/later": pending("p1", T + HOUR) });
    accounts.f0 = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ due: 1, rewarded: 1 });
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ due: 0, rewarded: 0 });
    expect(docs.get(`referral_daily/${day}`).granted).toBe(1);
    expect(docs.get("referrals/later").status).toBe("pending");
  });

  it("cancels the referral of a deleted account and skips one being deleted", async () => {
    const docs = memoryStore({ "referrals/gone": pending("p0", T - HOUR), "referrals/locked": pending("p1", T - HOUR) });
    accounts.locked = { creationTime: new Date(T - 2 * DAY).toUTCString(), disabled: true };
    const stats = await runReferralRewards(admin.firestore(), T);
    expect(stats).toMatchObject({ cancelled: 1, skipped: 1, rewarded: 0 });
    expect(docs.has("referrals/gone")).toBe(false);
    expect(docs.get("referrals/locked").status).toBe("pending");
    expect(docs.has("subscriptions/p0")).toBe(false);
  });

  it("sends one alert a day at 80 % of the cap", async () => {
    memoryStore(seedDue(2, { [`referral_daily/${day}`]: { granted: 22 } }));
    await runReferralRewards(admin.firestore(), T);
    expect(sentEmails()).toHaveLength(1);
    expect(sentEmails()[0][0].subject).toContain(`24/${REFERRAL_DAILY_CAP}`);

    // Exécution suivante, même jour : pas de second e-mail.
    await runReferralRewards(admin.firestore(), T + HOUR);
    expect(sentEmails()).toHaveLength(1);
  });

  it("sends no alert below 80 %", async () => {
    memoryStore(seedDue(1, { [`referral_daily/${day}`]: { granted: 22 } }));
    await runReferralRewards(admin.firestore(), T);
    expect(sentEmails()).toHaveLength(0);
  });
});
