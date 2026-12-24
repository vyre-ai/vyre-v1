// On a booted server: what was in a project before it closed closes with it. The chat of a run, a chat of the project that people outside it were in, a task that is older than the project, and a task whose link to the project is taken off.
// A server that starts with tasks and chats from before that rule puts them in their place.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { looks, ok, okAs, PEOPLE, providerFetch, world } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

const asks = (w: { d: Daemon }) => (who: string, cap: string, input: Record<string, unknown>) =>
  okAs(w.d, who, cap, input).then(
    () => true,
    () => false,
  );
const close = async (w: { d: Daemon }, recordId: string) => {
  await ok(w.d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
  await w.d.hooks?.pump?.();
};
const chatOf = async (w: { d: Daemon }, taskId: string) =>
  String(await waitFor(async () => ((await ok(w.d, "tasks.get", { taskId })).task.threadId as string) || null));
/** A server on this folder, where each seeded person signs in as themselves; the same folder again is a restart. */
const start = async (dir: string): Promise<{ d: Daemon }> => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  return { d: await boot(dir, looks, undefined, { providerFetch, session } as never) };
};

test("a closed project closes the chat of its run and the chats people outside it were in", async () => {
  const w = await world();
  try {
    const can = asks(w);
    const made = await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" });
    const projectId = String(made.projectId);
    const recordId = String(made.recordId);
    // Tess is a guest of the Space and Mia a member of it; both have a role in the project
    for (const who of ["usr_tess", "usr_mia"]) await ok(w.d, "projects.members.set", { projectId, principal: who, role: "member" });
    const agentId = String((await newAgent(w.d, "Mira")).id);
    const newRun = async (name: string) => String((await ok(w.d, "runs.start", { kind: "other", owner: "usr_olivia", name })).runId);
    const inside = await newRun("Inside");
    const run = async (id: string, more: object) =>
      String((await ok(w.d, "chat.start", { kind: "chat", agentIds: [agentId], scopeType: "run", scopeId: id, title: "Zanzibar run", ...more })).thread.threadId);
    const inProject = await run(inside, { recordId });
    const plain = await run(await newRun("Outside"), {});
    const chat = String((await okAs(w.d, "usr_noah", "threads.start", { kind: "chat", agentIds: [agentId], projectId, title: "Zanzibar talk" })).thread.threadId);
    const shared = String((await ok(w.d, "threads.start", { kind: "chat", agentIds: [agentId], projectId, title: "Zanzibar plan" })).thread.threadId);
    await ok(w.d, "threads.members.add", { threadId: shared, personId: "usr_noah" });
    // the run's chat hangs under the project's main chat, which is for the people added, so Noah never had it; the other two are his while the project is open
    for (const threadId of [inProject, chat, shared]) {
      await ok(w.d, "chat.post", { threadId, body: "zanzibar" });
      assert.equal(await can("usr_noah", "chat.messages.list", { threadId }), threadId !== inProject, "while it is open");
    }
    await close(w, recordId);

    const wrong: string[] = [];
    const want = async (yes: boolean, who: string, what: string, threadId: string) => {
      for (const [cap, input] of [
        ["chat.messages.list", { threadId }],
        ["threads.get", { threadId }],
        ["chat.post", { threadId, body: "still here" }],
      ] as const)
        if ((await can(who, cap, input)) !== yes) wrong.push(`${who} ${cap} on ${what} should be ${yes}`);
      const list = JSON.stringify(await okAs(w.d, who, "threads.list", {}).catch(() => ""));
      if (!yes && list.includes(threadId)) wrong.push(`${who} has ${what} in the list of chats`);
    };
    for (const [what, id] of [["the run's chat", inProject], ["the chat they started", chat], ["the chat they were in", shared]] as const) {
      await want(true, "usr_olivia", what, id);
      await want(true, "usr_mia", what, id);
      if (id !== inProject) await want(true, "usr_tess", what, id); // the chat of a run is not for guests of the Space, before or after the closing
      await want(false, "usr_noah", what, id);
    }
    if (await can("usr_noah", "chat.start", { kind: "chat", agentIds: [agentId], scopeType: "run", scopeId: inside }))
      wrong.push("starting the run's chat again hands it out");
    for (const cap of ["search.query", "chat.history.search"])
      for (const id of [inProject, chat, shared])
        if (JSON.stringify(await okAs(w.d, "usr_noah", cap, { q: "zanzibar" })).includes(id)) wrong.push(`${cap} finds ${id === inProject ? "the run's chat" : id === chat ? "the chat they started" : "the chat they were in"}`);
    for (const [cap, input] of [["chats.sidebar", {}], ["chats.sidebar", { filter: "unread" }], ["chat.recent", {}], ["threads.list", { mine: true }]] as const) {
      const list = JSON.stringify(await okAs(w.d, "usr_noah", cap, input));
      for (const id of [inProject, chat, shared]) if (list.includes(id)) wrong.push(`${cap} ${JSON.stringify(input)} lists a closed chat`);
    }
    if (!(await can("usr_noah", "chat.messages.list", { threadId: plain }))) wrong.push("a run in no project closed too");
    for (const who of ["usr_tess", "usr_mia"]) {
      await ok(w.d, "projects.members.remove", { projectId, principal: who });
      await w.d.hooks?.pump?.();
      for (const id of [inProject, chat, shared]) await want(false, who, "a chat, after the role ended,", id);
    }
    await ok(w.d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "space" });
    await w.d.hooks?.pump?.();
    for (const id of [chat, shared]) await want(true, "usr_noah", "a chat, open again with the project,", id);
    assert.deepEqual(wrong, []);
  } finally {
    await w.stop();
  }
});

test("tasks from before the project, before this rule, or taken out of the project are closed with it", async () => {
  const dir = seededDir();
  let w = await start(dir);
  try {
    const task = async (title: string, recordId: string) => {
      const id = String((await ok(w.d, "tasks.create", { title, recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id);
      return { title, taskId: id, threadId: await chatOf(w, id) };
    };
    const made = await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" });
    const recordId = String(made.recordId);
    const old = await task("From before this rule", recordId);
    const free = await task("Taken out of the project", recordId);
    // a page made on the Records screen becomes a project at the next start, so its task is older than the project
    const page = String((await ok(w.d, "records.create", { type: "project", fields: { title: "Older page" } })).record.id);
    const older = await task("Older than its project", page);
    const shutPage = String((await ok(w.d, "records.create", { type: "project", fields: { title: "Older page, closed" } })).record.id);
    const olderShut = await task("Older than its project, on a closed page", shutPage);
    const rows = (rec = page) => w.d.db!.all("SELECT projectId FROM projects_project WHERE recordId = ?", rec) as { projectId: string }[];
    assert.equal(rows().length + rows(shutPage).length, 0, "the pages are no projects yet");
    await ok(w.d, "projects.members.set", { projectId: made.projectId, principal: "usr_tess", role: "member" });
    await close(w, recordId);
    await close(w, shutPage);
    await ok(w.d, "tasks.links.remove", { taskId: free.taskId, recordId });
    // what a server from before this rule wrote down: the task and its chat right under the Space
    for (const id of [old.taskId, old.threadId]) {
      const row = (w.d.db!.all("SELECT id, type, label, owner_id FROM access_resources WHERE id = ?", id) as Record<string, unknown>[])[0]!;
      const space = (w.d.db!.all("SELECT id FROM access_resources WHERE type = 'space' AND parent_id IS NULL") as { id: string }[])[0]!.id;
      await w.d.log!.append({ type: "resource.created", sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: id, payload: { ...row, parent_id: space } });
    }
    await w.d.stop();

    w = await start(dir);
    const projectId = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const id = rows()[0]?.projectId;
      return id !== undefined && (await asks(w)("usr_olivia", "projects.get", { projectId: id })) ? id : null;
    }, 20_000);
    await waitFor(async () => rows(shutPage)[0]?.projectId ?? null, 20_000);
    await close(w, page);
    const can = asks(w);
    const wrong: string[] = [];
    const want = async (who: string, yes: boolean, t: typeof old, when: string) => {
      if ((await can(who, "tasks.get", { taskId: t.taskId })) !== yes) wrong.push(`${when}: ${who} task "${t.title}" should be ${yes}`);
      if ((await can(who, "chat.messages.list", { threadId: t.threadId })) !== yes) wrong.push(`${when}: ${who} chat of "${t.title}" should be ${yes}`);
    };
    for (const t of [old, free]) {
      await want("usr_olivia", true, t, "closed");
      await want("usr_tess", true, t, "closed");
      await want("usr_noah", false, t, "closed");
    }
    // a page that became a project by itself has nobody with a role in it, so its tasks are asked for their place: inside the project, open to their maker, closed to the others
    for (const [t, prj] of [[older, projectId], [olderShut, String(rows(shutPage)[0]!.projectId)]] as const) {
      const at = w.d.db!.all("SELECT parent_id FROM access_resources WHERE id = ?", t.taskId) as { parent_id: string }[];
      if (at[0]?.parent_id !== prj) wrong.push(`task "${t.title}" is not in its project`);
      await want("usr_olivia", true, t, "closed");
      await want("usr_noah", false, t, "closed");
    }
    await ok(w.d, "projects.members.remove", { projectId: made.projectId, principal: "usr_tess" });
    for (const t of [old, free]) await want("usr_tess", false, t, "role ended");
    assert.deepEqual(wrong, []);
  } finally {
    await w.d.stop();
  }
});
