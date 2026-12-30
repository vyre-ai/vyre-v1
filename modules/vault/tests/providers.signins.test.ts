// One account, one row (spec 2.17, 4.14): a sign-in to an account the person already has refreshes that row in place (same provider id, handle and name); a second account of the provider is a second
// row named by its account; sign-ins whose account cannot be read are kept and listed as one entry per provider; rows of one account saved twice are folded into one, and their old handles still lead
// there. Nothing is overwritten by another account's credential and nothing is deleted without a history line.
// @reads /modules/vault/handlers/providers.ts
// @reads /modules/vault/handlers/signins.ts
// @reads /modules/vault/migrations/0006_provider_identity.sql
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as u from "../handlers/use.ts";
import * as p from "../handlers/providers.ts";
import * as sk from "../handlers/space-key.ts";
import { consumers } from "../impl.ts";
import { registry } from "../../../generated/registry.ts";
import { MAYA, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `s-${++seq}`;
type Step = {
  state: "done";
  fields: { key: string; value: string; secret: boolean }[];
  identity?: { id: string; label?: string };
};
const jwt = (claims: Record<string, unknown>): string =>
  `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
const codexFiles = (account: string, access: string): string =>
  JSON.stringify({
    ".codex/auth.json": JSON.stringify({
      tokens: {
        id_token: jwt({
          email: "maya@example.com",
          "https://api.openai.com/auth": { chatgpt_account_id: account, chatgpt_user_id: "u-1" },
        }),
        access_token: access,
        refresh_token: `r-${access}`,
      },
    }),
  });

/** A host sign-in port that finishes each flow with the next scripted answer. */
function port(script: Step[]) {
  const live = new Set<string>();
  const done = new Map<string, Step>();
  return {
    has: (k: string) => k === "claude-code" || k === "codex",
    active: (id: string) => live.has(id),
    async start({ id }: { id: string }) {
      live.add(id);
      return { url: "https://claude.ai/oauth/authorize?state=s", needsCode: true, expiresInSec: 900 };
    },
    async step({ id }: { id: string }) {
      const held = done.get(id);
      if (held) return held;
      const next = script.shift()!;
      done.set(id, next);
      return next;
    },
    cancel: (id: string) => {
      live.delete(id);
      done.delete(id);
    },
  };
}
async function signIn(h: Harness, providerKey = "claude-code"): Promise<Json> {
  const started = out(await p.subscriptionStart(h.ctx, { providerKey, idempotencyKey: key() }));
  const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" }));
  assert.deepEqual(contractErrors("providers.subscription_complete", "out", done), []);
  return out(done.provider);
}
const claude = (token: string, who?: { id: string; label?: string }): Step => ({
  state: "done",
  fields: [{ key: "setup_token", value: token, secret: true }],
  ...(who ? { identity: who } : {}),
});
const live = (h: Harness, sql = `SELECT * FROM vault_provider`) => h.rows(sql).filter((r) => r["deleted_at"] == null);
const secretOf = (h: Harness, handle: string): Promise<string> => u.secretPort(h.ctx.db).secret(handle, "", MAYA);

/** A sign-in saved the old way: an ai_subscription item and its provider row, at a given time. */
async function seed(
  h: Harness,
  folderId: string,
  providerKey: string,
  name: string,
  field: { key: string; value: string },
  at: number,
  state = "ok",
): Promise<{ id: string; itemId: string; handle: string }> {
  const made = out(
    out(
      await v.itemPut(h.ctx, {
        folderId,
        name,
        kind: "ai_subscription",
        fields: [{ ...field, secret: true }],
        idempotencyKey: key(),
      } as Parameters<typeof v.itemPut>[1]),
    ).item,
  );
  const id = `prv_seed${++seq}`;
  h.ctx.db.run(
    `INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    providerKey,
    "subscription",
    "mine",
    MAYA,
    String(made.id),
    0,
    state,
    at,
    null,
  );
  return { id, itemId: String(made.id), handle: String(made.handle) };
}
async function mineFolder(h: Harness): Promise<string> {
  await p.list(h.ctx, {}); // the provider tables
  return String(
    out(out(await v.foldersCreate(h.ctx, { name: "AI providers", scope: "mine", idempotencyKey: key() })).folder).id,
  );
}

test("signing in twice to the same account is one row: the same provider, handle and name, holding the newest credential", async () => {
  const h = harness();
  // secret-scan: fake
  const OLD = "sk-ant-oat01-first-sign-in-0123456789",
    NEW = "sk-ant-oat01-second-sign-in-0123456789"; // secret-scan: fake
  const who = { id: "claude:acct:a-1/org:o-1", label: "maya@example.com" };
  u.configureVault({ sinks: {}, signin: port([claude(OLD, who), claude(NEW, who)]) });
  try {
    const one = await signIn(h);
    const two = await signIn(h);
    assert.deepEqual(
      [two.id, two.itemId, two.handle],
      [one.id, one.itemId, one.handle],
      "the same row, item and handle",
    );
    assert.equal(live(h).length, 1);
    assert.equal(live(h, `SELECT * FROM vault_meta`).length, 1, "one item");
    assert.deepEqual(
      [two.displayName, two.identity, two.itemName],
      ["Claude Code, maya@example.com", "maya@example.com", "Claude Code, maya@example.com"],
    );
    assert.equal(await secretOf(h, String(two.handle)), NEW, "the row holds the newest sign-in");
    assert.equal(
      h.everything().includes(NEW) || h.everything().includes(OLD),
      false,
      "no token in a row, event, call or log",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("two accounts of one provider are two rows named by their account, and neither overwrites the other", async () => {
  const h = harness();
  // secret-scan: fake
  const A = "sk-ant-oat01-personal-account-0123456789",
    B = "sk-ant-oat01-work-account-0123456789"; // secret-scan: fake
  u.configureVault({
    sinks: {},
    signin: port([
      claude(A, { id: "claude:acct:a-1/org:personal", label: "maya@example.com" }),
      claude(B, { id: "claude:acct:a-1/org:work", label: "Work Org" }),
    ]),
  });
  try {
    const personal = await signIn(h);
    h.advance(1000);
    const work = await signIn(h);
    assert.notEqual(personal.id, work.id);
    assert.deepEqual(
      (out(await p.list(h.ctx, {})).providers as Json[]).map((r) => [r.displayName, r.olderOf]),
      [
        ["Claude Code, maya@example.com", undefined],
        ["Claude Code, Work Org", undefined],
      ],
    );
    assert.equal(await secretOf(h, String(personal.handle)), A);
    assert.equal(await secretOf(h, String(work.handle)), B);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a sign-in that names an account never overwrites one that names nobody; the nameless one is listed under it as an older sign-in", async () => {
  const h = harness();
  const OLD = "sk-ant-oat01-nameless-0123456789",
    NEW = "sk-ant-oat01-named-0123456789"; // secret-scan: fake
  u.configureVault({
    sinks: {},
    signin: port([claude(OLD), claude(NEW, { id: "claude:acct:a-1/org:o-1", label: "maya@example.com" })]),
  });
  try {
    const nameless = await signIn(h);
    h.advance(1000);
    const named = await signIn(h);
    assert.notEqual(named.id, nameless.id);
    assert.equal(await secretOf(h, String(nameless.handle)), OLD, "the older credential is kept as it was");
    const rows = out(await p.list(h.ctx, {})).providers as Json[];
    assert.deepEqual(
      rows.map((r) => [r.id, r.displayName, r.olderOf]),
      [
        [nameless.id, "Claude Code", named.id],
        [named.id, "Claude Code, maya@example.com", undefined],
      ],
    );
    for (const r of rows) assert.deepEqual(contractErrors("providers.list", "out", { providers: [r] }), []);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("four sign-ins saved before accounts had names list as one Claude Code with three older ones, the newest that works first, never 'Claude Code 4'", async () => {
  const h = harness();
  try {
    const folder = await mineFolder(h);
    const rows = [];
    for (const [i, name] of ["Claude Code", "Claude Code 2", "Claude Code 3", "Claude Code 4"].entries())
      rows.push(
        await seed(
          h,
          folder,
          "claude-code",
          name,
          { key: "setup_token", value: `sk-ant-oat01-legacy-${i}-0123456789` },
          1_000 + i,
          i === 3 ? "needs_sign_in" : "ok",
        ),
      ); // secret-scan: fake
    const listed = out(await p.list(h.ctx, {})).providers as Json[];
    const heads = listed.filter((r) => r.olderOf === undefined);
    assert.deepEqual(
      heads.map((r) => r.id),
      [rows[2]!.id],
      "one entry: the newest sign-in that works",
    );
    assert.deepEqual(
      listed.filter((r) => r.olderOf !== undefined).map((r) => [r.id, r.olderOf]),
      [
        [rows[0]!.id, rows[2]!.id],
        [rows[1]!.id, rows[2]!.id],
        [rows[3]!.id, rows[2]!.id],
      ],
    );
    assert.ok(
      listed.every((r) => r.displayName === "Claude Code"),
      "no counter in any name a person reads",
    );
    assert.equal(
      p.tidy(h.ctx).folded,
      0,
      "rows whose account cannot be read are never folded: every credential is kept",
    );
    assert.equal(live(h).length, 4);
  } finally {
    h.cleanup();
  }
});

test("Codex sign-ins of one account saved twice fold into one: the oldest row, handle and name keep it with the newest credential; the old handle still leads there; the extra item is in the Trash with a history line", async () => {
  const h = harness();
  try {
    const folder = await mineFolder(h);
    const older = await seed(
      h,
      folder,
      "codex",
      "Codex",
      { key: "credentials", value: codexFiles("acct-1", "old-access") },
      1_000,
    );
    const newer = await seed(
      h,
      folder,
      "codex",
      "Codex 2",
      { key: "credentials", value: codexFiles("acct-1", "new-access") },
      2_000,
    );
    const other = await seed(
      h,
      folder,
      "codex",
      "Codex 3",
      { key: "credentials", value: codexFiles("acct-team", "team-access") },
      3_000,
    );

    h.lock(MAYA);
    await p.list(h.ctx, {});
    assert.equal(p.tidy(h.ctx).folded, 0, "with the key locked the accounts are not read, so nothing is folded");
    h.unlock(MAYA);
    const before = out(await p.list(h.ctx, {})).providers as Json[];
    assert.deepEqual(
      before.map((r) => r.identity),
      ["maya@example.com", "maya@example.com", "maya@example.com"],
      "the files name the account",
    );
    assert.equal(before.find((r) => r.id === newer.id)?.olderOf, older.id, "listed as one entry until folded");

    h.actAs("service", "svc_host"); // the start hook
    assert.equal(p.tidy(h.ctx).folded, 1);
    assert.equal(p.tidy(h.ctx).folded, 0, "folding twice changes nothing");
    h.actAs("person", MAYA);

    const after = out(await p.list(h.ctx, {})).providers as Json[];
    assert.deepEqual(
      after.map((r) => r.id),
      [older.id, other.id],
      "the oldest row keeps the account; the other account is untouched",
    );
    const kept = after[0]!;
    assert.deepEqual([kept.handle, kept.itemName, kept.aliases], [older.handle, "Codex", [newer.handle]]);
    assert.equal(
      await secretOf(h, older.handle),
      codexFiles("acct-1", "new-access"),
      "the newest credential, under the oldest handle",
    );
    assert.equal(
      await secretOf(h, newer.handle),
      codexFiles("acct-1", "new-access"),
      "the folded handle leads to the same account",
    );
    h.actAs("agent", "agt_1");
    h.ctx.actingFor = MAYA;
    assert.equal(
      out(await u.use(h.ctx, { item: newer.handle, purpose: "engine account" })).handle,
      older.handle,
      "a turn that names the old handle uses the row that kept it",
    );
    h.actAs("person", MAYA);
    delete h.ctx.actingFor;
    const trashed = h.rows(`SELECT * FROM vault_meta WHERE id = ?`, older.itemId)[0]!;
    assert.notEqual(trashed["deleted_at"], null, "the older credential is in the Trash");
    assert.notEqual(trashed["handle"], older.handle, "and has stepped aside from the handle");
    assert.ok(
      h
        .rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, older.itemId)
        .some((r) => r["action"] === "deleted" && /took over/.test(String(r["detail"]))),
      "with a line in its history",
    );
    assert.deepEqual(
      h.named("provider.removed").map((e) => e.payload["providerId"]),
      [newer.id],
    );
    assert.equal(
      out(await v.itemRestore(h.ctx, { itemId: older.itemId })).item !== undefined,
      true,
      "and can be restored",
    );
  } finally {
    h.cleanup();
  }
});

test("signing in again to an account whose rows were folded refreshes the row that kept it", async () => {
  const h = harness();
  const who = { id: "chatgpt:acct:acct-1/user:u-1", label: "maya@example.com" };
  u.configureVault({
    sinks: {},
    signin: port([
      {
        state: "done",
        fields: [{ key: "credentials", value: codexFiles("acct-1", "fresh-access"), secret: true }],
        identity: who,
      },
    ]),
  });
  try {
    const folder = await mineFolder(h);
    const older = await seed(
      h,
      folder,
      "codex",
      "Codex",
      { key: "credentials", value: codexFiles("acct-1", "old-access") },
      1_000,
    );
    await seed(h, folder, "codex", "Codex 2", { key: "credentials", value: codexFiles("acct-1", "new-access") }, 2_000);
    const row = await signIn(h, "codex");
    assert.equal(
      row.id,
      older.id,
      "the sign-in found the account, folded its copies and refreshed the row that keeps it",
    );
    assert.equal(live(h).length, 1);
    assert.equal(await secretOf(h, older.handle), codexFiles("acct-1", "fresh-access"));
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("every event a sign-in emits while it refreshes and folds is one the capability declares (the host refuses any other, which once made signing in again fail)", async () => {
  const h = harness();
  const who = { id: "chatgpt:acct:acct-1/user:u-1", label: "maya@example.com" };
  u.configureVault({
    sinks: {},
    signin: port([
      {
        state: "done",
        fields: [{ key: "credentials", value: codexFiles("acct-1", "fresh-access"), secret: true }],
        identity: who,
      },
      {
        state: "done",
        fields: [{ key: "credentials", value: codexFiles("acct-2", "other-access"), secret: true }],
        identity: { id: "chatgpt:acct:acct-2/user:u-1", label: "maya@example.com" },
      },
    ]),
  });
  try {
    const folder = await mineFolder(h);
    await seed(h, folder, "codex", "Codex", { key: "credentials", value: codexFiles("acct-1", "old-access") }, 1_000);
    await seed(h, folder, "codex", "Codex 2", { key: "credentials", value: codexFiles("acct-1", "new-access") }, 2_000);
    const from = h.emitted.length;
    await signIn(h, "codex"); // folds the two copies, then refreshes the row that keeps the account
    await signIn(h, "codex"); // another account: a new row, renamed by its account
    const declared = new Set(
      registry.capabilities
        .filter((c) => c.name === "providers.subscription_complete")
        .flatMap((c) => (c as { emits?: string[] }).emits ?? []),
    );
    const sent = [...new Set(h.emitted.slice(from).map((e) => e.name))].sort();
    assert.deepEqual(
      sent.filter((e) => !declared.has(e)),
      [],
      `undeclared: ${sent.join(", ")}`,
    );
    assert.ok(
      sent.includes("vault.item_updated") && sent.includes("provider.removed"),
      "the refresh and the fold both happened",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("the sign-in on this computer (owner decision D2): Start with local answers no link, and Done saves it like any sign-in, in the person's own Mine item", async () => {
  const h = harness();
  const started: Array<{ local?: boolean }> = [];
  const files = codexFiles("acct-local", "local-access");
  const base = port([
    {
      state: "done",
      fields: [{ key: "credentials", value: files, secret: true }],
      identity: { id: "codex:acct-local", label: "maya@example.com" },
    },
  ]);
  u.configureVault({
    sinks: {},
    signin: {
      ...base,
      async start(p0: { id: string; local?: boolean }) {
        started.push({ ...(p0.local ? { local: true } : {}) });
        return base.start(p0);
      },
    },
  });
  try {
    const input = { providerKey: "codex", idempotencyKey: key(), local: true };
    assert.deepEqual(contractErrors("providers.subscription_start", "in", input), [], "local is part of the contract");
    const s = out(await p.subscriptionStart(h.ctx, input));
    assert.deepEqual(started, [{ local: true }]);
    assert.equal(s.url, undefined, "no link to open");
    assert.match(String(s.instruction), /sign-in on this computer/);
    const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(s.flowId) }));
    const provider = out(done.provider);
    assert.equal(provider.connection, "subscription");
    assert.equal(await secretOf(h, `${String(provider.handle)}.credentials`), files);
    assert.equal(h.everything().includes("local-access"), false, "no token in a row, event, call or log");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("without a host that can read this computer (a Team Space server), local is refused in plain words", async () => {
  const h = harness();
  u.configureVault({ sinks: {} });
  try {
    await assert.rejects(
      p.subscriptionStart(h.ctx, { providerKey: "codex", idempotencyKey: key(), local: true }),
      (e: unknown) => /Personal Space only/.test(`${(e as { message?: string })?.message ?? ""} ${JSON.stringify(e)}`),
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

/** The value of an item saved under an older key: its stored box no longer opens. */
function breakValue(h: Harness, itemId: string): void {
  const row = h.rows(`SELECT * FROM vault_secret`).find((r) => r["itemId"] === itemId)!;
  const box = JSON.parse(String(row["box"])) as { iv: string; ct: string; tag: string };
  box.ct = Buffer.from("not the sealed value").toString("base64");
  h.ctx.db.run(`UPDATE vault_secret SET "box" = ? WHERE "itemId" = ?`, JSON.stringify(box), itemId);
}

test("signing in again to an account whose saved item cannot be opened REPLACES it: same row, handle, name and history, new value under the current key, no delete first", async () => {
  const h = harness();
  const who = { id: "claude:acct:a-9/org:o-9", label: "maya@example.com" };
  const OLD = "sk-ant-oat01-old-key-0123456789",
    NEW = "sk-ant-oat01-fresh-sign-in-0123456789"; // secret-scan: fake
  u.configureVault({ sinks: {}, signin: port([claude(OLD, who), claude(NEW, who)]) });
  try {
    const one = await signIn(h);
    breakValue(h, String(one.itemId));
    await assert.rejects(
      () => secretOf(h, String(one.handle)),
      (e: { code?: string; message?: string }) =>
        e.code === "vault.item_unopenable" && /can't be opened on this device/.test(e.message ?? ""),
    );
    const two = await signIn(h);
    assert.deepEqual(
      [two.id, two.itemId, two.handle, two.itemName],
      [one.id, one.itemId, one.handle, one.itemName],
      "the same row, item, handle and name",
    );
    assert.equal(live(h, `SELECT * FROM vault_meta`).length, 1, "nothing was deleted or duplicated");
    assert.equal(await secretOf(h, String(two.handle)), NEW, "it opens now, under the current key");
    const history = h.rows(`SELECT * FROM vault_history`).filter((r) => r["itemId"] === String(one.itemId));
    assert.ok(history.length >= 2, "the history rows stay and the replacement adds one");
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("an account the engine found unopenable is marked in the Vault list: Can't be opened, sign in again; signing in again clears the mark", async () => {
  const h = harness();
  const who = { id: "claude:acct:a-8/org:o-8", label: "maya@example.com" };
  u.configureVault({
    sinks: {},
    signin: port([claude("sk-ant-oat01-a-0123456789", who), claude("sk-ant-oat01-b-0123456789", who)]),
  }); // secret-scan: fake
  try {
    const one = await signIn(h);
    const marked = out(p.markSigninNeeded(h.ctx, { handle: String(one.handle), why: "unopenable" }));
    assert.equal(marked.marked, true);
    const row = (out(await p.list(h.ctx, {})).providers as Json[]).find((r) => r.id === one.id)!;
    assert.deepEqual([row.state, row.unopenable], ["needs_sign_in", true]);
    assert.deepEqual(contractErrors("providers.list", "out", { providers: [row] }), []);
    await signIn(h);
    const after = (out(await p.list(h.ctx, {})).providers as Json[]).find((r) => r.id === one.id)!;
    assert.deepEqual([after.state, after.unopenable], ["ok", undefined]);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("a provider that could not be asked just now keeps the sign-in: the same code is tried again, on the same flow", async () => {
  const h = harness();
  const steps = [{ state: "failed", message: "The provider could not be reached. Try again.", again: true }, claude("sk-ant-oat01-a-0123456789")];
  let started = "";
  u.configureVault({
    sinks: {},
    signin: {
      has: () => true,
      active: (id: string) => id === started,
      start: async ({ id }: { id: string }) => ((started = id), { url: "https://claude.ai/oauth/authorize?state=s", needsCode: true, expiresInSec: 900 }),
      step: async () => steps.shift()!,
      cancel: () => void (started = ""),
    } as never,
  });
  const flow = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
  const again = () => p.subscriptionComplete(h.ctx, { flowId: String(flow.flowId), code: "CODE#STATE" });
  await assert.rejects(again(), (e: { error?: { code?: string } }) => e.error?.code === "provider.network");
  assert.ok(out(out(await again()).provider).id);
});

test("a Claude setup token pasted where an API key goes is signed in as the person's own account, not kept as a key", async () => {
  const token = "sk-ant-oat01-pasted-in-a-key-box-0123456789"; // secret-scan: fake
  const h = harness();
  u.configureVault({ sinks: {}, signin: port([claude(token)]) });
  try {
  const got = out(await p.add(h.ctx, { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey: `  ${token.slice(0, 30)}\n${token.slice(30)} `, idempotencyKey: key() }));
  assert.deepEqual(contractErrors("providers.add", "out", got), []);
  const row = out(got.provider);
  assert.deepEqual([row.providerKey, row.connection, row.scope], ["claude-code", "subscription", "mine"]);
  assert.equal(await secretOf(h, String(row.handle)), token);
  assert.equal(live(h).length, 1);
  const declared = registry.capabilities.find((c) => c.name === "providers.add")!.emits;
  for (const e of h.emitted) assert.ok((declared as readonly string[] | undefined)?.includes(e.name), e.name);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("a Claude setup token is never made everyone's key", async () => {
  const token = "sk-ant-oat01-offered-to-all-0123456789"; // secret-scan: fake
  const h = harness();
  u.configureVault({ sinks: {}, signin: port([claude(token)]) });
  try {
  await assert.rejects(
    async () => p.add(h.ctx, { providerKey: "anthropic", connection: "api_key", scope: "shared", apiKey: token, idempotencyKey: key() }),
    /your own account/,
  );
  await assert.rejects(async () => sk.set(h.ctx, { providerKey: "anthropic", apiKey: token, idempotencyKey: key() }), /your own account/);
  assert.equal(live(h).length, 0);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("an API key pasted where Claude's sign-in code goes is added as a key", async () => {
  const api = "sk-ant-api03-pasted-in-the-code-box-0123456789"; // secret-scan: fake
  const h = harness();
  u.configureVault({ sinks: {}, signin: port([{ state: "done", fields: [] }]) });
  try {
  const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
  const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: api }));
  assert.deepEqual(contractErrors("providers.subscription_complete", "out", done), []);
  const row = out(done.provider);
  assert.deepEqual([row.providerKey, row.connection, row.scope], ["anthropic", "api_key", "mine"]);
  assert.equal(await secretOf(h, String(row.handle)), api);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("an API key sent twice from the sign-in code box makes one account", async () => {
  const api = "sk-ant-api03-sent-twice-from-the-code-box-0123456789"; // secret-scan: fake
  const h = harness();
  u.configureVault({ sinks: {}, signin: port([{ state: "done", fields: [] }]) });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const send = async () => out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: api }));
    // a double press, then a retry
    const [a, b] = await Promise.all([send(), send()]);
    const c = await send();
    assert.deepEqual([out(b.provider).id, out(c.provider).id], [out(a.provider).id, out(a.provider).id]);
    const list = out(await p.list(h.ctx, {})).providers as { providerKey: string }[];
    assert.equal(list.filter((r) => r.providerKey === "anthropic").length, 1);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

test("a different API key in a code box that already saved one is refused, not reported as saved", async () => {
  const first = "sk-ant-api03-first-key-in-the-code-box-0123456789"; // secret-scan: fake
  const second = "sk-ant-api03-second-key-in-the-code-box-012345678"; // secret-scan: fake
  const h = harness();
  u.configureVault({ sinks: {}, signin: port([{ state: "done", fields: [] }]) });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const send = (code: string) => p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code });
    // at once, then afterwards
    const [one, other] = await Promise.allSettled([send(first), send(second)]);
    assert.deepEqual([one.status, other.status], ["fulfilled", "rejected"]);
    await assert.rejects(send(second), /already saved a key/);
    const list = out(await p.list(h.ctx, {})).providers as { providerKey: string }[];
    assert.equal(list.filter((r) => r.providerKey === "anthropic").length, 1);
  } finally {
    u.configureVault({ sinks: {} });
  }
});

// Claude signed in on the server by Claude Code itself (ticket 732): the item holds only a marker; the files are Claude Code`s own, one folder a person.
const server = (who?: { id: string; label?: string }, ends?: number): Step => ({
  state: "done",
  ...(ends !== undefined ? { ends } : {}),
  fields: [{ key: "server_signin", value: "claude-on-server", secret: false }],
  ...(who ? { identity: who } : {}),
});
const ENDS = 1_830_000_000_000;
const keysOf = (h: Harness, providerId: string): string[] => {
  const itemId = String(h.rows(`SELECT * FROM vault_provider WHERE "id" = ?`, providerId)[0]!["itemId"]);
  const row = h.rows(`SELECT * FROM vault_meta WHERE "id" = ?`, itemId)[0]!;
  return (JSON.parse(String(row["fieldKeys"])) as string[]).sort();
};
const signedOut: string[] = [];
const serverPort = (script: Step[]) => ({
  ...port(script),
  async signOut(person: string) {
    signedOut.push(person);
  },
});

test("signing in on the server refreshes the same account and keeps the saved token, so nobody is signed out", async () => {
  const h = harness();
  const TOKEN = "sk-ant-oat01-saved-before-0123456789"; // secret-scan: fake
  u.configureVault({
    sinks: {},
    signin: serverPort([
      claude(TOKEN, { id: "claude:acct:a-1/org:o-1", label: "maya@example.com" }),
      server({ id: "claude:acct:maya@example.com/org:o-1", label: "maya@example.com" }, ENDS),
      claude(TOKEN, { id: "claude:acct:a-1/org:o-1", label: "maya@example.com" }),
    ]),
  });
  try {
    const before = await signIn(h);
    h.advance(1000);
    const after = await signIn(h);
    assert.equal(after.id, before.id, "one row for one account, though the two ways name it differently");
    assert.equal(after.state, "ok");
    assert.equal(after.signInEndsAt, ENDS, "the screen is told when to ask for a new sign-in");
    assert.deepEqual(keysOf(h, String(after.id)), ["server_signin", "setup_token"]);
    assert.equal(await secretOf(h, String(before.handle)), TOKEN, "the old handle still fills");
    h.advance(1000);
    const pasted = await signIn(h);
    assert.equal(pasted.id, before.id);
    assert.equal("signInEndsAt" in pasted, false, "a saved token has no end date of the server sign-in");
    assert.deepEqual(keysOf(h, String(pasted.id)), ["setup_token"], "a token saved later is the sign-in again");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("an account that has only the server sign-in reads as signed in; one folder a person, so a second account takes the sign-in from the first", async () => {
  const h = harness();
  u.configureVault({
    sinks: {},
    signin: serverPort([
      server({ id: "claude:acct:maya@example.com", label: "maya@example.com" }),
      server({ id: "claude:acct:work@example.com", label: "work@example.com" }),
    ]),
  });
  try {
    const first = await signIn(h);
    assert.equal(first.state, "ok");
    h.advance(1000);
    const second = await signIn(h);
    assert.notEqual(second.id, first.id);
    const rows = out(await p.list(h.ctx, {})).providers as Json[];
    assert.equal(rows.find((r) => r.id === second.id)!.state, "ok");
    assert.equal(rows.find((r) => r.id === first.id)!.state, "needs_sign_in");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("removing a server sign-in signs Claude Code out on the server", async () => {
  const h = harness();
  u.configureVault({ sinks: {}, signin: serverPort([server()]) });
  try {
    const made = await signIn(h);
    signedOut.length = 0;
    await p.remove(h.ctx, { providerId: String(made.id) });
    assert.deepEqual(signedOut, [MAYA]);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a person who is removed from the Space is signed out on the server", async () => {
  const h = harness();
  u.configureVault({ sinks: {}, signin: serverPort([]) });
  try {
    signedOut.length = 0;
    await consumers["vault.signin_person_left"]!.run(h.ctx as never, { payload: { personId: "per_gone" } } as never);
    assert.deepEqual(signedOut, ["per_gone"]);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});
