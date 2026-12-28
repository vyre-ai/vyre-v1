// The audience check at the answer-posting step (agent-visibility gap 6). Olivia asks an agent in a channel Mia is in about a deal open only to the people added to it (Olivia and the agent). The agent reads it as Olivia, which it may; but
// Mia may not open it, so the answer goes to Olivia privately, in her own chat with the agent, and the channel gets one line. Mia never sees the deal's words, posted or live.
// Real chats on a booted daemon; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { API_KEY, boot, connect, hostLog, scriptedModel, seededDir, stop, waitFor, listAll } from "./support/eco-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

/** whatever the server answered */
type Any = ReturnType<typeof JSON.parse>;
const WHO = ["usr_olivia", "usr_mia"];
const as =
  (d: Daemon) =>
  async (who: string, cap: string, input: unknown): Promise<{ status: number; data: Any }> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown };
    return { status: r.status, data: b.data ?? b };
  };
const WAYS: Record<string, [string, string, object]> = {
  get: ["records_get", "records get", {}],
  search: ["search_query", "search query", { q: "Cedar upsell" }],
  query: ["records_query", "records query", { type: "rt_deal" }],
  tasks: ["tasks_list", "tasks list", { scope: "given" }],
  tasksearch: ["search_query", "search query", { q: "Limit is 310k" }],
  chatsearch: ["chat_search", "chat search", { q: "walkaway" }],
};
type Msg = { author?: { kind?: string; id?: string }; body?: string };

test("what an agent finds by searching or listing is held back like what it opens", async () => {
  const deal = { id: "" };
  const model = scriptedModel(async function* (input, run) {
    if (!/Cedar/.test(input.trigger?.body ?? "")) return;
    const which = /WAY (\w+)/.exec(input.trigger?.body ?? "")?.[1] ?? "";
    const [tool, find, args] = WAYS[which]!;
    yield* run("tool_search", { query: find });
    const r = yield* run(tool, which === "get" ? { type: "rt_deal", recordId: deal.id } : args);
    const said = JSON.stringify(r.content);
    yield { type: "text", text: `ANSWER ${which} ok=${r.ok} ${said.slice(0, 6000)}` };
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
    const made = await api("usr_olivia", "schema.apply", {
      idempotencyKey: "aa-type",
      ops: [
        {
          op: "type.create",
          type: "rt_deal",
          def: {
            title: "Deal",
            plural: "Deals",
            icon: "invoice",
            titleField: "name",
            fields: [
              { key: "name", type: "text", title: "Name", required: true },
              { key: "stage", type: "text", title: "Stage" },
            ],
          },
        },
      ],
    });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const rec = await api("usr_olivia", "records.create", {
      idempotencyKey: "aa-rec",
      type: "rt_deal",
      fields: { name: "Cedar upsell", stage: "negotiation" },
    });
    assert.equal(rec.status, 200, JSON.stringify(rec.data));
    deal.id = rec.data.record.id as string;
    const agentId = (
      await api("usr_olivia", "agents.create", {
        name: "Deals",
        role: "You know the deals.",
        idempotencyKey: "aa-agent",
      })
    ).data.agent.agentId as string;
    // only people added may open the deal: Olivia and her agent are, Mia is not
    assert.equal(
      (
        await api("usr_olivia", "access.audience_set", {
          idempotencyKey: "aa-added",
          resource: { type: "record", id: deal.id },
          audience: "added",
        })
      ).status,
      200,
    );
    for (const subject of [
      { kind: "person", id: "usr_olivia" },
      { kind: "agent", id: agentId },
    ]) {
      const shared = await api("usr_olivia", "access.share", {
        idempotencyKey: `aa-share-${subject.id}`,
        resource: { type: "record", id: deal.id },
        subject,
        level: "view",
      });
      assert.equal(shared.status, 200, JSON.stringify(shared.data));
    }
    assert.equal(
      (await api("usr_olivia", "records.get", { type: "rt_deal", recordId: deal.id })).status,
      200,
      "Olivia may open the deal",
    );
    assert.notEqual(
      (await api("usr_mia", "records.get", { type: "rt_deal", recordId: deal.id })).status,
      200,
      "Mia may not",
    );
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
    const diary = (await api("usr_olivia", "agents.create", { name: "Diary", role: "Helps", sharing: "me", idempotencyKey: "z-diary" })).data.agent.agentId as string;
    const task = (await api("usr_olivia", "tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: diary }, idempotencyKey: "z-task" })).data.task.id as string;
    assert.notEqual((await api("usr_mia", "tasks.get", { taskId: task })).status, 200, "Mia may not open the task");
    const own = (await api("usr_olivia", "channels.create", { name: "quiet", visibility: "invite", idempotencyKey: "z-quiet" })).data.channel;
    await api("usr_olivia", "chat.post", { threadId: own.mainThreadId, body: "walkaway is 310k", idempotencyKey: "z-quiet-post" });
    const secret: Record<string, RegExp> = { get: /negotiation|Cedar upsell/, search: /negotiation|Cedar upsell/, query: /negotiation|Cedar upsell/, tasks: /310k/, tasksearch: /Limit is 310k/, chatsearch: /is 310k/ };
    for (let i = 0; i < 10; i++) await d.hooks?.pump?.();
    const out: string[] = [];
    for (const way of Object.keys(WAYS)) {
      const ch = await api("usr_olivia", "channels.create", { name: `deals-${way}`, visibility: "invite", memberIds: ["usr_mia"], agentIds: [agentId], idempotencyKey: `z-ch-${way}` });
      const threadId = ch.data.channel.mainThreadId as string;
      await api("usr_olivia", "chat.post", { threadId, body: `Cedar WAY ${way}`, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `z-p-${way}` });
      const line = await waitFor(async () => {
        await d.hooks?.pump?.();
        const ms = await listAll<Msg>(api, "usr_mia", threadId);
        return ms?.find((m) => m.author?.id === agentId && (m.body ?? "") !== "") ?? null;
      }, 25_000, () => hostLog(d)).catch(() => ({ body: "NO ANSWER" }) as Msg);
      const body = line.body ?? "";
      const at = body.search(secret[way]!);
      const kept = d.db!.all("SELECT resource_type AS t, resource_id AS i FROM host_agent_read WHERE thread = ?", threadId);
      out.push(`${way}: ${at >= 0 ? "MIA SEES: " + body.slice(Math.max(0, at - 60), at + 160) : "kept in: " + body.slice(0, 200)}  NOTED ${JSON.stringify(kept)}`);
    }
    console.log("RESULT\n" + out.join("\n"));
    assert.deepEqual(out.filter((x) => x.includes("MIA SEES")), []);
  } catch (e) {
    console.error("FAILED:", e instanceof Error ? e.message.slice(0, 1500) : e);
    throw e;
  } finally {
    await stop(d);
  }
});
