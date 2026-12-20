/* global describe, it, expect, jest, beforeEach, afterEach */
// Parrainage à versement différé : code consommé à la saisie, mois versé
// quand le compte filleul a 24 h, plafond de 30 parrainages récompensés par
// jour UTC, plafond de 10 par parrain, alerte à 80 %.
require("./setup");
const { memoryStore: baseStore } = require("./memoryFirestore");
// Parrainage ouvert dans ces tests (le serveur est fermé sans ce document).
const OPEN = { "app_config/referral": { acceptCodes: true, payouts: true } };
const memoryStore = (seed = {}, ...rest) => baseStore({ ...OPEN, ...seed }, ...rest);
const fns = require("../index");
const admin = require("firebase-admin");
const { Resend } = require("resend");
const { DELETED_USER_ID } = require("../lib/userPurge");
const {
  REFERRAL_DAILY_CAP,
  alertIfNearDailyCap,
  grantReferral,
  nextUtcDayStart,
  refuseReferral,
  runReferralRewards,
  utcDay,
} = require("../src/billing/referralRewards");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);
const iso = (ms) => new Date(ms).toISOString();
// Même jour du mois suivant, ramené au dernier jour du mois (voir oneMonthAfter).
const plusOneMonth = (ms) => {
  const d = new Date(ms);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(d.getUTCDate(), last),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds())).toISOString();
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
// Accès au suivi d'un enfant (exigé avant le versement), rôle owner par défaut.
const kid = (uid, childId = `c_${uid}`, role = "owner") => ({
  [`user_child_access/${uid}_${childId}`]: { userId: uid, childId },
  [`children/${childId}`]: { name: "Bébé", ownerId: uid },
  [`children/${childId}/access/${uid}`]: { userId: uid, role },
});
const kids = (...uids) => Object.assign({}, ...uids.map((uid) => kid(uid)));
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
    // La saisie ne compte plus pour le parrain : seuls les mois versés comptent.
    expect(docs.has("user_promos/parrain")).toBe(false);
    // Pas encore d'enfant : l'app le rappelle dès la saisie.
    expect(result).toMatchObject({ reason: "no-child" });
    // Rien de versé avant l'échéance.
    expect(docs.has("subscriptions/filleul")).toBe(false);
    expect(docs.has("subscriptions/parrain")).toBe(false);
  });

  it("rewards an account older than 24 h immediately, the month starting now", async () => {
    const docs = memoryStore({ ...CODE, ...kid("filleul") });
    account("filleul", 3 * DAY);
    account("parrain", 30 * DAY);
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
    // Compteur de la carte = mois versés au parrain.
    expect(docs.get("user_promos/parrain")).toMatchObject({ referralCount: 1, referralRewardsGranted: 1 });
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

describe("oneMonthAfter — calendrier", () => {
  const { oneMonthAfter } = require("../src/billing/referralRewards");
  const at = (y, m, d, h = 9, mi = 30) => Date.UTC(y, m - 1, d, h, mi);
  it.each([
    ["31 janvier → 28 février", at(2027, 1, 31), at(2027, 2, 28)],
    ["31 janvier bissextile → 29 février", at(2028, 1, 31), at(2028, 2, 29)],
    ["30 janvier → 28 février", at(2027, 1, 30), at(2027, 2, 28)],
    ["31 mars → 30 avril", at(2027, 3, 31), at(2027, 4, 30)],
    ["15 décembre → 15 janvier suivant", at(2026, 12, 15), at(2027, 1, 15)],
    ["31 décembre → 31 janvier suivant", at(2026, 12, 31), at(2027, 1, 31)],
    ["28 février → 28 mars", at(2027, 2, 28), at(2027, 3, 28)],
  ])("%s, même heure", (_label, from, to) => {
    expect(oneMonthAfter(from)).toBe(to);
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
    const running = { tier: "premium", status: "active", source: "referral_reward", expiresAt: iso(T + 10 * DAY), referralRewardEnd: iso(T + 10 * DAY) };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/p": running });
    await grantReferral(admin.firestore(), "f", T);
    expect(docs.get("subscriptions/p").expiresAt).toBe(plusOneMonth(T + 10 * DAY));
  });

  it("never touches a paid plan bought after a referral month (source left by the webhook merge)", async () => {
    // Mois offert, puis achat : RevenueCat change tier / expiresAt, pas source.
    const premium = { tier: "premium", status: "active", source: "referral_reward", billingPeriod: "yearly", expiresAt: iso(T + 300 * DAY), referralRewardEnd: iso(T + 5 * DAY) };
    const family = { tier: "family", status: "active", source: "referral_reward", billingPeriod: "yearly", expiresAt: iso(T + 300 * DAY), referralRewardEnd: iso(T + 5 * DAY) };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/p": premium, "subscriptions/f": family });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ filleulRewarded: false, parrainRewarded: false });
    expect(docs.get("subscriptions/p")).toEqual(premium);
    expect(docs.get("subscriptions/f")).toEqual(family);
  });

  it("restarts from now a referral month that already ended, and from now for a grandfathered one never", async () => {
    const ended = { tier: "premium", status: "active", source: "referral_reward", expiresAt: iso(T - DAY), referralRewardEnd: iso(T - DAY) };
    // Ancien abonné (grandfathered: true) dont le document porte encore un mois offert.
    const grandfathered = { tier: "premium", status: "active", grandfathered: true, source: "referral_reward", expiresAt: iso(T + DAY), referralRewardEnd: iso(T + DAY) };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/f": ended, "subscriptions/p": grandfathered });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ filleulRewarded: true, parrainRewarded: false });
    expect(docs.get("subscriptions/f").expiresAt).toBe(plusOneMonth(T));
    expect(docs.get("subscriptions/p")).toEqual(grandfathered);
  });

  it("counts a referral where only one side was paid", async () => {
    const paid = { tier: "premium", status: "active", billingPeriod: "monthly", expiresAt: iso(T + 20 * DAY) };
    const docs = memoryStore({ "referrals/f": pending("p", T), "subscriptions/f": paid });
    await expect(grantReferral(admin.firestore(), "f", T)).resolves.toMatchObject({ filleulRewarded: false, parrainRewarded: true });
    expect(docs.get(`referral_daily/${utcDay(T)}`).granted).toBe(1);
    expect(docs.get("subscriptions/f")).toEqual(paid);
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
      Object.assign(data, kid(`f${i}`));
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

  it("reports every referral held back by the cap", async () => {
    const docs = memoryStore(seedDue(4, { [`referral_daily/${day}`]: { granted: 28 } }));
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ rewarded: 2, deferred: 2, backlog: 2 });
    expect(docs.get("referrals/f3").status).toBe("pending");
  });

  it("answers the user with the next UTC day when the cap is reached at entry", async () => {
    const now = Date.now();
    const docs = memoryStore({ ...CODE, ...kid("filleul"), [`referral_daily/${utcDay(now)}`]: { granted: REFERRAL_DAILY_CAP } });
    account("filleul", 3 * DAY);
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    expect(result).toMatchObject({ status: "pending", filleulRewarded: false });
    expect(Date.parse(result.plannedAt)).toBe(nextUtcDayStart(Date.now()));
    expect(docs.get("referrals/filleul").status).toBe("pending");
  });

  it("leaves future referrals alone and is idempotent", async () => {
    const docs = memoryStore({ ...kid("f0"), "referrals/f0": pending("p0", T - HOUR), "referrals/later": pending("p1", T + HOUR) });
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

  it("pays only the referred user when the referrer's account is gone or locked", async () => {
    const docs = memoryStore({ ...kids("f0", "f1"), "referrals/f0": pending("gone", T - HOUR), "referrals/f1": pending("locked", T - HOUR) });
    accounts.f0 = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    accounts.f1 = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    accounts.locked = { creationTime: new Date(T - 90 * DAY).toUTCString(), disabled: true };
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ rewarded: 2 });
    expect(docs.get("subscriptions/f0")).toMatchObject({ source: "referral_reward" });
    expect(docs.get("subscriptions/f1")).toMatchObject({ source: "referral_reward" });
    expect(docs.has("subscriptions/gone")).toBe(false);
    expect(docs.has("subscriptions/locked")).toBe(false);
  });

  it("moves a locked or failing referral back in the queue so it never blocks the others", async () => {
    const docs = memoryStore({
      "referrals/locked": pending("p0", T - 3 * HOUR),
      "referrals/broken": pending("p1", T - 2 * HOUR),
      "referrals/ok": pending("p2", T - HOUR),
      ...kid("ok"),
    });
    accounts.locked = { creationTime: new Date(T - 2 * DAY).toUTCString(), disabled: true };
    accounts.ok = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    const auth = admin.auth();
    const real = auth.getUser;
    auth.getUser = jest.fn(async (uid) => {
      if (uid === "broken") throw Object.assign(new Error("Auth unavailable"), { code: "auth/internal-error" });
      return real(uid);
    });
    admin.auth.mockReturnValue(auth);
    const stats = await runReferralRewards(admin.firestore(), T);

    expect(stats).toMatchObject({ due: 3, rewarded: 1, skipped: 1, failed: 1 });
    expect(docs.get("referrals/ok").status).toBe("rewarded");
    for (const uid of ["locked", "broken"]) {
      expect(docs.get(`referrals/${uid}`)).toMatchObject({ status: "pending", attempts: 1 });
      expect(docs.get(`referrals/${uid}`).eligibleAt.toMillis()).toBe(T + 6 * HOUR);
    }
    // Plus rien d'échu avant 6 h.
    await expect(runReferralRewards(admin.firestore(), T + HOUR)).resolves.toMatchObject({ due: 0 });
  });

  it("fails the run when every due referral failed (visible in Cloud Scheduler)", async () => {
    memoryStore({ "referrals/a": pending("p", T - HOUR) });
    admin.auth.mockReturnValue({ getUser: jest.fn().mockRejectedValue(Object.assign(new Error("down"), { code: "auth/internal-error" })) });
    await expect(runReferralRewards(admin.firestore(), T)).rejects.toThrow("all 1 due referrals failed");
  });

  it("holds the month of a referred user who asked for deletion (Auth still active), pays after a cancelled deletion", async () => {
    const future = new Date(T + 25 * DAY).toISOString();
    const docs = memoryStore({
      "referrals/f": pending("p", T - HOUR),
      ...kid("f"),
      "users/f": { pendingDeletion: { scheduledAt: iso(T - DAY), deletionDate: future } },
    });
    accounts.f = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    accounts.p = { creationTime: new Date(T - 90 * DAY).toUTCString() };
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ rewarded: 0, skipped: 1 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "pending", attempts: 1, lastSkipReason: "filleul-deleting" });
    expect(docs.has("subscriptions/f")).toBe(false);
    expect(docs.has("subscriptions/p")).toBe(false);

    // Suppression annulée : versé au passage suivant l'échéance repoussée.
    docs.set("users/f", {});
    await runReferralRewards(admin.firestore(), T + 6 * HOUR);
    expect(docs.get("referrals/f").status).toBe("rewarded");
    expect(docs.get("subscriptions/f")).toMatchObject({ source: "referral_reward" });
  });

  it("pays only the referred user when the referrer asked for deletion (Auth still active)", async () => {
    const docs = memoryStore({
      "referrals/f": pending("p", T - HOUR),
      ...kid("f"),
      "users/p": { pendingDeletion: { scheduledAt: iso(T - DAY), deletionDate: new Date(T + 25 * DAY).toISOString() } },
    });
    accounts.f = { creationTime: new Date(T - 2 * DAY).toUTCString() };
    accounts.p = { creationTime: new Date(T - 90 * DAY).toUTCString() };
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ rewarded: 1 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "rewarded", filleulRewarded: true, parrainRewarded: false });
    expect(docs.has("subscriptions/p")).toBe(false);
    expect(docs.has("user_promos/p")).toBe(false);
  });

  it("does not cancel a referral already rewarded when the account disappears", async () => {
    const docs = memoryStore({ "referrals/f": { parrainUid: "p", status: "rewarded" } });
    const { grantDueReferral } = require("../src/billing/referralRewards");
    await expect(grantDueReferral(admin.firestore(), "f", T)).resolves.toEqual({ status: "missing" });
    expect(docs.get("referrals/f")).toEqual({ parrainUid: "p", status: "rewarded" });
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

  it("alerts again when the cap is reached, with the backlog", async () => {
    memoryStore(seedDue(3, { [`referral_daily/${day}`]: { granted: 28, alert80SentAt: ts(T - HOUR) } }));
    await runReferralRewards(admin.firestore(), T);
    expect(sentEmails()).toHaveLength(1);
    expect(sentEmails()[0][0].subject).toContain("Plafond atteint");
    expect(sentEmails()[0][0].html).toContain("<strong>1</strong>");
  });

  it("retries an alert Resend refused, without sending twice once delivered", async () => {
    const docs = memoryStore({ [`referral_daily/${day}`]: { granted: 24 } });
    Resend.mockImplementationOnce(() => ({ emails: { send: jest.fn(async () => ({ error: { name: "validation_error", message: "domain" } })) } }));
    await expect(alertIfNearDailyCap(admin.firestore(), day, T)).resolves.toEqual([]);
    expect(docs.get(`referral_daily/${day}`).alert80SentAt).toBeUndefined();
    expect(docs.get(`referral_daily/${day}`).alert80ClaimedAt).toBeUndefined();

    await expect(alertIfNearDailyCap(admin.firestore(), day, T + HOUR)).resolves.toEqual(["alert80"]);
    await expect(alertIfNearDailyCap(admin.firestore(), day, T + 2 * HOUR)).resolves.toEqual([]);
  });

  it("does not send while another run holds a recent claim", async () => {
    memoryStore({ [`referral_daily/${day}`]: { granted: 25, alert80ClaimedAt: ts(T - 60 * 1000) } });
    await expect(alertIfNearDailyCap(admin.firestore(), day, T)).resolves.toEqual([]);
    expect(sentEmails()).toHaveLength(0);
  });

  it("catches up yesterday's alert just after midnight UTC", async () => {
    const justAfterMidnight = nextUtcDayStart(T) + 10 * 60 * 1000;
    memoryStore({ [`referral_daily/${day}`]: { granted: 26 } });
    await runReferralRewards(admin.firestore(), justAfterMidnight);
    expect(sentEmails()).toHaveLength(1);
    expect(sentEmails()[0][0].subject).toContain(day);
  });

  it("sends no alert below 80 %", async () => {
    memoryStore(seedDue(1, { [`referral_daily/${day}`]: { granted: 22 } }));
    await runReferralRewards(admin.firestore(), T);
    expect(sentEmails()).toHaveLength(0);
  });
});

describe("règles du board du 20/12 — foyer, enfant, limite par parrain, interrupteur", () => {
  const T = Date.UTC(2027, 1, 10, 12, 0, 0);
  const day = utcDay(T);
  const old = (uid) => { accounts[uid] = { creationTime: new Date(T - 30 * DAY).toUTCString() }; };
  // Les deux comptes ont accès à l'enfant `childId` (rôle du second au choix).
  const shared = (owner, other, childId = "shared", role = "contributor") => ({
    ...kid(owner, childId),
    [`user_child_access/${other}_${childId}`]: { userId: other, childId },
    [`children/${childId}/access/${other}`]: { userId: other, role },
  });

  it("refuses at entry a code from an account following the same child, without consuming it", async () => {
    const docs = memoryStore({ ...CODE, ...shared("parrain", "filleul", "shared", "contributor") });
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ code: "failed-precondition", details: { reason: "same-household" } });
    expect(docs.has("referrals/filleul")).toBe(false);
    expect(docs.has("user_promos/filleul")).toBe(false);
  });

  it("ignores a stale index entry whose access was revoked", async () => {
    const docs = memoryStore({ ...CODE, ...shared("parrain", "filleul"), ...kid("filleul", "own") });
    docs.delete("children/shared/access/filleul");
    account("filleul", 3 * DAY);
    account("parrain", 30 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).resolves.toMatchObject({ status: "rewarded", filleulRewarded: true });
  });

  it("refuses at payout when the two accounts started following the same child after the entry", async () => {
    const docs = memoryStore({ ...shared("p", "f", "later", "admin"), "referrals/f": pending("p", T - HOUR) });
    old("f"); old("p");
    const stats = await runReferralRewards(admin.firestore(), T);
    expect(stats).toMatchObject({ refused: 1, rewarded: 0 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "refused_retryable", refusedReason: "same-household" });
    expect(docs.get("referrals/f")).not.toHaveProperty("eligibleAt");
    expect(docs.has("subscriptions/f")).toBe(false);
    expect(docs.has("subscriptions/p")).toBe(false);
    expect(docs.has(`referral_daily/${day}`)).toBe(false);
  });

  it("frees the code after a same-household refusal: another family's code can be entered, the old record is archived", async () => {
    const docs = memoryStore({
      ...CODE,
      "referral_codes/SAM-CCCC-DDDD": { uid: "other" },
      ...shared("parrain", "filleul", "later", "contributor"),
      ...kid("filleul", "own"),
      "referrals/filleul": pending("parrain", Date.now() - HOUR, { filleulUid: "filleul" }),
      "user_promos/filleul": { referredBy: "parrain", referredAt: ts(Date.now() - DAY) },
    });
    account("filleul", 3 * DAY);
    account("parrain", 30 * DAY);
    account("other", 30 * DAY);
    await runReferralRewards(admin.firestore(), Date.now());
    expect(docs.get("referrals/filleul").status).toBe("refused_retryable");
    expect(docs.get("user_promos/filleul")).not.toHaveProperty("referredBy");
    expect(docs.get("user_promos/filleul").referralRefusal).toMatchObject({ reason: "same-household", canRetry: true, remainingCodes: 2 });

    // Same code again: still the same household, refused at entry.
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ details: { reason: "same-household" } });
    // Another family's code: accepted and paid; the refused record is kept in referral_history.
    await expect(redeem("filleul", "SAM-CCCC-DDDD")).resolves.toMatchObject({ status: "rewarded", filleulRewarded: true });
    expect(docs.get("referrals/filleul")).toMatchObject({ parrainUid: "other", status: "rewarded", retryableRefusals: 1 });
    expect(docs.get("user_promos/filleul")).not.toHaveProperty("referralRefusal");
    const history = [...docs.entries()].filter(([path]) => path.startsWith("referral_history/"));
    expect(history).toHaveLength(1);
    expect(history[0][1]).toMatchObject({ parrainUid: "parrain", filleulUid: "filleul", status: "refused_retryable" });
    expect(history[0][1].archivedAt).toBeDefined();
  });

  it("keeps the code consumed after the third same-household refusal, and for expiry, fraud review or payout", async () => {
    const docs = memoryStore({ ...shared("p", "f", "later", "admin"), "referrals/f": pending("p", T - HOUR, { retryableRefusals: 2 }), "user_promos/f": { referredBy: "p" } });
    old("f"); old("p");
    await runReferralRewards(admin.firestore(), T);
    expect(docs.get("referrals/f").status).toBe("refused");
    expect(docs.get("user_promos/f").referredBy).toBe("p");
    expect(docs.get("user_promos/f").referralRefusal).toMatchObject({ reason: "same-household", canRetry: false, remainingCodes: 0 });

    for (const status of ["expired", "rewarded", "refused"]) {
      memoryStore({ ...CODE, ...kid("filleul"), "referrals/filleul": { status, parrainUid: "x", filleulUid: "filleul" } });
      account("filleul", 3 * DAY);
      await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toThrow("deja utilise");
    }
    memoryStore({ ...CODE, ...kid("filleul"), "referrals/filleul": pending("x", Date.now() + DAY, { hold: "fraud-review", filleulUid: "filleul" }) });
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toThrow("deja utilise");
  });

  it("neither pays nor refuses a record replaced since the household check (other referrer)", async () => {
    const docs = memoryStore({ "referrals/f": pending("other", T - HOUR) });
    await expect(grantReferral(admin.firestore(), "f", T, { expectedParrainUid: "p" }))
      .resolves.toMatchObject({ status: "pending", reason: "replaced" });
    await expect(refuseReferral(admin.firestore(), "f", T, "same-household", { expectedParrainUid: "p" }))
      .resolves.toMatchObject({ status: "pending", reason: "replaced" });
    expect(docs.get("referrals/f")).toMatchObject({ status: "pending", parrainUid: "other" });
    expect(docs.has("subscriptions/f")).toBe(false);
    // Même parrain : contrôle passé, versement normal.
    await expect(grantReferral(admin.firestore(), "f", T, { expectedParrainUid: "other" }))
      .resolves.toMatchObject({ status: "rewarded", filleulRewarded: true });
  });

  it("pays nothing when a fraud review is set between the checks and the payout transaction", async () => {
    const docs = memoryStore({ ...kid("f"), "referrals/f": pending("p", T - HOUR) });
    old("f"); old("p");
    const auth = admin.auth();
    const real = auth.getUser;
    auth.getUser = jest.fn(async (uid) => {
      // Lecture de l'état du parrain : dernière étape avant la transaction.
      if (uid === "p") docs.set("referrals/f", { ...docs.get("referrals/f"), hold: "fraud-review" });
      return real(uid);
    });
    admin.auth.mockReturnValue(auth);
    await runReferralRewards(admin.firestore(), T);
    expect(docs.get("referrals/f")).toMatchObject({ status: "pending", hold: "fraud-review" });
    expect(docs.has("subscriptions/f")).toBe(false);
    expect(docs.has("subscriptions/p")).toBe(false);
    // Le refus « même foyer » ne passe pas non plus sous vérification.
    await expect(refuseReferral(admin.firestore(), "f", T, "same-household", { expectedParrainUid: "p" }))
      .resolves.toMatchObject({ status: "pending", reason: "fraud-review" });
  });

  it("keeps the code consumed when a retryable refusal is under fraud review", async () => {
    memoryStore({
      ...CODE,
      ...kid("filleul"),
      "referrals/filleul": { status: "refused_retryable", parrainUid: "x", filleulUid: "filleul", hold: "fraud-review" },
    });
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toThrow("deja utilise");
  });

  it("holds the month until the referred account follows a child, then pays it", async () => {
    const docs = memoryStore({ "referrals/f": pending("p", T - HOUR) });
    old("f"); old("p");
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ waitingChild: 1, rewarded: 0 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "pending", lastSkipReason: "no-child" });
    expect(docs.get("referrals/f").eligibleAt.toMillis()).toBe(T + DAY);
    expect(docs.get("referrals/f").waitingChildSince.toMillis()).toBe(T);

    // Un enfant supprimé ne compte pas.
    for (const [path, data] of Object.entries(kid("f", "gone"))) docs.set(path, data);
    docs.set("children/gone", { name: "Bébé", ownerId: "f", deletedAt: ts(T) });
    await expect(runReferralRewards(admin.firestore(), T + DAY)).resolves.toMatchObject({ waitingChild: 1 });
    expect(docs.get("referrals/f").waitingChildSince.toMillis()).toBe(T);

    // Suivi partagé par un autre foyer : compte comme un enfant.
    for (const [path, data] of Object.entries(shared("other", "f", "c2", "admin"))) docs.set(path, data);
    await expect(runReferralRewards(admin.firestore(), T + 2 * DAY)).resolves.toMatchObject({ rewarded: 1 });
    expect(docs.get("subscriptions/f")).toMatchObject({ source: "referral_reward" });
    expect(docs.get("subscriptions/p")).toMatchObject({ source: "referral_reward" });
  });

  it("counts the 90 days from the code entry (createdAt), as in the terms", async () => {
    const { REFERRAL_CHILD_MAX_WAIT_MS } = require("../src/billing/referralRewards");
    const docs = memoryStore({ "referrals/f": pending("p", T - HOUR, { createdAt: ts(T - REFERRAL_CHILD_MAX_WAIT_MS) }) });
    old("f"); old("p");
    // Première absence d'enfant constatée aujourd'hui, mais code saisi il y a 90 jours.
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ expired: 1 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "expired", expiredReason: "no-child" });
    memoryStore({ "referrals/f": pending("p", T - HOUR, { createdAt: ts(T - REFERRAL_CHILD_MAX_WAIT_MS + DAY) }) });
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ waitingChild: 1 });
  });

  it("expires a referral still without a child after 90 days of waiting", async () => {
    const { REFERRAL_CHILD_MAX_WAIT_MS } = require("../src/billing/referralRewards");
    const docs = memoryStore({ "referrals/f": pending("p", T - HOUR, { waitingChildSince: ts(T - REFERRAL_CHILD_MAX_WAIT_MS) }) });
    old("f"); old("p");
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ expired: 1 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "expired", expiredReason: "no-child" });
    expect(docs.get("referrals/f")).not.toHaveProperty("eligibleAt");
    expect(docs.has("subscriptions/f")).toBe(false);
  });

  it("pays at most 3 referrals of the same referrer a UTC day, without blocking the others", async () => {
    const { REFERRAL_PARRAIN_DAILY_CAP } = require("../src/billing/referralRewards");
    expect(REFERRAL_PARRAIN_DAILY_CAP).toBe(3);
    const seed = { ...kids("a", "b", "c", "d", "e") };
    ["a", "b", "c", "d"].forEach((uid, i) => { seed[`referrals/${uid}`] = pending("p", T - (10 - i) * HOUR); old(uid); });
    seed["referrals/e"] = pending("q", T - HOUR);
    old("e"); old("p"); old("q");
    const docs = memoryStore(seed);

    const stats = await runReferralRewards(admin.firestore(), T);
    expect(stats).toMatchObject({ rewarded: 4, parrainCapped: 1, skipped: 0, deferred: 0 });
    expect(docs.get("referrals/d")).toMatchObject({ status: "pending", lastSkipReason: "parrain-daily-cap" });
    expect(docs.get("referrals/d").eligibleAt.toMillis()).toBe(nextUtcDayStart(T));
    expect(docs.get("referrals/e").status).toBe("rewarded");
    expect(docs.get(`referral_daily/${day}/parrains/p`).granted).toBe(3);
    expect(docs.get(`referral_daily/${day}`).granted).toBe(4);
    expect(docs.get("user_promos/p")).toMatchObject({ referralCount: 3, referralRewardsGranted: 3 });

    // Jour suivant : le quatrième passe.
    await runReferralRewards(admin.firestore(), nextUtcDayStart(T) + HOUR);
    expect(docs.get("referrals/d").status).toBe("rewarded");
    expect(docs.get("user_promos/p").referralCount).toBe(4);
  });

  it("finds the shared child from the access documents even when the user deleted the index", async () => {
    const docs = memoryStore({ ...CODE, ...shared("parrain", "filleul", "shared", "admin") });
    docs.delete("user_child_access/filleul_shared");
    docs.delete("user_child_access/parrain_shared");
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ details: { reason: "same-household" } });
  });

  it("asks for a child where the referred account is a parent: a contributor access is not enough", async () => {
    const docs = memoryStore({ ...shared("other", "f", "nanny", "contributor"), "referrals/f": pending("p", T - HOUR) });
    old("f"); old("p");
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ waitingChild: 1, rewarded: 0 });
    expect(docs.get("referrals/f").lastSkipReason).toBe("no-child");
  });

  it("tells at entry that a child is needed, for an account already 24 h old", async () => {
    const docs = memoryStore({ ...CODE });
    account("filleul", 3 * DAY);
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    expect(result).toMatchObject({ status: "pending", reason: "no-child", plannedAt: null });
    expect(result.message).toContain("90 jours");
    expect(docs.get("referrals/filleul")).toMatchObject({ status: "pending", lastSkipReason: "no-child" });
    expect(docs.get("referrals/filleul").waitingChildSince).toBeDefined();
  });

  it("keeps the referrer's limit internal at entry: the user sees a plain wait until the next day", async () => {
    const now = Date.now();
    memoryStore({ ...CODE, ...kid("filleul"), [`referral_daily/${utcDay(now)}/parrains/parrain`]: { granted: 3 } });
    account("filleul", 3 * DAY);
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    expect(result).toMatchObject({ status: "pending", reason: "waiting" });
    expect(Date.parse(result.plannedAt)).toBe(nextUtcDayStart(Date.now()));
  });

  it("marks the referred user's first referral month once, and expires the per-referrer counter", async () => {
    const docs = memoryStore({ ...kids("a", "b"), "referrals/a": pending("p", T - HOUR) });
    old("a"); old("p");
    await runReferralRewards(admin.firestore(), T);
    expect(docs.get("subscriptions/a").firstReferralRewardAt).toBe(iso(T));
    expect(docs.get(`referral_daily/${day}/parrains/p`).expireAt.toMillis()).toBe(T + 2 * DAY);

    // Un second mois (comme parrain) ne déplace pas l'entrée de cohorte.
    docs.set("referrals/b", pending("a", T + HOUR));
    old("b");
    await runReferralRewards(admin.firestore(), T + 2 * HOUR);
    expect(docs.get("subscriptions/a").firstReferralRewardAt).toBe(iso(T));
  });

  it("creates nothing when code entry is closed, and treats a non-boolean switch as closed", async () => {
    const docs = memoryStore({ ...CODE, ...kid("filleul"), "app_config/referral": { acceptCodes: "false" } });
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ details: { reason: "program-closed" } });
    expect(docs.has("referrals/filleul")).toBe(false);
    expect(docs.has("user_promos/filleul")).toBe(false);
  });

  it("pays nothing while a referral is held for a fraud review, then pays once the hold is lifted", async () => {
    const docs = memoryStore({ ...kid("f"), "referrals/f": pending("p", T - HOUR, { hold: "fraud-review" }) });
    old("f"); old("p");
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ rewarded: 0, skipped: 1 });
    expect(docs.get("referrals/f")).toMatchObject({ status: "pending", lastSkipReason: "fraud-review" });
    expect(docs.has("subscriptions/f")).toBe(false);
    const r = docs.get("referrals/f"); delete r.hold; docs.set("referrals/f", r);
    await expect(runReferralRewards(admin.firestore(), T + 6 * HOUR)).resolves.toMatchObject({ rewarded: 1 });
  });

  it("reports the waiting backlog while payouts are paused", async () => {
    memoryStore({ ...kid("f"), "referrals/f": pending("p", T - HOUR), "app_config/referral": { payouts: false } });
    old("f");
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ paused: true, backlog: 1, rewarded: 0 });
  });

  it("closes code entry and pauses payouts with app_config/referral", async () => {
    memoryStore({ ...CODE, ...kid("filleul"), "app_config/referral": { acceptCodes: false } });
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ details: { reason: "program-closed" } });

    const docs = memoryStore({ ...CODE, ...kid("filleul"), "app_config/referral": { acceptCodes: true, payouts: false } });
    const result = await redeem("filleul", "SAM-AAAA-BBBB");
    expect(result).toMatchObject({ status: "pending", reason: "waiting" });
    expect(docs.get("referrals/filleul").status).toBe("pending");
    await expect(runReferralRewards(admin.firestore(), Date.now() + DAY)).resolves.toMatchObject({ paused: true, rewarded: 0 });
    expect(docs.has("subscriptions/filleul")).toBe(false);

    // Interrupteur rouvert : versé au passage suivant.
    docs.set("app_config/referral", { acceptCodes: true, payouts: true });
    await expect(runReferralRewards(admin.firestore(), Date.now() + DAY)).resolves.toMatchObject({ rewarded: 1 });
  });

  it("stays closed when the switch document or a field is missing (fail closed, like the app)", async () => {
    const { referralConfig } = require("../src/billing/referralRewards");
    const docs = baseStore({ ...CODE, ...kid("filleul"), "referrals/f": pending("p", T - HOUR), ...kid("f") });
    old("f"); old("p");
    await expect(referralConfig(admin.firestore())).resolves.toEqual({ acceptCodes: false, payouts: false });
    account("filleul", 3 * DAY);
    await expect(redeem("filleul", "SAM-AAAA-BBBB")).rejects.toMatchObject({ details: { reason: "program-closed" } });
    await expect(runReferralRewards(admin.firestore(), T)).resolves.toMatchObject({ paused: true, rewarded: 0 });
    docs.set("app_config/referral", { acceptCodes: true });
    await expect(referralConfig(admin.firestore())).resolves.toEqual({ acceptCodes: true, payouts: false });
  });
});
