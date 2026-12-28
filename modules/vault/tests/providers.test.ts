// AI providers (P-L7_10 follow-up; spec 2.17, 4.14): the engine finds accounts through providers.list, so a key or sign-in added here is what a turn runs on. A Mine account is its owner's alone, a Shared one
// is visible to people with Use, a subscription is Mine and linked when the person's computer has saved it, and providers.test reaches the provider only through the host.
// @reads /modules/vault/handlers/providers.ts
// @reads /modules/vault/migrations/0003_providers.sql
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as u from "../handlers/use.ts";
import * as p from "../handlers/providers.ts";
import { MAYA, ROB, SECRET, contractErrors, harness, refusedWith } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import type { VaultCtx } from "../projections.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `p-${++seq}`;
const sharedFolder = async (h: Harness): Promise<string> =>
  String(
    out(out(await v.foldersCreate(h.ctx, { name: `shared ${key()}`, scope: "shared", idempotencyKey: key() })).folder)
      .id,
  );

test("the catalog names every engine driver and each connection it takes", async () => {
  const h = harness();
  const c = out(await p.catalog(h.ctx, {})).providers as Json[];
  assert.deepEqual(contractErrors("providers.catalog", "out", { providers: c }), []);
  for (const k of [
    "claude-code",
    "codex",
    "grok",
    "anthropic",
    "openai",
    "openrouter",
    "google",
    "xai",
    "opencode-go",
    "local",
  ])
    assert.ok(
      c.some((x) => x.key === k),
      k,
    );
  h.cleanup();
});

test("Codex takes an OpenAI API key as well as the ChatGPT sign-in; the key is sealed and the account runs on the codex engine", async () => {
  const h = harness();
  const c = out(await p.catalog(h.ctx, {})).providers as Json[];
  assert.deepEqual((c.find((x) => x.key === "codex") as Json).connections, ["subscription", "api_key"]);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "codex",
        connection: "api_key",
        scope: "mine",
        apiKey: SECRET,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.deepEqual(contractErrors("providers.add", "out", { provider: row }), []);
  assert.deepEqual([row.providerKey, row.connection, row.engine, row.state], ["codex", "api_key", "codex", "ok"]);
  assert.ok(!h.everything().includes(SECRET), "the key is sealed in the item, nowhere else");
  h.cleanup();
});

test("a Shared API key is added, listed with its handle, visible to people with Use, and the key is in no row", async () => {
  const h = harness();
  const folder = await sharedFolder(h);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "shared",
        apiKey: SECRET,
        folderId: folder,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.deepEqual(contractErrors("providers.add", "out", { provider: row }), []);
  assert.deepEqual(
    [row.providerKey, row.connection, row.scope, row.engine, row.spaceMayUse, row.state, row.handle, row.via],
    ["anthropic", "api_key", "shared", "anthropic", true, "ok", "#Anthropic", "API key, shared"],
  );
  const listed = out(await p.list(h.ctx, {}));
  assert.deepEqual(contractErrors("providers.list", "out", listed), []);
  assert.equal((listed.providers as Json[]).length, 1);
  assert.deepEqual(
    h.named("provider.added").map((e) => e.payload),
    [{ providerId: row.id, providerKey: "anthropic", connection: "api_key", scope: "shared" }],
  );
  assert.ok(!h.everything().includes(SECRET), "the key is sealed in the item, nowhere else");
  h.actAs("person", ROB);
  assert.deepEqual(out(await p.list(h.ctx, {})).providers, [], "no Use on the item, no account");
  h.grant(ROB, String(row.itemId), "use");
  assert.equal((out(await p.list(h.ctx, {})).providers as Json[]).length, 1);
  assert.equal(
    await refusedWith(p.remove(h.ctx, { providerId: String(row.id) })),
    "validation.not_found",
    "Use does not let someone remove it",
  );
  h.cleanup();
});

test("a Mine key lives in the person's own AI providers folder and no one else lists it; acting for the person finds it", async () => {
  const h = harness();
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "openai",
        connection: "api_key",
        scope: "mine",
        apiKey: SECRET,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.deepEqual([row.scope, row.spaceMayUse, row.via], ["mine", false, "API key, yours"]);
  const again = out(
    out(
      await p.add(h.ctx, {
        providerKey: "openai",
        connection: "api_key",
        scope: "mine",
        apiKey: `${SECRET}-2`,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.notEqual(again.itemId, row.itemId, "a second key is a second account");
  assert.equal((out(await p.list(h.ctx, {})).providers as Json[]).length, 2);
  h.actAs("person", ROB);
  assert.deepEqual(out(await p.list(h.ctx, {})).providers, []);
  h.actAs("agent", "agt_intake01");
  Object.assign(h.ctx, { actingFor: MAYA });
  assert.equal(
    (out(await p.list(h.ctx, {})).providers as Json[]).length,
    2,
    "an agent acting for Maya sees Maya's accounts",
  );
  h.cleanup();
});

test("add refuses what cannot work: an unknown provider, a wrong connection, no key, no address (a Shared key with no folder now goes in AI accounts: test/vault.space-shared-provider.live.test.ts)", async () => {
  const h = harness();
  const base = { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey: SECRET, idempotencyKey: "x" };
  assert.equal(await refusedWith(p.add(h.ctx, { ...base, providerKey: "nope" })), "validation.bad_input");
  assert.equal(
    await refusedWith(p.add(h.ctx, { ...base, providerKey: "claude-code" })),
    "validation.bad_input",
    "a subscription is connected with Sign in",
  );
  assert.equal(await refusedWith(p.add(h.ctx, { ...base, apiKey: "  " })), "validation.bad_input");
  assert.equal(
    await refusedWith(
      p.add(h.ctx, { providerKey: "local", connection: "local_model", scope: "mine", idempotencyKey: "x" }),
    ),
    "validation.bad_input",
  );
  h.cleanup();
});

test("providers.test reaches the provider only through the host, shows the models, and marks the account failing when it is refused", async () => {
  const h = harness();
  const folder = await sharedFolder(h);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "shared",
        apiKey: SECRET,
        folderId: folder,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  u.configureVault(null);
  const no = out(await p.test(h.ctx, { providerId: String(row.id) }));
  assert.deepEqual([no.ok, no.models], [false, []], "no host probe: it says so");
  const seen: unknown[] = [];
  let answer = { ok: true, models: ["claude-sonnet-5-5"] } as {
    ok: boolean;
    models: string[];
    detail?: string;
    refused?: boolean;
  };
  u.configureVault({
    sinks: {},
    probe: async (q) => {
      seen.push(q);
      return answer;
    },
  });
  const good = out(await p.test(h.ctx, { providerId: String(row.id) }));
  assert.deepEqual(contractErrors("providers.test", "out", good), []);
  assert.deepEqual([good.ok, good.models], [true, ["claude-sonnet-5-5"]]);
  assert.deepEqual(seen, [
    { providerKey: "anthropic", connection: "api_key", caller: MAYA, apiKey: SECRET, engine: "anthropic" },
  ]);
  // a vendor it cannot reach (no network, a timeout, a 5xx) says nothing about the key: "couldn't check", and the account stays usable
  const stateNow = async (): Promise<unknown> => out((out(await p.list(h.ctx, {})).providers as Json[])[0]).state;
  answer = { ok: false, models: [], detail: "The provider could not be reached." };
  const unchecked = out(await p.test(h.ctx, { providerId: String(row.id) }));
  assert.deepEqual(contractErrors("providers.test", "out", unchecked), []);
  assert.equal(unchecked.ok, false);
  assert.match(String(unchecked.detail), /^Couldn't check: The provider could not be reached\.$/);
  assert.equal(await stateNow(), "ok");
  answer = { ok: false, models: [], detail: "The provider answered 503." };
  assert.equal(out(await p.test(h.ctx, { providerId: String(row.id) })).ok, false);
  assert.equal(await stateNow(), "ok", "a 5xx is not a refusal");
  u.configureVault({
    sinks: {},
    probe: async () => {
      throw new Error("socket hang up");
    },
  });
  assert.equal(out(await p.test(h.ctx, { providerId: String(row.id) })).ok, false);
  assert.equal(await stateNow(), "ok", "a probe that throws is not a refusal");
  u.configureVault({
    sinks: {},
    probe: async (q) => {
      seen.push(q);
      return answer;
    },
  });
  // only the vendor refusing the key (401 or 403) marks it failing, and a later miss to reach it leaves it failing
  answer = { ok: false, models: [], detail: "The provider did not accept this key.", refused: true };
  assert.equal(out(await p.test(h.ctx, { providerId: String(row.id) })).ok, false);
  assert.equal(await stateNow(), "failing");
  answer = { ok: false, models: [], detail: "The provider could not be reached." };
  await p.test(h.ctx, { providerId: String(row.id) });
  assert.equal(await stateNow(), "failing");
  assert.ok(!h.everything().includes(SECRET));
  u.configureVault(null);
  h.cleanup();
});

test("a local model is added by address and tested with it", async () => {
  const h = harness();
  const folder = await sharedFolder(h);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "local",
        connection: "local_model",
        scope: "shared",
        address: "http://localhost:11434",
        folderId: folder,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.equal(row.via, "Local model");
  const seen: unknown[] = [];
  u.configureVault({
    sinks: {},
    probe: async (q) => {
      seen.push(q);
      return { ok: true, models: ["llama3"] };
    },
  });
  assert.equal(out(await p.test(h.ctx, { providerId: String(row.id) })).ok, true);
  assert.deepEqual(seen, [
    {
      providerKey: "local",
      connection: "local_model",
      caller: MAYA,
      address: "http://localhost:11434",
      engine: "local",
    },
  ]);
  u.configureVault(null);
  h.cleanup();
});

test("set_space_use lets the owner of a Mine account offer it to the Space, and remove deletes the item with the account", async () => {
  const h = harness();
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "xai",
        connection: "api_key",
        scope: "mine",
        apiKey: SECRET,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  const on = out(out(await p.setSpaceUse(h.ctx, { providerId: String(row.id), allow: true })).provider);
  assert.deepEqual([on.spaceMayUse, on.scope], [true, "shared"], "offered: the key is everyone's");
  const off = out(out(await p.setSpaceUse(h.ctx, { providerId: String(row.id), allow: false })).provider);
  assert.deepEqual([off.spaceMayUse, off.scope], [false, "mine"], "taken back: the key is Mine again");
  h.actAs("person", ROB);
  assert.equal(
    await refusedWith(p.setSpaceUse(h.ctx, { providerId: String(row.id), allow: true })),
    "validation.not_found",
    "someone else's Mine account does not exist for them",
  );
  h.actAs("person", MAYA);
  assert.deepEqual(await p.remove(h.ctx, { providerId: String(row.id) }), { ok: true });
  assert.deepEqual(out(await p.list(h.ctx, {})).providers, []);
  assert.equal(
    h.rows(`SELECT * FROM vault_meta WHERE id = ?`, String(row.itemId))[0]?.deleted_at !== null,
    true,
    "the item is in the trash",
  );
  h.cleanup();
});

test("a subscription sign-in: start gives a flow, complete waits for the computer to save the credential, then links the Mine item", async () => {
  const h = harness();
  const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
  assert.deepEqual(contractErrors("providers.subscription_start", "out", started), []);
  assert.match(String(started.instruction), /Sign in with Claude/);
  assert.equal(
    await refusedWith(p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })),
    "validation.precondition_failed",
    "nothing saved yet",
  );
  h.advance(1000);
  const mine = String(
    out(out(await v.foldersCreate(h.ctx, { name: "Mine keys", scope: "mine", idempotencyKey: key() })).folder).id,
  );
  await v.itemPut(h.ctx, {
    folderId: mine,
    name: "Claude Code sign-in",
    kind: "ai_subscription",
    fields: [{ key: "credentials", value: SECRET }],
    idempotencyKey: key(),
  } as Parameters<typeof v.itemPut>[1]);
  const row = out(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })).provider);
  assert.deepEqual(contractErrors("providers.subscription_complete", "out", { provider: row }), []);
  assert.deepEqual(
    [row.connection, row.scope, row.engine, row.via, row.providerKey],
    ["subscription", "mine", "claude-code", "Subscription, yours", "claude-code"],
  );
  assert.equal(
    out(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })).provider).id,
    row.id,
    "pressing Done twice is one account",
  );
  const tested = out(await p.test(h.ctx, { providerId: String(row.id) }));
  assert.deepEqual([tested.ok, (tested.models as string[]).length > 0], [true, true]);
  h.actAs("person", ROB);
  assert.equal(
    await refusedWith(p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })),
    "validation.not_found",
    "not their flow",
  );
  assert.equal(
    await refusedWith(p.subscriptionStart(h.ctx, { providerKey: "anthropic", idempotencyKey: key() })),
    "validation.bad_input",
  );
  assert.ok(!h.everything().includes(SECRET));
  h.cleanup();
});

test("the provider list shows this month's tokens on the account, from the turns the engine metered on its item", async () => {
  const h = harness();
  const folder = await sharedFolder(h);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "shared",
        apiKey: SECRET,
        folderId: folder,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  assert.equal(out(row.usage).tokens, 0, "nothing metered yet");
  h.setUsage("agent", String(row.itemId), [
    { key: "agt_a", turns: 2, tokensIn: 1000, tokensOut: 40 },
    { key: "agt_b", turns: 1, tokensIn: 200, tokensOut: 10 },
  ]);
  const listed = (out(await p.list(h.ctx, {})).providers as Json[])[0]!;
  assert.equal(out(listed.usage).tokens, 1250);
  assert.deepEqual(contractErrors("providers.list", "out", { providers: [listed] }), []);
});

// ---- direct sign-in: the server starts the provider's own sign-in and the credential goes straight into the person's Mine folder

function fakeSignin(
  script: Array<
    | { state: "waiting" }
    | { state: "done"; fields: { key: string; value: string; secret: boolean }[] }
    | { state: "failed"; message: string }
  >,
  failStart?: string,
): { port: u.SigninPort; seen: { codes: (string | undefined)[]; people: string[] } } {
  const seen = { codes: [] as (string | undefined)[], people: [] as string[] };
  const live = new Set<string>();
  const finished = new Map<string, { state: "done"; fields: { key: string; value: string; secret: boolean }[] }>();
  return {
    seen,
    port: {
      has: (k) => k === "claude-code" || k === "codex",
      active: (id) => live.has(id),
      async start({ id, provider, person }) {
        if (failStart && provider === "codex") throw new Error(failStart);
        live.add(id);
        seen.people.push(person);
        return provider === "codex"
          ? { url: "https://auth.openai.com/codex/device", userCode: "ABCD-1234", needsCode: false, expiresInSec: 900 }
          : { url: "https://claude.ai/oauth/authorize?state=s", needsCode: true, expiresInSec: 900 };
      },
      // like the host: a finished flow keeps its answer until the module saves it and lets go (cancel); a failed one is gone
      async step({ id, code }) {
        const held = finished.get(id);
        if (held) return held;
        seen.codes.push(code);
        const next = script.shift() ?? { state: "waiting" as const };
        if (next.state === "failed") live.delete(id);
        if (next.state === "done") finished.set(id, next);
        return next;
      },
      cancel: (id) => {
        live.delete(id);
        finished.delete(id);
      },
    },
  };
}

test("sign in with Claude: start answers the link and says a code comes back, complete takes it, and the token is saved as a Mine ai_subscription item that no answer carries", async () => {
  const h = harness();
  const TOKEN = "sk-ant-oat01-direct-login-TOKEN-0123456789"; // secret-scan: fake
  const { port, seen } = fakeSignin([
    { state: "waiting" },
    { state: "done", fields: [{ key: "setup_token", value: TOKEN, secret: true }] },
  ]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    assert.deepEqual(contractErrors("providers.subscription_start", "out", started), []);
    assert.deepEqual(
      [started.url, started.needsCode, started.userCode],
      ["https://claude.ai/oauth/authorize?state=s", true, undefined],
    );
    assert.match(String(started.instruction), /paste the code Claude Code shows/);
    const waiting = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) }));
    assert.deepEqual(waiting, { waiting: true });
    assert.deepEqual(contractErrors("providers.subscription_complete", "out", waiting), []);
    const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" }));
    assert.deepEqual(contractErrors("providers.subscription_complete", "out", done), []);
    const row = out(done.provider);
    assert.deepEqual(
      [row.connection, row.scope, row.providerKey, row.state],
      ["subscription", "mine", "claude-code", "ok"],
    );
    assert.deepEqual(seen.codes, [undefined, "CODE#STATE"]);
    const item = h.rows(`SELECT * FROM vault_meta WHERE id = ?`, String(row.itemId))[0]!;
    assert.equal(item["kind"], "ai_subscription");
    assert.equal(
      h.everything().includes(TOKEN),
      false,
      "the token is sealed in the item and in no answer, event or row",
    );
    assert.equal(JSON.stringify([started, waiting, done]).includes(TOKEN), false);
    assert.equal(
      out(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })).provider).id,
      row.id,
      "Done twice is one account",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a locked vault key is asked for before the pasted code goes to the provider, so the code still works once the person unlocks", async () => {
  const h = harness();
  const TOKEN = "sk-ant-oat01-locked-then-open-TOKEN-0123456789"; // secret-scan: fake
  const { port, seen } = fakeSignin([{ state: "done", fields: [{ key: "setup_token", value: TOKEN, secret: true }] }]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    h.lock(MAYA);
    const locked = await p
      .subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" })
      .catch((e: unknown) => e as { error?: { code?: string; details?: { reason?: string } } });
    assert.deepEqual([locked.error?.code, locked.error?.details?.reason], ["auth.unauthenticated", "vault_locked"]);
    assert.deepEqual(seen.codes, [], "the code was not spent while the key was locked");
    assert.equal(port.active(String(started.flowId)), true, "the sign-in is still open");
    h.unlock(MAYA);
    const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" }));
    assert.deepEqual([out(done.provider).providerKey, out(done.provider).scope], ["claude-code", "mine"]);
    assert.deepEqual(seen.codes, ["CODE#STATE"], "the provider was asked once");
    assert.equal(port.active(String(started.flowId)), false, "saved, so the host let go of it");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a sign-in that finished but could not be saved is saved on the next Finish without asking the provider again", async () => {
  const h = harness();
  const TOKEN = "sk-ant-oat01-save-retry-TOKEN-0123456789"; // secret-scan: fake
  const { port, seen } = fakeSignin([{ state: "done", fields: [{ key: "setup_token", value: TOKEN, secret: true }] }]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    // the provider finishes, then the save fails (the key locks between the check and the save)
    const step = port.step.bind(port);
    port.step = async (a) => {
      const r = await step(a);
      h.lock(MAYA);
      return r;
    };
    assert.equal(
      await refusedWith(p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" })),
      "auth.unauthenticated",
    );
    port.step = step;
    h.unlock(MAYA);
    assert.equal(port.active(String(started.flowId)), true, "the finished sign-in is held for the retry");
    const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" }));
    assert.equal(out(done.provider).providerKey, "claude-code");
    assert.deepEqual(seen.codes, ["CODE#STATE"], "the code went to the provider once");
    assert.equal(h.everything().includes(TOKEN), false);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("sign in with ChatGPT: the code to type comes back with the link, and the person is waited for until they approve", async () => {
  const h = harness();
  const { port } = fakeSignin([
    { state: "waiting" },
    { state: "waiting" },
    { state: "done", fields: [{ key: "credentials", value: '{".codex/auth.json":"{}"}', secret: true }] },
  ]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "codex", idempotencyKey: key() }));
    assert.deepEqual(
      [started.url, started.userCode, started.needsCode],
      ["https://auth.openai.com/codex/device", "ABCD-1234", false],
    );
    assert.match(String(started.instruction), /enter the code ABCD-1234/);
    assert.deepEqual(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })), { waiting: true });
    assert.deepEqual(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })), { waiting: true });
    assert.equal(
      out(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })).provider).providerKey,
      "codex",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a sign-in the provider refuses is an error with its words, and nothing is saved; a sign-in that cannot start leaves no flow", async () => {
  const h = harness();
  const { port } = fakeSignin(
    [{ state: "failed", message: "Claude did not accept that code. It may have expired. Start again." }],
    "ChatGPT has not turned on device sign-in for this account type.",
  );
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const failed = await p
      .subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "x" })
      .catch((e: unknown) => e as { error?: { code?: string; message?: string } });
    assert.equal((failed as { error: { code: string } }).error.code, "provider.auth_failed");
    assert.match(String((failed as { error: { message: string } }).error.message), /did not accept that code/);
    assert.deepEqual(out(await p.list(h.ctx, {})).providers, []);
    assert.equal(
      await refusedWith(p.subscriptionStart(h.ctx, { providerKey: "codex", idempotencyKey: key() })),
      "validation.bad_input",
    );
    assert.equal(h.rows(`SELECT * FROM vault_provider_flow`).length, 1, "the sign-in that could not start left no row");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("an agent cannot start or finish a sign-in, and another person cannot finish yours", async () => {
  const h = harness();
  const { port } = fakeSignin([]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    h.actAs("agent", MAYA);
    assert.equal(
      await refusedWith(p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() })),
      "validation.bad_input",
    );
    assert.equal(
      await refusedWith(p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "x" })),
      "validation.bad_input",
    );
    h.actAs("person", ROB);
    assert.equal(
      await refusedWith(p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "x" })),
      "validation.not_found",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("the person's client saved the sign-in in Mine while the flow was still open: Done with no code links it and answers the provider, and the open flow is dropped", async () => {
  const h = harness();
  const { port, seen } = fakeSignin([]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const mine = String(
      out(out(await v.foldersCreate(h.ctx, { name: "Mine keys", scope: "mine", idempotencyKey: key() })).folder).id,
    );
    await v.itemPut(h.ctx, {
      folderId: mine,
      name: "Claude Code sign-in",
      kind: "ai_subscription",
      fields: [{ key: "setup_token", value: SECRET, secret: true }],
      idempotencyKey: key(),
    } as Parameters<typeof v.itemPut>[1]);
    assert.equal(port.active(String(started.flowId)), true, "the flow is still open");
    const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) }));
    assert.deepEqual(contractErrors("providers.subscription_complete", "out", done), []);
    assert.equal(out(done.provider).providerKey, "claude-code");
    assert.equal(port.active(String(started.flowId)), false, "the open flow was dropped");
    assert.deepEqual(seen.codes, [], "the provider was not asked for a step");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("signing in again to an account the person already has refreshes that item and keeps its provider: no 'Claude Code 2' beside it", async () => {
  const h = harness();
  // secret-scan: fake
  const OLD = "sk-ant-oat01-first-TOKEN-0123456789",
    NEW = "sk-ant-oat01-second-TOKEN-0123456789"; // secret-scan: fake
  const { port } = fakeSignin([
    { state: "done", fields: [{ key: "setup_token", value: OLD, secret: true }] },
    { state: "done", fields: [{ key: "setup_token", value: NEW, secret: true }] },
  ]);
  u.configureVault({ sinks: {}, signin: port });
  try {
    const first = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const one = out(out(await p.subscriptionComplete(h.ctx, { flowId: String(first.flowId), code: "A#B" })).provider);
    const second = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const two = out(out(await p.subscriptionComplete(h.ctx, { flowId: String(second.flowId), code: "C#D" })).provider);
    assert.equal(two.id, one.id, "the same provider");
    assert.equal(two.itemId, one.itemId, "the same item");
    assert.equal(
      h.rows(`SELECT * FROM vault_meta`).filter((r) => r["kind"] === "ai_subscription" && r["deleted_at"] == null)
        .length,
      1,
      "one item, not two",
    );
    assert.equal(h.rows(`SELECT * FROM vault_provider`).length, 1);
    assert.equal(
      h.everything().includes(NEW) || h.everything().includes(OLD),
      false,
      "no token in a row, event or answer",
    );
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("providers.own_people counts the people on their own sign-ins and carries no account name or value", async () => {
  const h = harness();
  await p.add(h.ctx, {
    providerKey: "openai",
    connection: "api_key",
    scope: "mine",
    apiKey: SECRET,
    idempotencyKey: key(),
  });
  await p.add(h.ctx, {
    providerKey: "anthropic",
    connection: "api_key",
    scope: "mine",
    apiKey: `${SECRET}-2`,
    idempotencyKey: key(),
  });
  h.actAs("person", ROB);
  await p.add(h.ctx, {
    providerKey: "openai",
    connection: "api_key",
    scope: "mine",
    apiKey: `${SECRET}-3`,
    idempotencyKey: key(),
  });
  const got = out(await p.ownPeople(h.ctx, {}));
  assert.deepEqual(contractErrors("providers.own_people", "out", got), []);
  const people = got.people as { personId: string; accounts: number }[];
  assert.deepEqual(
    people.map((x) => x.accounts),
    [2, 1],
  );
  assert.equal(people[1]!.personId, ROB);
  assert.ok(
    !JSON.stringify(got).includes(SECRET) && !JSON.stringify(got).includes("openai"),
    "no value, no provider name",
  );
  h.cleanup();
});

test("a subscription account whose item holds neither credentials nor setup_token reads needs sign in, so Settings offers Sign in again; one that holds either reads ok", async () => {
  const h = harness();
  const { port } = fakeSignin([
    { state: "done", fields: [{ key: "setup_token", value: "sk-ant-oat01-x-0123456789", secret: true }] },
  ]); // secret-scan: fake
  u.configureVault({ sinks: {}, signin: port });
  try {
    const started = out(await p.subscriptionStart(h.ctx, { providerKey: "claude-code", idempotencyKey: key() }));
    const row = out(out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId) })).provider);
    assert.equal(row.state, "ok");
    assert.equal(out((out(await p.list(h.ctx, {})).providers as unknown[])[0]).state, "ok", "setup_token is enough");
    h.ctx.db.run(`UPDATE vault_meta SET "fieldKeys" = ? WHERE id = ?`, '["note"]', String(row.itemId));
    assert.equal(
      out((out(await p.list(h.ctx, {})).providers as unknown[])[0]).state,
      "needs_sign_in",
      "nothing to sign in with",
    );
    h.ctx.db.run(`UPDATE vault_meta SET "fieldKeys" = ? WHERE id = ?`, '["credentials"]', String(row.itemId));
    assert.equal(out((out(await p.list(h.ctx, {})).providers as unknown[])[0]).state, "ok", "credentials is enough");
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a key is checked with the provider before it is saved or called connected: refused says why and saves nothing, unreachable saves nothing, accepted is saved (rc.22 client walk)", async () => {
  const h = harness();
  const seen: unknown[] = [];
  let answer = { ok: false, models: [], detail: "invalid x-api-key", refused: true } as {
    ok: boolean;
    models: string[];
    detail?: string;
    refused?: boolean;
  };
  u.configureVault({
    sinks: {},
    probe: async (q) => {
      seen.push(q);
      return answer;
    },
  });
  const listed = async (): Promise<number> => (out(await p.list(h.ctx, {})).providers as Json[]).length;
  try {
    // refused: the provider's reason, no account, no item, and the key is in no row
    const refused = await p
      .add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "mine",
        apiKey: "sk-ant-api03-invalidinvalid",
        idempotencyKey: key(),
      })
      .then(
        () => null,
        (e: unknown) => e as { code?: string; error?: { code?: string; message?: string }; message?: string },
      );
    assert.equal(refused?.error?.code ?? refused?.code, "provider.auth_failed");
    assert.match(
      String(refused?.error?.message ?? refused?.message),
      /Anthropic did not accept that key\. It said: invalid x-api-key\. Check the key and try again\./,
    );
    assert.equal(await listed(), 0, "nothing is saved for a key the provider refuses");
    assert.ok(!h.everything().includes("sk-ant-api03-invalidinvalid"), "and the refused key is stored nowhere");
    // not reachable: said, and not saved
    answer = { ok: false, models: [], detail: "The provider could not be reached." };
    const down = await p
      .add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "mine",
        apiKey: SECRET,
        idempotencyKey: key(),
      })
      .then(
        () => null,
        (e: unknown) => e as { code?: string; error?: { code?: string; message?: string }; message?: string },
      );
    assert.equal(down?.error?.code ?? down?.code, "provider.unavailable");
    assert.match(
      String(down?.error?.message ?? down?.message),
      /could not reach Anthropic to check the key, so it was not saved/,
    );
    assert.equal(await listed(), 0);
    // accepted: saved, connected
    answer = { ok: true, models: ["claude-sonnet-5-5"] };
    const row = out(
      out(
        await p.add(h.ctx, {
          providerKey: "anthropic",
          connection: "api_key",
          scope: "mine",
          apiKey: SECRET,
          idempotencyKey: key(),
        }),
      ).provider,
    );
    assert.equal(row.state, "ok");
    assert.equal(await listed(), 1);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a custom endpoint whose key it refuses is not connected and its definition is not left behind", async () => {
  const h = harness();
  u.configureVault({
    sinks: {},
    probe: async () => ({ ok: false, models: [], detail: "401 unauthorized", refused: true }),
  });
  try {
    const err = await p
      .customAdd(h.ctx, {
        name: "Gateway",
        baseUrl: "https://llm.example.com/v1",
        apiKey: SECRET,
        scope: "mine",
        idempotencyKey: key(),
      })
      .then(
        () => null,
        (e: unknown) => e as { error?: { code?: string }; code?: string },
      );
    assert.equal(err?.error?.code ?? err?.code, "provider.auth_failed");
    assert.equal(
      (out(await p.customList(h.ctx, {})).endpoints as Json[]).length,
      0,
      "no endpoint definition is left behind",
    );
    assert.equal((out(await p.list(h.ctx, {})).providers as Json[]).length, 0);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("providers.list names the visible agents and chats that use an account, keyed by provider id, and is unknown when it cannot tell", async () => {
  const h = harness();
  const folder = await sharedFolder(h);
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "anthropic",
        connection: "api_key",
        scope: "shared",
        apiKey: SECRET,
        folderId: folder,
        idempotencyKey: key(),
      }),
    ).provider,
  );
  const handle = String(row.handle);
  const original = h.ctx.call.bind(h.ctx);
  let threadsFail = false;
  const ctx: VaultCtx = {
    ...h.ctx,
    call: async (cap, input) => {
      if (cap === "agents.list")
        return {
          agents: [
            { agentId: "agt_visible", name: "Dex", accountPolicy: "key", accountKey: handle, accountFallback: [] },
            { agentId: "agt_other", name: "Other", accountPolicy: "key", accountKey: "#Other", accountFallback: [] },
          ],
          total: 2,
        };
      if (cap === "threads.list") {
        if (threadsFail) throw new Error("threads are not readable now");
        return {
          threads: [
            { threadId: "thr_visible", title: "Tax chat", agents: [{ agentId: "agt_x", mode: "lead", accountRef: handle }] },
            { threadId: "thr_agent", title: "Dex chat", agents: [{ agentId: "agt_visible", mode: "lead" }] },
            { threadId: "thr_other", title: "Elsewhere", agents: [{ agentId: "agt_x", mode: "lead", accountRef: "#Other" }] },
          ],
          total: 3,
        };
      }
      return original(cap, input);
    },
  };
  const listed = out(await p.list(ctx, {}));
  assert.deepEqual(contractErrors("providers.list", "out", listed), []);
  const got = (listed.providers as Json[]).find((x) => x.id === row.id)!;
  assert.deepEqual(got.agentsUsing, ["agt_visible"], "the agent on the account is named");
  assert.deepEqual(got.chatsUsing, ["thr_visible", "thr_agent"], "the chat on the account and the chat whose agent is on it are named");
  threadsFail = true;
  const unknown = out(await p.list(ctx, {}));
  assert.deepEqual(contractErrors("providers.list", "out", unknown), []);
  const gotUnknown = (unknown.providers as Json[]).find((x) => x.id === row.id)!;
  assert.equal(gotUnknown.chatsUsing, null, "when the engine cannot tell, the chats are unknown, never none");
  h.cleanup();
});
