// A key a person names in their own message is a key they gave: the agent they wrote to uses it, in that chat, for that person, and nothing else gives it (31 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { scriptedModel } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";
import { fakeSpaceKey, setSpaceKey } from "./support/space-key-endpoint.ts";

// only the fields this test reads
type Reply = { folder: { id: string }; item: { id: string; handle: string }; agent: { agentId: string }; thread: { threadId: string }; messages: { author?: { kind: string }; body?: string; blocks?: { data?: { text?: string } }[] }[]; tasks: { id: string }[] };
const SECRET = "fake_named_key_42"; // secret-scan: fake

test("a named key is given: by the person who names it, in that chat, until they say stop", { timeout: 100_000 }, async () => {
  let keyId = "";
  const results: { said: string; used: boolean; why: string }[] = [];
  const model = scriptedModel(async function* (input, run) {
    const said = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
    const use = makeUse(run, { calls: 0, log: [] });
    const r = yield* use("automations_try_read", { method: "GET", path: "/v1/x", domains: ["api.good.example"], header: "X-Api-Key", vaultItemId: keyId });
    results.push({ said, used: (r as { data?: { status?: number } }).data?.status === 200, why: JSON.stringify(r).slice(0, 300) });
    yield { type: "text", text: "done" };
  });
  const dir = seededDir();
  const vaultKey = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  const start = async () => {
    const d = await boot(dir, model, {
      vault: undefined,
      session: (h: Record<string, string | undefined>) =>
        String(h["authorization"] ?? "") === "Bearer tok-noah" ? { space: "spc_core", principal: { kind: "person", id: "usr_noah" }, device: "tn" } : String(h["authorization"] ?? "") === "Bearer tok-olivia" ? { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "tb" } : null,
      seams: {
        vaultSinks: { env: () => undefined },
        drivers: {
          setDocumentNetwork: () => ({
            lookup: async () => ["93.184.216.34"],
            fetch: async () => {
              throw new Error("the pinned connect is used");
            },
            connect: async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
          }),
        },
      },
    });
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer tok-olivia" }, body: JSON.stringify({ key: vaultKey }) });
    assert.ok(unlock.status === 204 || unlock.status === 409, `unlock ${unlock.status}`);
    return d;
  };
  let d = await start();
  let n = 0;
  const post = async (who: "olivia" | "noah", cap: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer tok-${who}` },
      body: JSON.stringify({ idempotencyKey: `nk-${++n}`, ...body }),
    });
    const text = await r.text();
    assert.equal(r.status, 200, `${cap}: ${text}`);
    return (JSON.parse(text) as { data: Reply }).data;
  };
  try {
    const folderId = (await post("olivia", "vault.folders.create", { name: "Keys", scope: "shared" })).folder.id as string;
    const item = async (name: string) =>
      (await post("olivia", "vault.item.put", { folderId, name, kind: "api_key", fields: [{ key: "api_key", value: SECRET }] })).item as { id: string; handle: string };
    // turns run on the Space AI key, so the second person needs no account of their own
    const space = await fakeSpaceKey();
    await setSpaceKey(d, "tok-olivia", space);
    await space.close();
    await post("olivia", "engine.pool.status", {});
    const key = await item("Lawkey");
    // Payroll is in Olivia's own items: a shared key is every member's to use, this one is not
    const own = (await post("olivia", "vault.folders.create", { name: "Own", scope: "mine" })).folder.id as string;
    const hers = (await post("olivia", "vault.item.put", { folderId: own, name: "Payroll", kind: "api_key", fields: [{ key: "api_key", value: SECRET }] })).item as { id: string };
    keyId = key.id;
    for (const k of [key, hers]) await post("olivia", "automations.key_hosts.allow", { vaultItemId: k.id, host: "api.good.example" });
    const agentId = (await post("olivia", "agents.create", { name: "Intake" })).agent.agentId as string;
    await post("olivia", "access.share", { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: "usr_noah" }, level: "use" });
    // Noah may use Lawkey himself
    await post("olivia", "vault.share", { resource: { type: "vault_item", id: key.id }, subject: { kind: "person", id: "usr_noah" }, level: "use" });
    const chat = async () => (await post("olivia", "chat.start", { kind: "chat", agentIds: [agentId], personId: "usr_noah" })).thread.threadId as string;
    const threadId = await chat();
    const say = async (who: "olivia" | "noah", body: string, inThread = threadId) => {
      const had = results.length;
      // the reply is whatever the agent says, which in a chat others read may be that it told the asker privately. The line about a named key has no words of its own
      const replies = async () => (await post("olivia", "chat.messages.list", { threadId: inThread })).messages.filter((m) => m.author?.kind === "agent" && !!m.body).length;
      const answered = await replies();
      await post(who, "chat.post", { threadId: inThread, body, mentions: [{ kind: "agent", id: agentId }] });
      // the reply is in the chat, so the turn is over and the next message starts a new one
      await waitFor(async () => (results.length > had && (await replies()) > answered ? true : null), 30_000, () => `no turn for: ${who}: ${body}`);
      return results.at(-1)!;
    };
    const lines = async () =>
      (await post("olivia", "chat.messages.list", { threadId })).messages
        .flatMap((m) => m.blocks ?? [])
        .map((b) => b.data?.text ?? "")
        .filter((t) => /because you named it/.test(t));

    assert.equal((await say("olivia", "read the app")).used, false, "a key nobody named or shared is not the agent`s");
    assert.equal((await say("olivia", "> it is in #Lawkey\nwhat does this mail mean?")).used, false, "a quoted line gives nothing");
    assert.equal((await say("olivia", "do not use #Lawkey")).used, false, "saying no gives nothing");

    const named = await say("olivia", "read the app, its key is #Lawkey");
    assert.equal(named.used, true, named.why);
    assert.deepEqual(await lines(), ["Intake can use #Lawkey here when you ask, because you named it. To take it back, write \"stop using #Lawkey\"."]);
    assert.equal((await say("olivia", "read it again")).used, true, "it stays given in this chat");

    assert.equal((await say("noah", "read the app")).used, false, "another person`s turn gets nothing from it");
    assert.equal((await say("olivia", "read the app", await chat())).used, false, "another chat gets nothing from it");

    await stop(d);
    d = await start();
    assert.equal((await say("olivia", "read it after the restart")).used, true, "it is still given after a restart");

    keyId = hers.id;
    // the call is held, not made; saying yes to it does not make it either
    const ran = results.length;
    await post("noah", "chat.post", { threadId, body: "read the app with #Payroll", mentions: [{ kind: "agent", id: agentId }] });
    let held: Reply["tasks"] = [];
    await waitFor(async () => {
      held = (await post("noah", "tasks.list", { scope: "all", kinds: ["approve"] })).tasks;
      return held.length > 0 || results.length > ran ? true : null;
    });
    assert.ok(results.slice(ran).every((x) => !x.used), "naming a key that is not yours gives nothing");
    const r = await fetch(`${d.url}/v1/tasks/act`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer tok-noah" }, body: JSON.stringify({ idempotencyKey: "nk-yes", taskId: held[0]?.id, action: "approve" }) });
    assert.equal(r.status, 422, await r.text());
    assert.ok(results.slice(ran).every((x) => !x.used), "allowing it does not send another person`s key");
    keyId = key.id;
    assert.equal((await say("noah", "read the app with #Lawkey")).used, true, "his own key, named by him");

    assert.equal((await say("olivia", "stop using #Lawkey")).used, false, "taken back at once");
    assert.equal((await say("olivia", "read the app")).used, false, "and it stays taken back");
    assert.equal((await say("noah", "read the app")).used, true, "what Noah gave is his to take back");
  } finally {
    await stop(d);
  }
});
