// An agent in a chat several people read answers all of them: what a list or a search turns up that not everybody there may open is left out of what the agent gets, so the answer can be
// posted there, and only the person who asked is told there is more (guard's conditions, 26 Dec). Real chats on a booted daemon; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { API_KEY, boot, connect, hostLog, scriptedModel, seededDir, stop, waitFor, listAll, startChat } from "./support/eco-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const WHO = ["usr_olivia", "usr_mia"];
const as =
  (d: Daemon) =>
  async (who: string, cap: string, input: unknown): Promise<{ status: number; data: Data }> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown };
    return { status: r.status, data: (b.data ?? b) as Data };
  };
/** The parts of the answers this test reads. */
type Data = { agent: { agentId: string }; folder: { id: string }; provider: { handle: string }; thread: { threadId: string }; channel: { mainThreadId: string }; threads: Array<{ threadId: string; title?: string }> };
type Msg = { author?: { kind?: string; id?: string }; body?: string };

test("Team: in a channel a search leaves out what only the asker may open, answers there, and tells the asker alone, once", async () => {
  const got: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    const m = /RUN (\w+) (\{.*\})/.exec(input.trigger?.body ?? "");
    if (!m) return;
    if (m[1] === "search_query") yield* run("tool_search", { query: "search_query search everything" });
    const r = yield* run(m[1]!, JSON.parse(m[2]!));
    got.push(JSON.stringify(r.content));
    yield { type: "text", text: "Here is the list." };
  });
  const ownerToken = { v: "" };
  const d = await boot(seededDir(), model, {
    vault: undefined,
    session: (headers: Record<string, string | undefined>) => {
      const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
      const id = t === ownerToken.v ? "usr_olivia" : t;
      return WHO.includes(id)
        ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "answer-team" }
        : null;
    },
  });
  ownerToken.v = d.token;
  const api = as(d);
  try {
    await connect(d);
    const agentId = (
      await api("usr_olivia", "agents.create", {
        name: "Deals",
        role: "You know the deals.",
        idempotencyKey: "aa-agent",
      })
    ).data.agent.agentId;
    const keys = await api("usr_olivia", "vault.folders.create", {
      idempotencyKey: "aa-ai",
      name: "AI accounts",
      scope: "shared",
    });
    const acct = await api("usr_olivia", "providers.add", {
      idempotencyKey: "aa-acct",
      providerKey: "anthropic",
      connection: "api_key",
      apiKey: `${API_KEY}D`,
      name: "Team AI",
      scope: "shared",
      folderId: keys.data.folder.id,
    });
    assert.equal(
      (
        await api("usr_olivia", "agents.update", {
          agentId,
          patch: { accountPolicy: "key", accountKey: acct.data.provider.handle },
          idempotencyKey: "aa-upd",
        })
      ).status,
      200,
    );
    const say = async (tid: string, call: string, key: string): Promise<{ posted: string; got: string }> => {
      const before = got.length;
      const mine = async (): Promise<Msg[]> => ((await listAll<Msg>(api, "usr_olivia", tid)) ?? []).filter((m) => m.author?.id === agentId && (m.body ?? "") !== "");
      const had = (await mine()).length;
      await api("usr_olivia", "chat.post", { threadId: tid, body: "RUN " + call, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: key });
      const line = await waitFor(async () => { await d.hooks?.pump?.(); const ms = await mine(); return ms.length > had && got.length > before ? ms.at(-1)! : null; }, 20_000, () => hostLog(d));
      return { posted: line.body ?? "", got: got.at(-1)! };
    };
    const solo = (await api("usr_olivia", "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "sl-solo" })).data.thread.threadId;
    await say(solo, 'tasks_create {"title":"Order tile samples","kind":"work"}', "sl-solo-p");
    await api("usr_olivia", "chat.post", { threadId: solo, body: "The tile supplier asks 4100 for the lot.", idempotencyKey: "sl-secret" });
    const room = (await api("usr_olivia", "channels.create", { name: "site", visibility: "invite", memberIds: ["usr_mia"], agentIds: [agentId], idempotencyKey: "sl-ch" })).data.channel.mainThreadId;

    const first = await say(room, 'search_query {"q":"tile"}', "sl-1");
    assert.equal(first.posted, "Here is the list.", "the answer is posted in the channel");
    assert.ok(!first.got.includes(solo) && !/\b4100\b/.test(first.got), "nothing of the private chat reaches the agent here: " + first.got);
    assert.match(first.got, /Order tile samples/, "what everybody there may open is still given");
    assert.ok(!/leftOut|not shown/.test(first.got), "the agent is not told that something is missing: it could test guesses with it");

    const second = await say(room, 'search_query {"q":"tile"}', "sl-2");
    assert.equal(second.posted, "Here is the list.");
    const told = async (): Promise<string[]> => {
      const out: string[] = [];
      const threads = (await api("usr_olivia", "threads.list", {})).data.threads;
      for (const th of threads.filter((x) => x.title === "Private answers"))
        out.push(...((await listAll<Msg>(api, "usr_olivia", th.threadId)) ?? []).map((m) => m.body ?? "").filter((b) => b !== ""));
      return out;
    };
    const notes = await waitFor(async () => { await d.hooks?.pump?.(); const n = await told(); return n.length > 0 ? n : null; }, 20_000, () => hostLog(d));
    assert.deepEqual(notes.length, 1, "told once, however often it happens: " + notes.join(" / "));
    assert.doesNotMatch(notes[0]!, /\b4100\b/);

    // alone with the agent the same search is whole
    const alone = await say(solo, 'search_query {"q":"tile"}', "sl-3");
    assert.ok(alone.got.includes(solo) && !/leftOut|not shown/.test(alone.got), alone.got);
  } finally {
    await stop(d);
  }
});
