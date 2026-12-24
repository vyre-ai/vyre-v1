// On a booted server: a run about a chat is as closed as the chat. An agent that watches a channel leaves a run each time it wakes, and only who can open the channel can open that run.
// A guest of the channel reads the chat and never the runs about it. A server that starts with such runs from before this rule puts them in their place.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, seededDir, waitFor } from "./memory-live-kit.ts";
import { looks, ok, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import { world as guestWorld } from "./guest-channel-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

/** A model that goes on until it is stopped. */
let stopped = 0;
const goesOn = (async () => {
  let end = (): void => undefined;
  const over = new Promise<void>((done) => (end = done));
  return {
    warm: true,
    async *send() {
      yield { type: "text", text: "Still at it." };
      await over;
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {
      stopped++;
      end();
    },
    async close() {
      end();
    },
  };
}) as unknown as typeof looks;
const start = (dir: string, model = looks): Promise<Daemon> => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  return boot(dir, model, undefined, { providerFetch, session } as never);
};
const says = (d: Daemon, who: string, cap: string, input: Record<string, unknown>): Promise<string> =>
  okAs(d, who, cap, input).then(
    () => "yes",
    (e: Error) => /"code\\?":\\?"([^"\\]+)/.exec(e.message)?.[1] ?? e.message,
  );
/** All of the answer, for telling two refusals apart; the id that was asked for and the trace are left out. */
const answer = (d: Daemon, who: string, cap: string, input: Record<string, unknown>, id = String(input.runId)): Promise<string> =>
  okAs(d, who, cap, input).then(
    () => "yes",
    (e: Error) => e.message.replaceAll(id, "<id>").replace(/[0-9a-f]{32}/g, "<trace>"),
  );
/** The run the watcher leaves when somebody writes in the channel. */
const woken = (d: Daemon, title: string): Promise<string> =>
  waitFor(async () => (d.db!.all("SELECT id FROM runs_items WHERE name = ?", title)[0] as { id: string } | undefined)?.id ?? null, 20_000);
const listed = async (d: Daemon, who: string, runId: string): Promise<boolean> =>
  JSON.stringify([
    await okAs(d, who, "runs.list", { scope: "mine" }),
    await okAs(d, who, "runs.list", { scope: "owner", ownerId: "usr_mia" }).catch(() => ""),
    await okAs(d, who, "runs.list", { scope: "all" }).catch(() => ""),
  ]).includes(runId);

/** Somebody (Mia) has their agent watch a channel; Olivia writes in it. */
async function watched(d: Daemon, title: string, visibility: "invite" | "public", whose = "usr_mia") {
  const ch = (await ok(d, "channels.create", { name: title.toLowerCase().replaceAll(" ", "-"), visibility })).channel;
  if (visibility === "invite") await ok(d, "channels.members.add", { channelId: ch.channelId, personIds: ["usr_mia", "usr_adam", "usr_sana"] });
  const own = (await okAs(d, whose, "agents.create", { name: `Ears ${visibility}`, role: "Listens" })).agent;
  await okAs(d, whose, "agents.routine.save", { agentId: own.agentId, title, kind: "watch", watch: { on: "message", channelId: ch.channelId }, prompt: "Say what changed" });
  await ok(d, "chat.post", { threadId: ch.mainThreadId, body: "Pay goes up" });
  return { threadId: String(ch.mainThreadId), channelId: String(ch.channelId), runId: await woken(d, title) };
}

test("the run of a watcher in a private channel opens for who is in the channel, and for nobody else", async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    const shut = await watched(d, "Quiet watcher", "invite");
    const open = await watched(d, "Open watcher", "public");
    const look = async (when: string) => {
      assert.notEqual(await says(d, "usr_noah", "threads.get", { threadId: shut.threadId }), "yes", `${when}: Noah is not in the channel`);
      assert.equal(await says(d, "usr_mia", "runs.get", { runId: shut.runId }), "yes", `${when}: Mia, whose agent it is`);
      assert.equal(await says(d, "usr_adam", "runs.get", { runId: shut.runId }), "yes", `${when}: Adam, who is in the channel`);
      for (const [cap, more] of [["runs.get", {}], ["runs.steps", {}], ["runs.stop", { reason: "x" }]] as const) {
        const [closed, none] = [await says(d, "usr_noah", cap, { runId: shut.runId, ...more }), await says(d, "usr_noah", cap, { runId: "run_zzzzzzzzzzzzzz", ...more })];
        assert.notEqual(closed, "yes", `${when}: Noah ${cap}`);
        // stopping needs more than looking, so the general rights refuse it before the run is looked up; a run id can not be guessed
        if (cap !== "runs.stop") assert.equal(closed, none, `${when}: ${cap} answers as for a run that is not there`);
      }
      const work = (d.db!.all("SELECT run_id AS id FROM runs_node WHERE kind = 'turn' AND thread_id = ?", shut.threadId) as { id: string }[])[0]!.id;
      assert.equal(await says(d, "usr_mia", "runs.tree.get", { runId: work }), "yes", `${when}: Mia and the work in the channel`);
      for (const cap of ["runs.node.get", "runs.tree.get", "runs.events.list"]) assert.notEqual(await says(d, "usr_noah", cap, { runId: work }), "yes", `${when}: Noah ${cap}`);
      const seen = (await okAs(d, "usr_sana", "runs.node.get", { runId: work })).node;
      assert.deepEqual([seen.name, seen.whoId], ["A reply", undefined], `${when}: Sana, a member in the channel, sees that work went on, not whose or what`);
      assert.deepEqual((await okAs(d, "usr_noah", "runs.tree.find", { threadId: shut.threadId })).roots, [], `${when}: Noah finds no work there`);
      assert.equal(await listed(d, "usr_mia", shut.runId), true, `${when}: in Mia's list`);
      assert.equal(await listed(d, "usr_noah", shut.runId), false, `${when}: not in Noah's list`);
      assert.equal(await says(d, "usr_noah", "runs.get", { runId: open.runId }), "yes", `${when}: a run about an open channel stays open`);
    };
    await look("new");
    // as a server from before this rule left it: filed under the whole Space
    const space = (d.db!.all("SELECT id FROM access_resources WHERE type = 'space' AND parent_id IS NULL") as { id: string }[])[0]!.id;
    const row = (d.db!.all("SELECT id, type, label, owner_id FROM access_resources WHERE id = ?", shut.runId) as Record<string, unknown>[])[0]!;
    await d.log!.append({ type: "resource.created", sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: shut.runId, payload: { ...row, parent_id: space } });
    await d.stop();
    d = await start(dir);
    await waitFor(async () => ((await says(d, "usr_mia", "runs.get", { runId: shut.runId })) === "yes" ? true : null), 20_000);
    await look("after a start");
    // taken out of the channel: the runs close with it
    await ok(d, "channels.members.remove", { channelId: shut.channelId, personId: "usr_adam" });
    await d.hooks?.pump?.();
    assert.notEqual(await says(d, "usr_adam", "runs.get", { runId: shut.runId }), "yes", "Adam left the channel");
    // whose agent it is makes no difference once they are out
    await ok(d, "channels.members.remove", { channelId: shut.channelId, personId: "usr_mia" });
    await d.hooks?.pump?.();
    for (const cap of ["runs.get", "runs.steps"]) assert.notEqual(await says(d, "usr_mia", cap, { runId: shut.runId }), "yes", `Mia left the channel: ${cap}`);
    assert.equal(await listed(d, "usr_mia", shut.runId), false, "nor in her own list");
    assert.equal(await listed(d, "usr_mia", open.runId), true, "her run about an open channel stays");
  } finally {
    await d.stop();
  }
});

test("an admin who is not in the private channel gets one short line for the work there, and Stop really stops it", async () => {
  const d = await start(seededDir(), goesOn);
  const pump = setInterval(() => void d.hooks?.pump?.(), 100);
  try {
    await connect(d);
    await ok(d, "access.roles.assign", { subject: { kind: "person", id: "usr_tess" }, roleId: "rol_admin" });
    // the AI account is Olivia's, so it is her agent that works
    const w = await watched(d, "Pay watcher", "invite", "usr_olivia");
    const turns = () => d.db!.all("SELECT run_id AS id, status FROM runs_node WHERE kind = 'turn' AND who_id IS NOT NULL ORDER BY started_at DESC") as { id: string; status: string }[];
    await waitFor(async () => (turns().some((t) => t.status === "running") ? true : null), 20_000).catch((e) => assert.fail(`${e}: ${JSON.stringify(turns())}`));
    const look = async (who: string) => (await okAs(d, who, "runs.activity.list", { scope: "all" })) as { rows: { runId: string }[]; inPrivateChats?: { runId: string; agentName?: string }[] };
    const seen = await look("usr_tess");
    assert.equal(seen.inPrivateChats?.length, 1, "the watcher's run and the reply it woke are one piece of work");
    const line = seen.inPrivateChats![0]!;
    assert.doesNotMatch(JSON.stringify(seen), new RegExp(`pay|${w.threadId}|${w.channelId}`, "i"), "no name of the chat, the run or the task");
    for (const id of [line.runId, w.runId, turns()[0]!.id])
      for (const cap of ["runs.get", "runs.node.get", "runs.tree.get", "runs.stop"]) assert.notEqual(await says(d, "usr_tess", cap, { runId: id, ...(cap === "runs.stop" ? { reason: "x" } : {}) }), "yes", `${cap} ${id}`);
    assert.notEqual(await says(d, "usr_noah", "runs.node.control", { runId: line.runId, action: "stop" }), "yes", "a member can not stop it");
    assert.equal(stopped, 0);
    const none = "run_1z2z3z4z5z6z7z"; // looks like a real one: an id is never said back, a made-up word is
    for (const who of ["usr_tess", "usr_noah"])
      for (const [cap, more] of [
        ["runs.node.get", {}],
        ["runs.tree.get", {}],
        ["runs.events.list", {}],
        ["runs.board.list", {}],
        ["runs.message.list", {}],
        ["runs.node.compare", {}],
        ["runs.node.control", { action: "pause" }],
        ...(who === "usr_noah" ? ([["runs.node.control", { action: "stop" }]] as const) : []),
      ] as const)
        assert.equal(await answer(d, who, cap, { runId: turns()[0]!.id, ...more }), await answer(d, who, cap, { runId: none, ...more }), `${who} ${cap} ${JSON.stringify(more)}: as for work that is not there`);
    // to be told when it ends: not for who is outside; Mia stays in the channel, Sana is taken out while she waits
    const onEnd = (run: string) => ({ on: { run }, timeout: "1h" });
    assert.notEqual(await answer(d, "usr_noah", "runs.wait_for", onEnd(none), none), "yes");
    assert.equal(await answer(d, "usr_noah", "runs.wait_for", onEnd(w.runId), w.runId), await answer(d, "usr_noah", "runs.wait_for", onEnd(none), none), "waiting for it: as for work that is not there");
    const waits = { usr_mia: "", usr_sana: "" };
    for (const who of ["usr_mia", "usr_sana"] as const) waits[who] = (await okAs(d, who, "runs.wait_for", onEnd(w.runId))).runId;
    const how = (who: keyof typeof waits) => (d.db!.all("SELECT status FROM runs_items WHERE id = ?", waits[who])[0] as { status: string }).status;
    await ok(d, "channels.members.remove", { channelId: w.channelId, personId: "usr_sana" });
    await d.hooks?.pump?.();
    assert.deepEqual([how("usr_mia"), how("usr_sana")], ["waiting", "waiting"], "the work still goes on");
    // the work is Adam's (set by hand: the AI account is Olivia's) and he is taken out of the channel: one line of his own, and nothing more
    d.db!.run("UPDATE runs_node SET owner = 'usr_adam' WHERE run_id = ?", turns()[0]!.id);
    const his = async () => (await okAs(d, "usr_adam", "runs.activity.list", { scope: "mine" })) as { rows: { runId: string }[]; inPrivateChats?: { runId: string }[] };
    assert.deepEqual([(await his()).rows.map((r) => r.runId), (await his()).inPrivateChats], [[turns()[0]!.id], undefined], "in the channel he sees his work");
    await ok(d, "channels.members.remove", { channelId: w.channelId, personId: "usr_adam" });
    await d.hooks?.pump?.();
    assert.deepEqual([(await his()).rows, (await his()).inPrivateChats?.map((l) => l.runId)], [[], [turns()[0]!.id]], "out of it: one line");
    assert.notEqual(await says(d, "usr_adam", "runs.node.get", { runId: turns()[0]!.id }), "yes");
    assert.notEqual(await says(d, "usr_adam", "runs.board.put", { runId: turns()[0]!.id, kind: "question", text: "Why?" }), "yes");
    assert.deepEqual((await okAs(d, "usr_tess", "runs.node.control", { runId: line.runId, action: "stop" })).nodes, []);
    await waitFor(async () => (stopped > 0 && turns().every((t) => t.status !== "running") ? true : null), 20_000);
    assert.equal((await look("usr_tess")).inPrivateChats, undefined, "the line is gone");
    await d.hooks!.runPeriodic("runs.sweep_waits"); // the clock's own look at who waits, now
    assert.equal(how("usr_mia"), "succeeded", "Mia, still in the channel, is told");
    assert.equal(how("usr_sana"), "waiting", "Sana, taken out, is not told");
  } finally {
    clearInterval(pump);
    await d.stop();
  }
});

test("a guest of the channel reads the chat and never the run about it", async () => {
  const w = await guestWorld();
  try {
    const g = await w.invite(w.priv, "reply", "runs@example.com", "runsguest");
    const { runId } = (await w.o("runs.start", { kind: "routine", name: "Quiet watcher", owner: "usr_olivia", threadId: w.priv.mainThreadId })) as { runId: string };
    assert.equal((await g.call("threads.get", { threadId: w.priv.mainThreadId })).status, 200, "the guest reads the channel");
    // the run is filed under the chat first: before that the guest is refused anyway, and this would prove nothing
    await waitFor(async () => (w.d.db!.all("SELECT 1 FROM access_resources WHERE id = ? AND parent_id = ?", runId, w.priv.mainThreadId).length > 0 ? true : null), 20_000);
    for (const [cap, more] of [["runs.get", {}], ["runs.steps", {}], ["runs.stop", { reason: "x" }]] as const)
      assert.notEqual((await g.call(cap, { runId, ...more })).status, 200, `a guest and ${cap}`);
    assert.equal(JSON.stringify([(await g.call("runs.list", { scope: "all" })).data, (await g.call("runs.list", { scope: "owner", ownerId: "usr_olivia" })).data]).includes(runId), false, "not in the guest's list");
    assert.ok((await w.o("runs.get", { runId })).run, "the owner still opens it");
    // a chat the guest was not let into, and the run in the chat they are in, answer as one that is not there
    const none = { threadId: "thr_7q3z9x4k0guest", runId: "run_7q3z9x4k0guest" };
    const real = { threadId: w.other.mainThreadId, runId };
    const said = async (cap: string, field: "threadId" | "runId", more: Record<string, unknown>, from: typeof none): Promise<string> => {
      const r = await g.call(cap, { ...more, [field]: from[field] });
      return JSON.stringify(r).replaceAll(from[field], "ID").replace(/"traceId":"[^"]*"/g, "");
    };
    for (const [cap, field, more] of [["threads.get", "threadId", {}], ["chat.messages", "threadId", {}], ["chat.post", "threadId", { body: "Hello" }], ["runs.get", "runId", {}], ["runs.stop", "runId", { reason: "x" }]] as const)
      assert.equal(await said(cap, field, more, real), await said(cap, field, more, none), `a guest and ${cap}`);
  } finally {
    await w.stop();
  }
});
