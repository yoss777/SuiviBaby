/* global describe, it, expect, jest, beforeEach */
// Rapport pour le pédiatre : quota gratuit côté serveur (cadrage v2, D3).
// 1 rapport offert par enfant, 2 au plus par compte, consommé avant
// l'impression, idempotent par requestId, illimité en Premium.
jest.mock("firebase-admin", () => ({
  firestore: { FieldValue: { serverTimestamp: () => "SERVER_TS" } },
}));

const { consumePediatricReport, getPediatricReportStatus } = require("../src/billing/quotas");

function fakeDb(initial = {}) {
  const store = { ...initial };
  const snap = (path) => ({ exists: path in store, data: () => store[path] });
  const db = {
    store,
    doc: (path) => ({ path, get: async () => snap(path) }),
    runTransaction: async (fn) =>
      fn({
        get: async (ref) => snap(ref.path),
        set: (ref, data, opts) => {
          store[ref.path] = opts && opts.merge ? { ...(store[ref.path] || {}), ...data } : data;
        },
      }),
  };
  return db;
}

const REQ = (n) => `request-${String(n).padStart(4, "0")}`;

describe("consumePediatricReport", () => {
  let db;
  beforeEach(() => {
    db = fakeDb();
  });

  it("offre un rapport par enfant, recréable 3 fois (même nouvelle demande), puis refuse", async () => {
    const first = await consumePediatricReport(db, "u1", "c1", REQ(1));
    expect(first).toMatchObject({ allowed: true, isUnlimited: false, replay: false, used: 1, recreationsLeft: 3 });
    // Autre téléphone ou identifiant perdu : recréation, pas un nouveau rapport.
    await expect(consumePediatricReport(db, "u1", "c1", REQ(2))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ replay: true, recreationsLeft: 1 });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(3))).resolves.toMatchObject({ replay: true, recreationsLeft: 0 });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(4))).rejects.toMatchObject({
      code: "resource-exhausted",
    });
  });

  it("renvoi réseau (même identifiant dans les 2 minutes) : ne consomme rien", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    // Réponse perdue juste après la création : même identifiant renvoyé.
    await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ replay: true, recreationsLeft: 3 });
    // Identifiant inconnu (autre téléphone) : une recréation, puis son renvoi ne coûte rien.
    await expect(consumePediatricReport(db, "u1", "c1", REQ(7))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(7))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
  });

  it("entrée créée avant les alias (sans lastUseId ni aliases) : un renvoi est une recréation, puis la règle s'applique", async () => {
    const at = Date.now() - 60 * 60 * 1000;
    db = fakeDb({
      "usage_limits/u1": { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ(1), childId: "c1", at }] },
    });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
    // Le renvoi immédiat de ce même identifiant est désormais gratuit.
    await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
  });

  it("même identifiant après 2 minutes : une recréation est décomptée", async () => {
    const t0 = Date.now();
    const spy = jest.spyOn(Date, "now").mockReturnValue(t0);
    try {
      await consumePediatricReport(db, "u1", "c1", REQ(1));
      spy.mockReturnValue(t0 + 2 * 60 * 1000 + 1);
      await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ replay: true, recreationsLeft: 2 });
    } finally {
      spy.mockRestore();
    }
  });

  it("alias réutilisé pour un autre enfant : refusé", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    await consumePediatricReport(db, "u1", "c1", REQ(7)); // devient un alias de la demande de c1
    expect(db.store["usage_limits/u1"].pediatricReportRequests[0].aliases).toEqual([REQ(7)]);
    await expect(consumePediatricReport(db, "u1", "c2", REQ(7))).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("mesure O3 : date du premier rapport offert écrite une seule fois", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    const first = db.store["usage_limits/u1"].firstPediatricReportAt;
    expect(typeof first).toBe("number");
    await consumePediatricReport(db, "u1", "c2", REQ(2)); // second enfant
    expect(db.store["usage_limits/u1"].firstPediatricReportAt).toBe(first);
  });

  it("mesure O3 : compte d'avant la mesure (demandes sans date de premier rapport) : la date n'est pas inventée par une recréation", async () => {
    const at = Date.now() - 3600_000;
    db = fakeDb({ "usage_limits/u1": { pediatricReportChildren: ["c1"], pediatricReportRequests: [{ id: REQ(1), childId: "c1", at }] } });
    await consumePediatricReport(db, "u1", "c1", REQ(5)); // recréation
    expect(db.store["usage_limits/u1"].firstPediatricReportAt).toBeUndefined();
  });

  it("plafonne à 2 rapports offerts par compte", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    await consumePediatricReport(db, "u1", "c2", REQ(2));
    await expect(consumePediatricReport(db, "u1", "c3", REQ(3))).rejects.toMatchObject({
      code: "resource-exhausted",
    });
  });

  it("est idempotent : un nouvel essai avec le même requestId ne consomme rien", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    const again = await consumePediatricReport(db, "u1", "c1", REQ(1));
    expect(again).toMatchObject({ allowed: true, replay: true });
    expect(db.store["usage_limits/u1"].pediatricReportChildren).toEqual(["c1"]);
  });

  it("refuse un requestId réutilisé pour un autre enfant, ou mal formé", async () => {
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    await expect(consumePediatricReport(db, "u1", "c2", REQ(1))).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(consumePediatricReport(db, "u1", "c2", "x")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(consumePediatricReport(db, "u1", "c2", undefined)).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("ignore l'ancien compteur d'export PDF : l'essai déjà consommé est rendu", async () => {
    db = fakeDb({ "usage_limits/u1": { pdfExportCount: 1 } });
    await expect(consumePediatricReport(db, "u1", "c1", REQ(1))).resolves.toMatchObject({ allowed: true });
  });

  it("garde au plus 20 identifiants de requête", async () => {
    db = fakeDb({
      "usage_limits/u1": {
        pediatricReportChildren: [],
        pediatricReportRequests: Array.from({ length: 20 }, (_, i) => ({ id: REQ(100 + i), childId: "x", at: 0 })),
      },
    });
    await consumePediatricReport(db, "u1", "c1", REQ(1));
    const requests = db.store["usage_limits/u1"].pediatricReportRequests;
    expect(requests).toHaveLength(20);
    expect(requests[requests.length - 1]).toMatchObject({ id: REQ(1), childId: "c1" });
  });

  it("Premium actif : illimité, sans rien écrire", async () => {
    db = fakeDb({ "subscriptions/u1": { tier: "premium", status: "active" } });
    for (let i = 0; i < 5; i += 1) {
      await expect(consumePediatricReport(db, "u1", "c1", REQ(i + 1))).resolves.toMatchObject({ isUnlimited: true });
    }
    expect(db.store["usage_limits/u1"]).toBeUndefined();
  });
});

describe("getPediatricReportStatus", () => {
  it("dit si le rapport offert de cet enfant reste disponible", async () => {
    const db = fakeDb({ "usage_limits/u1": { pediatricReportChildren: ["c1"] } });
    await expect(getPediatricReportStatus(db, "u1", "c1")).resolves.toMatchObject({ allowed: false, usedForChild: true, remaining: 0 });
    await expect(getPediatricReportStatus(db, "u1", "c2")).resolves.toMatchObject({ allowed: true, remaining: 1 });
  });
});
