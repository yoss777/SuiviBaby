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
  it("taux sur les seuls rapports mûrs (14 jours), essais dans la fenêtre", () => {
    const rows = [
      { reportAt: NOW - 30 * DAY, trialAt: NOW - 27 * DAY, paidAt: NOW - 20 * DAY }, // converti en 3 j, payé
      { reportAt: NOW - 30 * DAY, trialAt: NOW - 5 * DAY, paidAt: null }, // essai après 25 j : hors fenêtre
      { reportAt: NOW - 20 * DAY, trialAt: null, paidAt: null },
      { reportAt: NOW - 40 * DAY, trialAt: NOW - 50 * DAY, paidAt: null }, // essai avant le rapport
      { reportAt: NOW - 2 * DAY, trialAt: NOW - DAY, paidAt: null }, // pas mûr
    ];
    expect(summarizeO3(rows, NOW)).toEqual({
      reportUsers: 5,
      maturedReportUsers: 4,
      trialWithin14d: 1,
      rateWithin14d: 25,
      trialAfterReportAny: 3,
      trialBeforeReport: 1,
      paidAfterReport: 1,
      medianDaysToTrial: 3,
    });
  });

  it("aucun rapport : taux et délai nuls, pas de division par zéro", () => {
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
        select: () => ({
          get: async () => ({
            docs: Object.entries(collections).filter(([p]) => p.split("/").length === 2 && p.startsWith(`${name}/`)).map(([p, d]) => snap(p, d)),
          }),
        }),
      }),
      collectionGroup: (name) => ({
        select: () => ({
          get: async () => ({
            docs: Object.keys(collections).filter((p) => p.split("/").slice(-2, -1)[0] === name).map((p) => snap(p, {})),
          }),
        }),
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
      "children/c1/access/u1": {},
      "children/c1/access/u9": {},
      "children/c2/access/u2": {},
      "users/u1/access/x": {}, // hors enfants : ignoré
    });
    const result = await computeConversionMetrics(db, NOW);
    expect(result.o3).toMatchObject({ reportUsers: 2, maturedReportUsers: 2, trialWithin14d: 1, rateWithin14d: 50 });
    expect(result.caregivers).toEqual({ children: 2, distribution: { "1": 1, "2": 1, "3": 0, "4+": 0 }, meanCaregivers: 1.5 });
    expect(db.written["metrics_weekly/2026-W51"]).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(/u1|u2|c1|c2/);
  });
});
