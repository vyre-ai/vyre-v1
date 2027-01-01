// An agent in a person's private chat is asked to make a task for a colleague, after it opened something the colleague may not. Instead of a refusal the person gets one card with every word and who will read it;
// only their Allow makes the task, and nobody else can press it. Real chats on a booted daemon; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { API_KEY, boot, connect, hostLog, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

/** whatever the server answered */
type Any = ReturnType<typeof JSON.parse>;
const WHO = ["usr_olivia", "usr_mia", "usr_noah", "usr_adam"];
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
const LONG = `Repaint the meeting room. ${"Two coats, the long wall first. ".repeat(20)}Then the door.`;

for (const takenBack of [false, true])
  test(takenBack ? "Allow makes no task when the person may no longer open what the words came from" : "a task for a colleague waits on one card, and the person's Allow makes it", () => oneCard(takenBack));
// guard, 27 Dec: an agent may write any chat it likes as where the task came from; who is in that chat must not read the task, whatever its kind
for (const kind of ["work", "answer"])
  test(`a task of kind ${kind} that names another chat still stays with the chat that asked, and its people can not open it`, () => oneCard(false, kind));

async function oneCard(takenBack: boolean, elsewhere?: string): Promise<void> {
  const deal = { id: "" };
  const other = { id: "" };
  const said: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    if (!/repaint/i.test(input.trigger?.body ?? "")) return;
    yield* run("tool_search", { query: "tasks create records get" });
    yield* run("records_get", { type: "rt_deal", recordId: deal.id });
    const r = yield* run("tasks_create", { kind: elsewhere ?? "work", title: "Repaint the meeting room", summary: LONG, assigned: { kind: "person", id: "usr_mia" }, ...(elsewhere ? { source: { kind: "chat", id: other.id } } : {}) });
    said.push(JSON.stringify(r.content));
    yield { type: "text", text: "Done what I could." };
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
    const owner = takenBack ? "usr_adam" : "usr_olivia";
    const rec = await api(owner, "records.create", {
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
        await api(owner, "access.audience_set", {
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
      ...(takenBack ? [{ kind: "person", id: "usr_adam" }] : []),
    ]) {
      const shared = await api(owner, "access.share", {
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
    if (elsewhere) {
      other.id = (await api("usr_olivia", "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "ct-other" })).data.thread.threadId as string;
      assert.equal((await api("usr_olivia", "threads.members.add", { threadId: other.id, personId: "usr_noah", idempotencyKey: "ct-noah" })).status, 200);
    }
    const threadId = (await api("usr_olivia", "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "ct-chat" })).data.thread.threadId as string;
    await api("usr_olivia", "chat.post", { threadId, body: "Make a task for Mia to repaint the meeting room.", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "ct-ask" });
    const made1 = async (): Promise<Any[]> => ((await api("usr_olivia", "tasks.list", { scope: "all" })).data.tasks as Any[]).filter((t) => t.title === "Repaint the meeting room");
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (d.db!.all("SELECT task_id, state FROM gate_holds WHERE cap_name = 'tasks.create' AND task_id <> ''")[0] as { task_id: string; state: string } | undefined) ?? null;
    }, 30_000, () => `${said.join()} ${hostLog(d)}`);
    assert.equal((await made1()).length, 0, "nothing is made before the yes");
    const card = JSON.stringify((await api("usr_olivia", "tasks.get", { taskId: hold.task_id })).data);
    assert.ok(card.includes(LONG), "every word is on the card");
    assert.match(card, /"Who can read it","You, Mia[^"]*"/);
    assert.match(card, /read something private/);
    if (elsewhere) assert.doesNotMatch(card, /\["source[ "]/, "the card names no other chat");
    assert.notEqual((await api("usr_mia", "tasks.act", { taskId: hold.task_id, action: "approve", idempotencyKey: "ct-mia" })).status, 200, "it is not hers to allow");
    if (takenBack) {
      const gone = await api("usr_adam", "access.unshare", { idempotencyKey: "ct-unshare", resource: { type: "record", id: deal.id }, subject: { kind: "person", id: "usr_olivia" } });
      assert.equal(gone.status, 200, JSON.stringify(gone.data));
      assert.notEqual((await api("usr_olivia", "records.get", { type: "rt_deal", recordId: deal.id })).status, 200, "Olivia may no longer open the deal");
    }
    const yes = await api("usr_olivia", "tasks.act", { taskId: hold.task_id, action: "approve", idempotencyKey: "ct-yes" });
    if (!takenBack) assert.equal(yes.status, 200, JSON.stringify(yes.data));
    if (takenBack) {
      for (let i = 0; i < 5; i++) await d.hooks?.pump?.();
      assert.equal((await made1()).length, 0, "no task is made");
      assert.notEqual(yes.status, 200, "and the person is told");
      return;
    }
    const task = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await made1())[0] ?? null;
    }, 30_000, () => `${JSON.stringify(d.db!.all("SELECT state, error FROM gate_holds"))} ${hostLog(d)}`);
    const got = await api("usr_mia", "tasks.get", { taskId: task.id });
    assert.equal(got.status, 200, "the colleague has the task");
    assert.deepEqual(got.data.task.assigned, { kind: "person", id: "usr_mia" });
    assert.deepEqual(got.data.task.source, { kind: "chat", id: threadId }, "it stays with the chat");
    assert.notEqual((await api("usr_noah", "tasks.get", { taskId: task.id })).status, 200, "nobody else can open it");
    if (elsewhere) assert.equal((d.db!.all("SELECT 1 FROM tasks_meta WHERE id = ? AND source_id = ?", task.id, other.id) as unknown[]).length + (JSON.stringify(got.data.task).includes(other.id) ? 1 : 0), 0, "nothing on the task points at the other chat");
  } finally {
    await stop(d);
  }
}
