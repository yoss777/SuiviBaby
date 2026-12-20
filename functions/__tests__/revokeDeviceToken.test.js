/* global describe, it, expect, jest, beforeEach */
// R22 : révocation du jeton d'un téléphone sans compte connecté.
require("./setup");
const { memoryStore } = require("./memoryFirestore");

const {
  revokeDeviceTokenCore,
  tokenDocId,
  rateLimitKey,
  takeInstanceSlot,
  resetInstanceWindowForTests,
} = require("../src/notifications/deviceToken");
const db = () => require("firebase-admin").firestore();

const TOKEN = "ExponentPushToken[abcDEF123456]";
const DOC = `device_tokens/${tokenDocId(TOKEN)}`;
const NOW = Date.parse("2026-11-20T12:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  // Fenêtre par instance partagée entre les tests (état de module) : remise à
  // zéro pour qu'aucun test ne dépende de l'ordre (revue du 08/12, P1 28).
  resetInstanceWindowForTests();
  jest.spyOn(console, "log").mockImplementation(() => {});
});

describe("revokeDeviceToken", () => {
  it("jeton et ancien compte corrects : le document de ce téléphone est supprimé", async () => {
    const docs = memoryStore({ [DOC]: { userId: "dad", token: TOKEN, platform: "ios" } });
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW)).resolves.toEqual({ ok: true });
    expect(docs.has(DOC)).toBe(false);
  });

  it("jeton repris par un autre compte sur ce téléphone : son document n'est jamais supprimé", async () => {
    const docs = memoryStore({ [DOC]: { userId: "mum", token: TOKEN, platform: "ios" } });
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW)).resolves.toEqual({ ok: true });
    expect(docs.has(DOC)).toBe(true);
  });

  it("jeton différent sous le même identifiant (collision de nettoyage) : rien supprimé", async () => {
    const docs = memoryStore({ [DOC]: { userId: "dad", token: "ExponentPushToken[abcDEF123456_]", platform: "ios" } });
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW);
    expect(docs.has(DOC)).toBe(true);
  });

  it("document absent : même réponse (rien n'est révélé)", async () => {
    memoryStore({});
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW)).resolves.toEqual({ ok: true });
  });

  it.each([
    [{ token: "pas-un-jeton", userId: "dad" }],
    [{ token: TOKEN }],
    [{ token: TOKEN, userId: "a/b" }],
    [{ userId: "dad" }],
    [{ token: TOKEN, userId: "dad" }], // sans date
    [null],
  ])("entrée invalide refusée : %j", async (data) => {
    memoryStore({});
    await expect(revokeDeviceTokenCore(db(), data, "1.2.3.4")).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("plus de 10 appels par minute depuis la même adresse : refusé", async () => {
    memoryStore({});
    for (let i = 0; i < 10; i++) {
      await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "9.9.9.9");
    }
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "9.9.9.9")).rejects.toMatchObject({
      code: "resource-exhausted",
    });
    // Une autre adresse n'est pas touchée.
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "8.8.8.8")).resolves.toEqual({ ok: true });
  });

  it("clé de limitation : adresse hachée, jamais en clair, stable et sûre pour un document", () => {
    const k = rateLimitKey("2001:db8::1");
    expect(k).toMatch(/^revoke_ip_[0-9a-f]{32}$/);
    expect(k).not.toContain("2001");
    expect(rateLimitKey("2001:db8::1")).toBe(k);
    expect(rateLimitKey("1.2.3.4")).not.toBe(k);
    expect(rateLimitKey(undefined)).toMatch(/^revoke_ip_[0-9a-f]{32}$/);
  });

  it("identifiant de document identique à celui de l'app", () => {
    expect(tokenDocId("ExponentPushToken[abc]")).toBe("ExponentPushToken_abc_");
  });

  it("jeton réinscrit APRÈS la demande (requête arrivée en retard) : document conservé", async () => {
    const docs = memoryStore({
      [DOC]: { userId: "dad", token: TOKEN, lastUsedAt: { toMillis: () => NOW + 5_000 } },
    });
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW + 10_000);
    expect(docs.has(DOC)).toBe(true);
  });

  it("dernier usage avant la demande : supprimé", async () => {
    const docs = memoryStore({
      [DOC]: { userId: "dad", token: TOKEN, lastUsedAt: { toMillis: () => NOW - 60_000 } },
    });
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW + 10_000);
    expect(docs.has(DOC)).toBe(false);
  });

  it("demande de plus de 30 jours : ignorée", async () => {
    const docs = memoryStore({ [DOC]: { userId: "dad", token: TOKEN } });
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW - 31 * 86_400_000 }, "1.2.3.4", NOW);
    expect(docs.has(DOC)).toBe(true);
  });

  it("faux jetons sous le plafond par instance (adresses falsifiées) : une révocation légitime passe", async () => {
    const FAKE = "ExponentPushToken[fakefakefake]";
    const docs = memoryStore({ [DOC]: { userId: "dad", token: TOKEN } });
    for (let i = 0; i < 200; i++) {
      await revokeDeviceTokenCore(db(), { token: FAKE, userId: "x", queuedAt: NOW }, `10.0.${Math.floor(i / 10)}.${i}`, NOW);
    }
    await expect(revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "8.8.4.4", NOW)).resolves.toEqual({ ok: true });
    expect(docs.has(DOC)).toBe(false);
  });

  it("issue journalisée pour l'alerte (preuve invalide, sans jeton ni compte)", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    memoryStore({});
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW);
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("revokeDeviceToken"));
    expect(JSON.parse(line)).toEqual({ job: "revokeDeviceToken", revoked: false, outcome: "proof_failed" });
    log.mockRestore();
  });

  it("compteur par adresse daté pour l'expiration automatique (TTL rate_limits.expireAt)", async () => {
    const docs = memoryStore({});
    await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW);
    expect(docs.get(`rate_limits/${rateLimitKey("1.2.3.4")}`).expireAt).toBeDefined();
  });

  it("301e appel dans la minute (même instance) : refusé sans aucun accès Firestore, journalisé limit=instance", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    memoryStore({});
    for (let i = 0; i < 300; i++) expect(takeInstanceSlot(NOW)).toBe(true);
    const untouchable = new Proxy({}, {
      get() {
        throw new Error("Firestore ne doit pas être touché");
      },
    });
    await expect(
      revokeDeviceTokenCore(untouchable, { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW),
    ).rejects.toMatchObject({ code: "resource-exhausted" });
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("revokeDeviceToken"));
    expect(JSON.parse(line)).toEqual({ job: "revokeDeviceToken", revoked: false, outcome: "rate_limited", limit: "instance" });
    // La minute suivante, la vraie révocation passe.
    const docs = memoryStore({ [DOC]: { userId: "dad", token: TOKEN } });
    await expect(
      revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "1.2.3.4", NOW + 60_000),
    ).resolves.toEqual({ ok: true });
    expect(docs.has(DOC)).toBe(false);
    log.mockRestore();
  });

  it("plafond par adresse atteint : journalisé limit=ip", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    memoryStore({});
    for (let i = 0; i < 10; i++) {
      await revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "7.7.7.7", NOW);
    }
    await expect(
      revokeDeviceTokenCore(db(), { token: TOKEN, userId: "dad", queuedAt: NOW }, "7.7.7.7", NOW),
    ).rejects.toMatchObject({ code: "resource-exhausted" });
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("rate_limited"));
    expect(JSON.parse(lines.at(-1))).toEqual({ job: "revokeDeviceToken", revoked: false, outcome: "rate_limited", limit: "ip" });
    log.mockRestore();
  });

  it("plafond de coût par instance, avant tout accès Firestore, réarmé chaque minute", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 300; i++) expect(takeInstanceSlot(t0 + i)).toBe(true);
    expect(takeInstanceSlot(t0 + 400)).toBe(false);
    expect(takeInstanceSlot(t0 + 60_001)).toBe(true);
  });
});
