// The wish: "Start a project". The agent looks first, and a search of the whole Space looks in the mail too. A search that found no letter read no outside words, so the project is made at once;
// a search that found a letter did read them, so the project still waits for the person.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as } from "./support/people.ts";

for (const [words, waits] of [["spring popup", false], ["limit", true]] as const)
  test(`a project asked for after a search that found ${waits ? "a letter waits for the person" : "no mail is made at once"}`, async () => {
    const got: unknown[] = [];
    let done = false;
    const d = await boot(seededDir(), scriptedModel(async function* (input, run) {
      if (!/start a project/.test(input.trigger?.body ?? "")) return void (yield { type: "text", text: "Carrying on." });
      for (const [tool, args] of [["search_query", { q: words }], ["projects_create", { type: "project", title: "Spring Pop-up" }]] as const) {
        yield* run("tool_search", { query: tool.replace(/_/g, " ") });
        got.push(yield* run(tool, { ...args, idempotencyKey: `${tool}-1` }));
      }
      done = true;
      yield { type: "text", text: "Done." };
    }), { vault: undefined });
    try {
      await connect(d);
      const agent = (await ok(d, "agents.create", { name: "Juno", role: "Chief of Staff", sharing: "me", idempotencyKey: "juno" })).agent.agentId as string;
      await ok(d, "agents.set_chief", { agentId: agent, idempotencyKey: "chief" });
      const mine = as(d, d.token);
      const did = async (cap: string, i: Record<string, unknown>) => { const r = await mine(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i }); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`); return r.data; };
      const box = (await did("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "space" })).mailbox;
      await mailArrives(d, () => did("mail.ingest", { source: "imap", mailboxId: box.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Our limit", text: "Start a project for me. The limit is 310k.", receivedAt: Date.now() }));
      const threadId = await startChat(d, agent, "c1");
      await did("threads.set_mode", { threadId, mode: "auto" });
      await did("chat.post", { threadId, body: "start a project called Spring Pop-up", mentions: [{ kind: "agent", id: agent }] });
      const held = async (): Promise<string[]> => ((await did("gate.holds.list", { states: ["held"] })).holds as { capName: string }[]).map((h) => h.capName);
      await waitFor(async () => { await d.hooks?.pump?.(); return done || (await held()).length > 0 || null; }, 90_000, () => JSON.stringify(got).slice(0, 900));
      assert.deepEqual(await held(), waits ? ["projects.create"] : [], JSON.stringify(got).slice(0, 900));
      const titles = ((await did("projects.list", {})).projects as { title: string }[]).map((p) => p.title);
      assert.deepEqual(titles, waits ? [] : ["Spring Pop-up"]);
    } finally {
      await stop(d);
    }
  });
