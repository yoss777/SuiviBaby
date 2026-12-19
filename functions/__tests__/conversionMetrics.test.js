/* global describe, it, expect */
// Mesure O3 : rapport gratuit utilisé → essai démarré, et aidants par foyer.
require("./setup");
const {
  summarizeO3,
  summarizeCaregivers,
  firstReportAt,
  isoWeekId,
  computeConversionMetrics,
} = require("../src/billing/conversionMetrics");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-14T05:00:00Z");

describe("summarizeO3", () => {
  const base = [
    { reportAt: NOW - 30 * DAY, trialAt: NOW - 27 * DAY, paidAt: NOW - 20 * DAY }, // converti en 3 j, payé
    { reportAt: NOW - 30 * DAY, trialAt: NOW - 5 * DAY, paidAt: null }, // essai après 25 j : hors fenêtre
    { reportAt: NOW - 20 * DAY, trialAt: NOW - 19 * DAY, paidAt: null }, // converti en 1 j
    { reportAt: NOW - 20 * DAY, trialAt: null, paidAt: null },
    { reportAt: NOW - 16 * DAY, trialAt: NOW - 2 * DAY, paidAt: null }, // exactement 14 j : compté
    { reportAt: NOW - 40 * DAY, trialAt: NOW - 50 * DAY, paidAt: null }, // essai avant le rapport : exclu du taux
    { reportAt: NOW - 2 * DAY, trialAt: NOW - DAY, paidAt: null }, // pas mûr
  ];

  it("taux sur les rapports mûrs, sans les essais antérieurs au rapport ; délai médian des convertis", () => {
    expect(summarizeO3(base, NOW)).toEqual({
      reportUsers: 7,
      maturedReportUsers: 5,
      trialWithin14d: 3,
      rateWithin14d: 60,
      trialAfterReportAny: 5,
      trialBeforeReport: 1,
      paidAfterReport: 1,
      medianDaysToTrial: 3,
    });
  });

  it("moins de 5 comptes mûrs : totaux seulement, ni taux ni délai (minimisation)", () => {
    expect(summarizeO3(base.slice(0, 3), NOW)).toMatchObject({ maturedReportUsers: 3, trialWithin14d: 2, rateWithin14d: null, medianDaysToTrial: null });
  });

  it("aucun rapport : pas de division par zéro", () => {
    expect(summarizeO3([], NOW)).toMatchObject({ reportUsers: 0, rateWithin14d: null, medianDaysToTrial: null });
  });
});

describe("summarizeCaregivers", () => {
  it("répartition 1, 2, 3, 4+ et moyenne", () => {
    expect(summarizeCaregivers([1, 2, 2, 3, 5])).toEqual({
      children: 5,
      distribution: { "1": 1, "2": 2, "3": 1, "4+": 1 },
      meanCaregivers: 2.6,
    });
  });
});

describe("firstReportAt", () => {
  it("champ dédié, sinon la plus ancienne demande (comptes d'avant la mesure)", () => {
    expect(firstReportAt({ firstPediatricReportAt: 5, pediatricReportRequests: [{ at: 1 }] })).toBe(5);
    expect(firstReportAt({ pediatricReportRequests: [{ at: 9 }, { at: 3 }, { id: "x" }] })).toBe(3);
    expect(firstReportAt({})).toBeNull();
  });
});

describe("isoWeekId", () => {
  it("semaine ISO, y compris en fin d'année", () => {
    expect(isoWeekId(NOW)).toBe("2026-W51");
    expect(isoWeekId(Date.parse("2027-01-01T12:00:00Z"))).toBe("2026-W53");
    expect(isoWeekId(Date.parse("2027-01-04T12:00:00Z"))).toBe("2027-W01");
  });
});

describe("computeConversionMetrics", () => {
  // Base minimale : select/get, collectionGroup, getAll, doc().set.
  // Pagination (orderBy/limit/startAfter), comme la vraie requête.
  function paged(all) {
    const sorted = [...all].sort((a, b) => a.ref.path.localeCompare(b.ref.path));
    const q = (after, n) => ({
      orderBy: () => q(after, n),
      limit: (k) => q(after, k),
      startAfter: (d) => q(d, n),
      get: async () => {
        const start = after ? sorted.findIndex((d) => d.ref.path === after.ref.path) + 1 : 0;
        const docs = sorted.slice(start, start + (n ?? sorted.length));
        return { docs, empty: docs.length === 0 };
      },
    });
    return q(null, undefined);
  }
  function fakeDb(collections) {
    const written = {};
    const snap = (path, data) => ({ id: path.split("/").pop(), exists: data !== undefined, data: () => data, ref: refFor(path) });
    const refFor = (path) => {
      const parts = path.split("/");
      const mk = (n) => (n <= 0 ? null : { id: parts[n - 1], path: parts.slice(0, n).join("/"), get parent() { return mk(n - 1); } });
      const ref = mk(parts.length);
      return ref;
    };
    return {
      written,
      collection: (name) => ({
        select: () => paged(Object.entries(collections).filter(([p]) => p.split("/").length === 2 && p.startsWith(`${name}/`)).map(([p, d]) => snap(p, d))),
      }),
      collectionGroup: (name) => ({
        select: () => paged(Object.keys(collections).filter((p) => p.split("/").slice(-2, -1)[0] === name).map((p) => snap(p, {}))),
      }),
      doc: (path) => ({ path, set: async (data) => { written[path] = data; } }),
      getAll: async (...refs) => refs.map((r) => snap(r.path, collections[r.path])),
    };
  }

  it("écrit l'agrégat de la semaine, sans identifiant", async () => {
    const db = fakeDb({
      "usage_limits/u1": { pediatricReportChildren: ["c1"], firstPediatricReportAt: NOW - 20 * DAY },
      "usage_limits/u2": { pediatricReportChildren: ["c2"], pediatricReportRequests: [{ at: NOW - 30 * DAY }] },
      "usage_limits/u3": { voiceCommandCount: 2 }, // pas de rapport
      "subscriptions/u1": { firstTrialStartedAt: NOW - 18 * DAY },
      "subscriptions/u2": { sandboxFirstTrialStartedAt: NOW - 29 * DAY },
      "children/c1/access/u1": {},
      "children/c1/access/u9": {},
      "children/c2/access/u2": {},
      "users/u1/access/x": {}, // hors enfants : ignoré
    });
    const result = await computeConversionMetrics(db, NOW);
    expect(result.o3).toMatchObject({ reportUsers: 2, maturedReportUsers: 2, trialWithin14d: 1, rateWithin14d: null });
    expect(result.o3Sandbox).toMatchObject({ reportUsers: 2, trialWithin14d: 1 });
    expect(result.caregivers).toEqual({ children: 2, distribution: { "1": 1, "2": 1, "3": 0, "4+": 0 }, meanCaregivers: 1.5 });
    expect(db.written["metrics_weekly/2026-W51"]).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(/u1|u2|c1|c2/);
  });
});
