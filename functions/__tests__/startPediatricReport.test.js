/* global describe, it, expect, jest, beforeEach */
// startPediatricReport (onCall) : authentification, childId, rôle (Parents
// seulement), enfant supprimé, et statut pediatricReport de getUsageQuotaStatus.
const { mockFirestore } = require("./setup");
const fns = require("../index");

const call = (data, uid = "u1") => ({ auth: uid ? { uid } : null, data, app: null });
const REQ = "request-0001";

function stub({ role = "owner", deletedAt = null, usage = null, childExists = true } = {}) {
  const writes = [];
  const store = { usage };
  mockFirestore.doc.mockImplementation((p) => {
    if (p.startsWith("children/") && p.includes("/access/")) {
      return { path: p, get: jest.fn().mockResolvedValue(role ? { exists: true, data: () => ({ role }) } : { exists: false, data: () => ({}) }) };
    }
    if (p.startsWith("children/")) {
      return { path: p, get: jest.fn().mockResolvedValue({ exists: childExists, data: () => ({ deletedAt }) }) };
    }
    if (p.startsWith("usage_limits/")) {
      return { path: p, get: jest.fn(async () => (store.usage ? { exists: true, data: () => store.usage } : { exists: false, data: () => ({}) })) };
    }
    return { path: p, get: jest.fn().mockResolvedValue({ exists: false, data: () => ({}) }) };
  });
  mockFirestore.runTransaction.mockImplementation(async (fn) =>
    fn({
      get: (ref) => ref.get(),
      set: (ref, data) => {
        writes.push({ path: ref.path, data });
        store.usage = { ...(store.usage || {}), ...data };
      },
    }),
  );
  return { writes };
}

describe("startPediatricReport", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("exige une connexion", async () => {
    stub();
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }, null))).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it.each([[""], ["   "], [123], ["x".repeat(129)], [undefined]])("refuse un childId invalide %p", async (childId) => {
    const { writes } = stub();
    await expect(fns.startPediatricReport(call({ childId, requestId: REQ }))).rejects.toMatchObject({ code: "invalid-argument" });
    expect(writes).toHaveLength(0);
  });

  it.each([["contributor"], ["viewer"], [null]])("refuse un rôle %p sans rien consommer", async (role) => {
    const { writes } = stub({ role });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).rejects.toMatchObject({ code: "permission-denied" });
    expect(writes).toHaveLength(0);
  });

  it("refuse un enfant supprimé", async () => {
    const { writes } = stub({ deletedAt: "2026-12-01" });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(writes).toHaveLength(0);
  });

  it("un parent consomme le rapport offert de cet enfant", async () => {
    const { writes } = stub({ role: "admin" });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).resolves.toMatchObject({ allowed: true, used: 1, recreationsLeft: 3, recreateUntil: expect.any(Number) });
    expect(writes[0].data.pediatricReportChildren).toEqual(["c1"]);
  });

  it("un nouvel essai dans les 7 jours repasse sans recompter", async () => {
    const { writes } = stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now() - 3 * 86400e3 }] } });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).resolves.toMatchObject({ allowed: true, replay: true, recreationsLeft: 2 });
    expect(writes[0].data.pediatricReportRequests[0].replays).toBe(1);
    expect(writes[0].data.pediatricReportChildren).toBeUndefined();
  });

  it("au-delà de 7 jours ou de 3 recréations : refus avec une raison explicite", async () => {
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now() - 8 * 86400e3 }] } });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).rejects.toMatchObject({
      code: "resource-exhausted",
      details: { reason: "replay-expired" },
    });
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now(), replays: 3 }] } });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: REQ }))).rejects.toMatchObject({
      details: { reason: "replay-expired" },
    });
  });

  it("autre téléphone ou identifiant perdu : une nouvelle demande utilise une recréation restante", async () => {
    const { writes } = stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now() - 86400e3, replays: 1 }] } });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: "u1_other_device_1" }))).resolves.toMatchObject({ allowed: true, replay: true, recreationsLeft: 1 });
    expect(writes[0].data.pediatricReportRequests[0].replays).toBe(2);
    expect(writes[0].data.pediatricReportChildren).toBeUndefined();
  });

  it("nouvelle demande, recréations épuisées : refus (paywall)", async () => {
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now(), replays: 3 }] } });
    await expect(fns.startPediatricReport(call({ childId: "c1", requestId: "u1_other_device_1" }))).rejects.toMatchObject({
      code: "resource-exhausted",
      details: { reason: "replay-expired" },
    });
  });

  it("refuse un requestId déjà utilisé pour un autre enfant", async () => {
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now() }] } });
    await expect(fns.startPediatricReport(call({ childId: "c2", requestId: REQ }))).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

describe("getUsageQuotaStatus, rapport pour le pédiatre", () => {
  beforeEach(() => jest.clearAllMocks());

  it("renvoie le statut pour un parent", async () => {
    stub({ usage: { pediatricReportChildren: ["c1"] } });
    await expect(fns.getUsageQuotaStatus(call({ feature: "pediatricReport", childId: "c1" }))).resolves.toMatchObject({ allowed: false, usedForChild: true });
  });

  it("renvoie les recréations restantes et leur date limite (compteur affiché)", async () => {
    const at = Date.now() - 2 * 86400e3;
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at, replays: 1 }] } });
    await expect(fns.getUsageQuotaStatus(call({ feature: "pediatricReport", childId: "c1" }))).resolves.toMatchObject({
      usedForChild: true,
      recreationsLeft: 2,
      recreateUntil: at + 7 * 86400e3,
    });
    stub({ usage: { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ, childId: "c1", at: Date.now() - 8 * 86400e3 }] } });
    await expect(fns.getUsageQuotaStatus(call({ feature: "pediatricReport", childId: "c1" }))).resolves.toMatchObject({
      recreationsLeft: 0,
      recreateUntil: null,
    });
  });

  it("refuse un Proche", async () => {
    stub({ role: "contributor" });
    await expect(fns.getUsageQuotaStatus(call({ feature: "pediatricReport", childId: "c1" }))).rejects.toMatchObject({ code: "permission-denied" });
  });
});

describe("consumeUsageQuota (ancien export PDF)", () => {
  it("refuse désormais un Proche", async () => {
    stub({ role: "contributor" });
    await expect(fns.consumeUsageQuota(call({ feature: "export", childIds: ["c1"] }))).rejects.toMatchObject({ code: "permission-denied" });
  });
});
