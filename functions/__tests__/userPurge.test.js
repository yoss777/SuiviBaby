/* global describe, it, expect, jest, beforeEach, afterEach, __dirname */
// Account deletion (audit A3): purgeUserData through processScheduledDeletions
// on an in-memory Firestore, plus a guard that every collection is classified.
const fs = require("node:fs");
const path = require("node:path");
const { mockBucket } = require("./setup");
const { memoryStore } = require("./memoryFirestore");
const fns = require("../index");
const { DELETED_USER_ID, USER_DATA_BY_FIELD, USER_DOCS_BY_ID } = require("../lib/userPurge");

const UID = "parent1";
const OTHER = "parent2";
const past = new Date(Date.now() - 86400000).toISOString();
const scheduled = new Date(Date.now() - 31 * 86400000).toISOString();

function seed() {
  const data = {
    // The account to delete, due for deletion.
    [`users/${UID}`]: { email: "p1@t.com", pendingDeletion: { scheduledAt: scheduled, deletionDate: past } },
    // c1: only this parent → deleted with everything.
    "children/c1": { name: "Léo", ownerId: UID },
    [`children/c1/access/${UID}`]: { role: "owner", userId: UID },
    [`user_child_access/${UID}_c1`]: { userId: UID, childId: "c1", role: "owner" },
    "events/e1": { childId: "c1", userId: UID, type: "biberon", photos: ["children/c1/jalons/a.jpg"] },
    "children/c1/live/nursing": { updatedBy: UID, leftSeconds: 60, rightSeconds: 0, v: 1 },
    "recap_history/r1": { childId: "c1", userId: OTHER },
    // c2: shared with another parent → kept, ownership transferred.
    "children/c2": { name: "Mia", ownerId: UID },
    [`children/c2/access/${UID}`]: { role: "owner", userId: UID },
    [`children/c2/access/${OTHER}`]: { role: "admin", userId: OTHER },
    [`user_child_access/${UID}_c2`]: { userId: UID, childId: "c2", role: "owner" },
    [`user_child_access/${OTHER}_c2`]: { userId: OTHER, childId: "c2", role: "admin" },
    "events/e2": { childId: "c2", userId: UID, type: "temperature", valeur: 38.4, photos: ["children/c2/jalons/b.jpg"] },
    "events/e3": { childId: "c2", userId: OTHER, type: "biberon" },
    "children/c2/live/nursing": { updatedBy: UID, leftSeconds: 30, rightSeconds: 0, v: 1 },
    "children/c2/exams/m2": { doneAt: "2026-10-20", hidden: false, markedBy: UID },
    "children/c2/exams/m3": { doneAt: null, hidden: true, markedBy: OTHER },
    "shareInvitations/i1": { inviterEmail: "p1@t.com", childId: "c2" },
  };
  // One document per collection that stores data by uid.
  USER_DATA_BY_FIELD.forEach(([collection, field], i) => {
    data[`${collection}/u${i}`] = { [field]: UID };
  });
  USER_DOCS_BY_ID.forEach((collection) => {
    data[`${collection}/${UID}`] = { any: true };
  });
  return data;
}

describe("processScheduledDeletions → purgeUserData (audit A3)", () => {
  const adminMod = require("firebase-admin");
  const { Resend } = require("resend");
  let authApi;
  const sentEmails = () => Resend.mock.results.flatMap((r) => r.value.emails.send.mock.calls);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RESEND_API_KEY = "re_test";
    authApi = {
      getUser: jest.fn().mockResolvedValue({ email: "p1@t.com" }),
      deleteUser: jest.fn().mockResolvedValue(undefined),
      updateUser: jest.fn().mockResolvedValue(undefined),
      revokeRefreshTokens: jest.fn().mockResolvedValue(undefined),
    };
    adminMod.auth.mockReturnValue(authApi);
    mockBucket.getFiles.mockResolvedValue([[]]);
    mockBucket.file.mockImplementation(() => ({ delete: jest.fn().mockResolvedValue(undefined) }));
  });
  afterEach(() => {
    delete process.env.RESEND_API_KEY;
  });

  it("deletes every document about the user, then Auth, then sends the e-mail", async () => {
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();

    const leftovers = [...docs.entries()].filter(([p, d]) => !p.startsWith("consent_records/") && Object.values(d).includes(UID));
    expect(leftovers.map(([p]) => p)).toEqual([]);
    for (const collection of USER_DOCS_BY_ID) expect(docs.has(`${collection}/${UID}`)).toBe(false);
    expect(docs.has(`users/${UID}`)).toBe(false);
    expect(docs.has("shareInvitations/i1")).toBe(false);
    expect(authApi.deleteUser).toHaveBeenCalledWith(UID);
    expect(sentEmails()).toHaveLength(1);
  });

  it("deletes a child the user was alone on, with its histories", async () => {
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.has("children/c1")).toBe(false);
    expect(docs.has("events/e1")).toBe(false);
    expect(docs.has("recap_history/r1")).toBe(false);
    expect(docs.has("children/c1/live/nursing")).toBe(false);
  });

  it("keeps a shared child for the other parent, with the user's entries anonymised", async () => {
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.get("children/c2")).toMatchObject({ ownerId: OTHER });
    expect(docs.get(`children/c2/access/${OTHER}`)).toMatchObject({ role: "owner" });
    expect(docs.has(`children/c2/access/${UID}`)).toBe(false);
    expect(docs.get("events/e2")).toEqual({ childId: "c2", userId: DELETED_USER_ID, type: "temperature", valeur: 38.4 });
    expect(docs.get("events/e3")).toMatchObject({ userId: OTHER });
    expect(docs.has("children/c2/live/nursing")).toBe(false);
    expect(docs.get("children/c2/exams/m2")).toEqual({ doneAt: "2026-10-20", hidden: false, markedBy: DELETED_USER_ID });
    expect(docs.get("children/c2/exams/m3")).toEqual({ doneAt: null, hidden: true, markedBy: OTHER });
  });

  it("enfant partagé : une tétée en cours sans auteur (écriture actuelle) reste avec l'enfant", async () => {
    // L'app n'écrit plus d'auteur sur live/nursing (seule la mère allaite) :
    // la tétée en cours appartient au foyer, comme les autres données du bébé.
    const data = seed();
    data["children/c2/live/nursing"] = { leftSeconds: 30, rightSeconds: 0, v: 1 };
    const docs = memoryStore(data);
    await fns.processScheduledDeletions();
    expect(docs.has("children/c2/live/nursing")).toBe(true);
  });

  it("keeps the account for a retry, without e-mail, when Auth deletion fails", async () => {
    authApi.deleteUser.mockRejectedValue({ code: "auth/internal-error", message: "boom" });
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.get(`users/${UID}`).pendingDeletion).toMatchObject({ deletionDate: past, lastFailure: "boom" });
    expect(sentEmails()).toHaveLength(0);
  });

  it("stops before deleting anything when a photo cannot be deleted", async () => {
    mockBucket.file.mockImplementation(() => ({ delete: jest.fn().mockRejectedValue(new Error("storage down")) }));
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.has("events/e1")).toBe(true);
    expect(docs.has("events/e2")).toBe(true);
    expect(docs.has("children/c1")).toBe(true);
    expect(docs.get(`users/${UID}`).pendingDeletion.lastFailure).toMatch(/photos could not be deleted/);
    expect(authApi.deleteUser).not.toHaveBeenCalled();
    expect(sentEmails()).toHaveLength(0);
  });

  it("a retry after an interrupted run never deletes a child shared with another parent", async () => {
    // First run stopped right after removing the user's access to c2 (the
    // index entry user_child_access/parent1_c2 is still there).
    const state = seed();
    delete state[`children/c2/access/${UID}`];
    state["children/c2"] = { name: "Mia", ownerId: OTHER };
    state[`children/c2/access/${OTHER}`] = { role: "owner", userId: OTHER };
    const docs = memoryStore(state);
    await fns.processScheduledDeletions();
    expect(docs.get("children/c2")).toMatchObject({ ownerId: OTHER });
    expect(docs.has("events/e3")).toBe(true);
    expect(docs.has(`user_child_access/${UID}_c2`)).toBe(false);
  });

  it("locks the account before deleting anything", async () => {
    memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(authApi.updateUser).toHaveBeenCalledWith(UID, { disabled: true });
    expect(authApi.revokeRefreshTokens).toHaveBeenCalledWith(UID);
    expect(authApi.updateUser.mock.invocationCallOrder[0]).toBeLessThan(authApi.deleteUser.mock.invocationCallOrder[0]);
  });

  it("never deletes a photo outside the event's own child folder", async () => {
    const deleted = [];
    mockBucket.file.mockImplementation((p) => ({ delete: jest.fn(async () => deleted.push(p)) }));
    const state = seed();
    state["events/e2"].photos = ["children/c2/jalons/b.jpg", "children/other-child/x.jpg", "children/c2/../c9/y.jpg"];
    memoryStore(state);
    await fns.processScheduledDeletions();
    expect(deleted).toContain("children/c2/jalons/b.jpg");
    expect(deleted.some((p) => p.includes("other-child") || p.includes(".."))).toBe(false);
  });

  it("counts failures, and still e-mails the address kept with the request once Auth is gone", async () => {
    authApi.deleteUser.mockRejectedValueOnce({ code: "auth/internal-error", message: "boom" });
    const state = seed();
    state[`users/${UID}`].pendingDeletion.email = "kept@t.com";
    const docs = memoryStore(state);
    await fns.processScheduledDeletions();
    expect(docs.get(`users/${UID}`).pendingDeletion.failureCount).toBe(1);

    // Retry: Auth already gone, the address comes from pendingDeletion.
    authApi.getUser.mockRejectedValue({ code: "auth/user-not-found" });
    authApi.updateUser.mockRejectedValue({ code: "auth/user-not-found" });
    authApi.deleteUser.mockRejectedValue({ code: "auth/user-not-found" });
    await fns.processScheduledDeletions();
    expect(docs.has(`users/${UID}`)).toBe(false);
    expect(sentEmails().map(([payload]) => payload.to)).toEqual(["kept@t.com"]);
  });

  it("does not fail the job when Resend refuses the confirmation", async () => {
    Resend.mockImplementationOnce(() => ({ emails: { send: jest.fn().mockResolvedValue({ error: { name: "validation_error", message: "domain" } }) } }));
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.has(`users/${UID}`)).toBe(false);
  });

  it("finishes an account whose Auth user was already deleted", async () => {
    authApi.getUser.mockRejectedValue({ code: "auth/user-not-found" });
    authApi.updateUser.mockRejectedValue({ code: "auth/user-not-found" });
    authApi.deleteUser.mockRejectedValue({ code: "auth/user-not-found" });
    const docs = memoryStore(seed());
    await fns.processScheduledDeletions();
    expect(docs.has(`users/${UID}`)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Every collection the code or the rules use must be purged or justified.
// ---------------------------------------------------------------------------
const NOT_PURGED_BY_UID = {
  users: "deleted last by purgeUserData (carries pendingDeletion)",
  children: "deleted with the child when the user was its only member",
  access: "children/{id}/access: removed per member in purgeUserData",
  exams: "children/{id}/exams: deleted with the child (deleteChildDataBatched); markedBy anonymised in purgeUserData for shared children",
  live: "children/{id}/live: deleted with the child (deleteChildDataBatched); sessions last written by the user removed in purgeUserData for shared children",
  user_child_access: "index entries removed per child in purgeUserData",
  events: "deleted with the child, or anonymised (DELETED_USER_ID) in shared children",
  shareInvitations: "removed by inviter / invited e-mail in purgeUserData",
  consent_records: "kept 5 years after deletion as proof of consent (GDPR art. 7.1): purgeUserData only sets expireAt, a TTL deletes them",
  adminAuditLog: "kept on purpose: investigation trail of admin actions",
  withdrawalRequests: "consumer withdrawal requests from the website (no uid, keyed by request number): kept as proof of the contract, erased by TTL (expireAt) after 5 years",
  revenuecat_webhook_events: "event ids only, no personal data; TTL 30 days",
  referral_daily: "global daily counter of referral rewards (count + alert marker), keyed by UTC day, server-only; its sub-collection parrains/{uid} (per-referrer count of the day, pseudonymous uid) is erased by TTL (expireAt) 2 days later, so it needs no purge",
  widget_fanout: "widget send coalescing marker per child (token, time, expireAt): no personal data, server-only, deleted with the child (deleteChildDataBatched) and by TTL within 24 h",
  deleted_idem: "tombstones of deleted idempotent events: hashed id + deletedAt only, no personal data (server-only, denied by firestore.rules)",
  app_config: "shared configuration",
  tips: "shared reference content",
  milestones_ref: "shared reference content",
  promotions: "shared reference content",
  databases: "firestore.rules root wrapper, not a collection",
  babies: "legacy client path (babyAttachmentService), denied by firestore.rules: holds no data",
  tetees: "legacy per-child data, purged with the child",
  pompages: "legacy per-child data, purged with the child",
  mictions: "legacy per-child data, purged with the child",
  selles: "legacy per-child data, purged with the child",
  vitamines: "legacy per-child data, purged with the child",
  vaccins: "legacy per-child data, purged with the child",
  croissances: "legacy per-child data, purged with the child",
  sommeils: "legacy per-child data, purged with the child",
};

function collectionsInUse() {
  const root = path.join(__dirname, "..", "..");
  const names = new Set();
  const add = (text, regex) => { for (const m of text.matchAll(regex)) names.add(m[1]); };
  const server = fs.readFileSync(path.join(root, "functions", "index.js"), "utf8");
  add(server, /collection\("([A-Za-z_]+)"\)/g);
  add(server, /doc\(`([A-Za-z_]+)\//g);
  add(fs.readFileSync(path.join(root, "firestore.rules"), "utf8"), /match \/([A-Za-z_]+)\/\{/g);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        add(text, /collection\(\s*db\s*,\s*["']([A-Za-z_]+)["']/g);
        add(text, /doc\(\s*db\s*,\s*["']([A-Za-z_]+)["']/g);
      }
    }
  };
  ["app", "services", "hooks", "contexts", "components"].forEach((d) => walk(path.join(root, d)));
  return [...names].sort();
}

describe("purge coverage", () => {
  it("classifies every collection used by the app, the functions and the rules", () => {
    const purged = new Set([...USER_DATA_BY_FIELD.map(([c]) => c), ...USER_DOCS_BY_ID]);
    const unclassified = collectionsInUse().filter((name) => !purged.has(name) && !(name in NOT_PURGED_BY_UID));
    // A new collection must be added to lib/userPurge.js or justified above.
    expect(unclassified).toEqual([]);
  });
});

describe("purge — parrainage en attente du parrain supprimé", () => {
  const adminMod = require("firebase-admin");
  beforeEach(() => {
    jest.clearAllMocks();
    adminMod.auth.mockReturnValue({
      getUser: jest.fn().mockResolvedValue({ email: "p1@t.com" }),
      deleteUser: jest.fn().mockResolvedValue(undefined),
      updateUser: jest.fn().mockResolvedValue(undefined),
      revokeRefreshTokens: jest.fn().mockResolvedValue(undefined),
    });
    mockBucket.getFiles.mockResolvedValue([[]]);
  });

  it("keeps the referred user's pending month without the deleted uid, removes the rest", async () => {
    const docs = memoryStore({
      ...seed(),
      "referrals/filleulX": { parrainUid: UID, filleulUid: "filleulX", status: "pending", eligibleAt: 1 },
      "referrals/filleulY": { parrainUid: UID, filleulUid: "filleulY", status: "rewarded" },
      "referrals/filleulZ": { parrainUid: UID, filleulUid: "filleulZ", status: "refused_retryable", retryableRefusals: 2 },
    });
    await fns.processScheduledDeletions();
    // Le compteur de refus « même foyer » du filleul survit à la suppression du parrain.
    expect(docs.get("referrals/filleulZ")).toMatchObject({ parrainUid: DELETED_USER_ID, status: "refused_retryable", retryableRefusals: 2 });
    expect(docs.get("referrals/filleulX")).toMatchObject({ parrainUid: DELETED_USER_ID, filleulUid: "filleulX", status: "pending" });
    expect(docs.has("referrals/filleulY")).toBe(false);
  });

  it("does not anonymise a record replaced by a new entry between the query and the write", async () => {
    const docs = memoryStore({
      ...seed(),
      "referrals/filleulX": { parrainUid: UID, filleulUid: "filleulX", status: "refused_retryable", retryableRefusals: 1 },
    });
    const db = adminMod.firestore();
    const orig = db.collection.getMockImplementation();
    let raced = false;
    db.collection.mockImplementation((name) => {
      const q = orig(name);
      if (name !== "referrals") return q;
      const { where, get } = q;
      let byStatus = false;
      q.where = (f, op, v) => { if (f === "status") byStatus = true; return where(f, op, v); };
      q.get = async () => {
        const result = await get();
        if (byStatus && !raced && result.size > 0) {
          raced = true;
          // Le filleul saisit le code d'une autre famille entre-temps.
          docs.set("referrals/filleulX", { parrainUid: "other", filleulUid: "filleulX", status: "pending", retryableRefusals: 2 });
        }
        return result;
      };
      return q;
    });
    await fns.processScheduledDeletions();
    expect(raced).toBe(true);
    expect(docs.get("referrals/filleulX")).toMatchObject({ parrainUid: "other", status: "pending", retryableRefusals: 2 });
  });
});
