// On a booted server: what hangs around the work of a closed project is closed with it. A run about it and the run's chat, a task under a task, the lists of somebody who had a part in it, and the tasks one can name from outside.
// A chat for chosen people opens for exactly those people. A server that starts with runs and subtasks from before this rule puts them in their place.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { looks, ok, okAs, PEOPLE, providerFetch, world } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

type World = { d: Daemon };
const person = (id: string) => ({ kind: "person", id });
/** "yes", or the code and the sentence the caller is refused with */
const says = (w: World, who: string, cap: string, input: Record<string, unknown>): Promise<string> =>
  okAs(w.d, who, cap, input).then(
    () => "yes",
    (e: Error) => /"code\\?":\\?"([^"\\]+)/.exec(e.message)?.[1] ?? e.message,
  );
const settle = async (w: World) => void (await w.d.hooks?.pump?.());
const audience = async (w: World, recordId: string, to: "added" | "space") => {
  await ok(w.d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: to });
  await settle(w);
};
const task = async (w: World, title: string, more: object) =>
  String((await ok(w.d, "tasks.create", { title, assigned: person("usr_olivia"), ...more })).task.id);
const run = async (w: World, name: string, subject: { type: string; id: string }) =>
  String((await ok(w.d, "runs.start", { kind: "other", owner: "usr_olivia", name, subject })).runId);
const runChat = async (w: World, agentId: string, runId: string) =>
  String((await ok(w.d, "chat.start", { kind: "chat", scopeType: "run", scopeId: runId, agentIds: [agentId], title: "Run chat" })).thread.threadId);
const start = async (dir: string): Promise<World> => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  return { d: await boot(dir, looks, undefined, { providerFetch, session } as never) };
};

test("runs, their chats, subtasks and lists close and open with the project", async () => {
  const w = await world();
  try {
    const agentId = String((await newAgent(w.d, "Mira")).id);
    const { projectId, recordId } = (await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" })) as Record<string, string>;
    await ok(w.d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    const top = await task(w, "Zanzibar top", { recordId });
    const sub = await task(w, "Zanzibar sub", { parentTaskId: top });
    const deep = await task(w, "Zanzibar deep", { parentTaskId: sub });
    const noahs = await task(w, "Zanzibar for Noah", { recordId, assigned: person("usr_noah") });
    // filed only later: what is under it comes along
    const late = await task(w, "Zanzibar late", {});
    const lateSub = await task(w, "Zanzibar late sub", { parentTaskId: late });
    await ok(w.d, "tasks.update", { taskId: late, parentTaskId: top });
    const onRecord = await run(w, "Zanzibar run", { type: "record", id: recordId! });
    const onTask = await run(w, "Zanzibar task run", { type: "task", id: sub });
    const taskChat = String((await ok(w.d, "chat.start", { kind: "chat", scopeType: "task", scopeId: top, agentIds: [agentId], title: "Task chat" })).thread.threadId);
    const chats = [await runChat(w, agentId, onRecord), await runChat(w, agentId, onTask), taskChat];
    const quietRun = await run(w, "Zanzibar quiet run", { type: "record", id: recordId! });
    // the same things outside the project stay open
    const other = (await ok(w.d, "projects.create", { type: "project", title: "Open work" })) as Record<string, string>;
    const freeTask = await task(w, "Plain", { recordId: other["recordId"] });
    const freeRun = await run(w, "Plain run", { type: "task", id: freeTask });
    await settle(w);

    const wrong: string[] = [];
    const want = async (yes: boolean, who: string, when: string) => {
      for (const [cap, input] of [
        ...[top, sub, deep, late, lateSub, noahs].map((taskId) => ["tasks.get", { taskId }] as const),
        ...[onRecord, onTask].map((runId) => ["runs.get", { runId }] as const),
        ...chats.map((threadId) => ["chat.messages.list", { threadId }] as const),
        // starting a chat that is there already opens it
        ["chat.start", { kind: "chat", scopeType: "run", scopeId: onRecord, agentIds: [agentId] }] as const,
        ["chat.start", { kind: "chat", scopeType: "task", scopeId: top, agentIds: [agentId] }] as const,
      ]) {
        const got = await says(w, who, cap, input);
        if ((got === "yes") !== yes) wrong.push(`${when}: ${who} ${cap} ${JSON.stringify(input)} says ${got}`);
      }
    };
    await want(true, "usr_noah", "open");
    await audience(w, recordId!, "added");
    await want(true, "usr_olivia", "closed");
    await want(true, "usr_mia", "closed");
    await want(false, "usr_noah", "closed");
    // no chat yet, and somebody outside cannot be the one who starts it
    assert.notEqual(await says(w, "usr_noah", "chat.start", { kind: "chat", scopeType: "run", scopeId: quietRun, agentIds: [agentId] }), "yes");
    assert.equal((w.d.db!.all("SELECT id FROM chat_thread WHERE scopeId = ?", quietRun) as unknown[]).length, 0);
    for (const [cap, input] of [
      ["tasks.list", { scope: "all" }],
      ["tasks.list", { scope: "mine" }],
      ["tasks.my_work", {}],
      ["tasks.needs_you", {}],
      ["runs.list", { scope: "mine" }],
      ["search.query", { q: "zanzibar" }],
    ] as const)
      if (/zanzibar/i.test(JSON.stringify(await okAs(w.d, "usr_noah", cap, input)).replace('"zanzibar"', "")))
        wrong.push(`${cap} ${JSON.stringify(input)} still names closed work`);
    if (!JSON.stringify(await okAs(w.d, "usr_mia", "tasks.list", { scope: "all" })).includes(noahs)) wrong.push("Mia lost a task from her list");
    // from outside, a closed task answers like one that was never there
    const none = "tsk_zzzzzzzzzzzzzz";
    const own = String((await okAs(w.d, "usr_noah", "tasks.create", { title: "Noah's own", assigned: person("usr_noah") })).task.id);
    for (const [cap, input] of [
      ["tasks.create", (id: string) => ({ title: "x", assigned: person("usr_noah"), parentTaskId: id })],
      ["tasks.create", (id: string) => ({ title: "x", assigned: person("usr_noah"), dependsOn: [id] })],
      ["tasks.update", (id: string) => ({ taskId: own, parentTaskId: id })],
      ["tasks.dependencies.add", (id: string) => ({ taskId: own, dependsOnId: id })],
    ] as const) {
      const [closed, missing] = [await says(w, "usr_noah", cap, input(top)), await says(w, "usr_noah", cap, input(none))];
      if (closed === "yes" || closed !== missing) wrong.push(`${cap} tells a closed task (${closed}) from a missing one (${missing})`);
      if ((await says(w, "usr_noah", cap, input(freeTask))) !== "yes") wrong.push(`${cap} refuses an open task`);
    }
    for (const scopeId of [onRecord, onTask])
      if ((await says(w, "usr_noah", "chat.start", { kind: "chat", scopeType: "run", scopeId, agentIds: [agentId] })) === "yes")
        wrong.push("starting the chat of a closed run hands it out");
    if ((await says(w, "usr_noah", "runs.get", { runId: freeRun })) !== "yes") wrong.push("a run outside the project closed too");
    await audience(w, recordId!, "space");
    await want(true, "usr_noah", "open again");
    assert.deepEqual(wrong, []);
  } finally {
    await w.stop();
  }
});

test("a project chat for chosen people opens for those people, and stays theirs until they are taken out of it", async () => {
  const w = await world();
  try {
    const agentId = String((await newAgent(w.d, "Mira")).id);
    const { projectId, recordId } = (await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" })) as Record<string, string>;
    await ok(w.d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    await settle(w);
    const input = { kind: "chat", projectId, reach: "people", agentIds: [agentId], people: ["usr_mia"], title: "Just us", first: "zanzibar" };
    const count = () => (w.d.db!.all("SELECT id FROM chat_thread WHERE title = 'Just us'") as unknown[]).length;
    assert.notEqual(await says(w, "usr_olivia", "threads.start", { ...input, people: ["usr_tess"] }), "yes", "Tess is not on the project");
    assert.equal(count(), 0, "a refused start leaves no chat behind");
    const threadId = String((await ok(w.d, "threads.start", input)).thread.threadId);
    assert.equal(count(), 1);
    await settle(w);
    const seen = JSON.stringify(await okAs(w.d, "usr_mia", "chat.messages.list", { threadId }));
    assert.ok(seen.includes('zanzibar'), "Mia reads the first message");
    assert.notEqual(await says(w, "usr_noah", "chat.messages.list", { threadId }), "yes", "Noah was not chosen");
    await audience(w, recordId!, "added");
    await ok(w.d, "projects.members.remove", { projectId, principal: "usr_mia" });
    await settle(w);
    assert.equal(await says(w, "usr_mia", "chat.messages.list", { threadId }), "yes", "Mia was given this chat by name, not by the role");
    await ok(w.d, "threads.members.remove", { threadId, personId: "usr_mia" });
    await settle(w);
    assert.notEqual(await says(w, "usr_mia", "chat.messages.list", { threadId }), "yes", "taken out of the chat");
  } finally {
    await w.stop();
  }
});

test("a start puts runs and subtasks from before this rule in their place", async () => {
  const dir = seededDir();
  let w = await start(dir);
  try {
    const agentId = String((await newAgent(w.d, "Mira")).id);
    const { recordId } = (await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" })) as Record<string, string>;
    const top = await task(w, "Top", { recordId });
    const sub = await task(w, "Sub", { parentTaskId: top });
    const runId = await run(w, "Run", { type: "record", id: recordId! });
    const threadId = await runChat(w, agentId, runId);
    await audience(w, recordId!, "added");
    const space = (w.d.db!.all("SELECT id FROM access_resources WHERE type = 'space' AND parent_id IS NULL") as { id: string }[])[0]!.id;
    for (const id of [sub, runId, threadId]) {
      const row = (w.d.db!.all("SELECT id, type, label, owner_id FROM access_resources WHERE id = ?", id) as Record<string, unknown>[])[0]!;
      await w.d.log!.append({ type: "resource.created", sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: id, payload: { ...row, parent_id: space } });
    }
    await w.d.stop();
    w = await start(dir);
    await waitFor(async () => ((await says(w, "usr_olivia", "tasks.get", { taskId: sub })) === "yes" ? true : null), 20_000);
    const got: Record<string, string> = {};
    for (const [cap, input] of [["tasks.get", { taskId: sub }], ["runs.get", { runId }], ["chat.messages.list", { threadId }]] as const) {
      assert.equal(await says(w, "usr_olivia", cap, input), "yes", `${cap} for the owner`);
      got[cap] = await says(w, "usr_noah", cap, input);
    }
    assert.equal(Object.values(got).includes("yes"), false, JSON.stringify(got));
  } finally {
    await w.d.stop();
  }
});
