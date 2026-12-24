// On a booted server: closing a project closes its chats with it. Somebody outside it, also one who wrote there while it was open, no longer reads, finds, writes or hears of them; the people added keep them; opening the project again gives them back.
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent, waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("a closed project closes its main chat and its threads to everyone outside it", async () => {
  const w = await world();
  const d = w.d;
  try {
    const mira = await newAgent(d, "Mira");
    const made = await ok(d, "projects.create", { type: "project", title: "Fire Carl" });
    const projectId = String(made.projectId);
    const main = await waitFor(
      async () => ((await ok(d, "threads.list_with_state", { projectId, state: "all" })).threads[0]?.threadId as string) || null,
    );
    await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    const form = String(
      (await ok(d, "threads.start", { kind: "chat", projectId, agentIds: [mira.id], title: "Zanzibar form" })).thread.threadId,
    );
    const chats = { main, form };
    const reads = (who: string, threadId: string) =>
      okAs(d, who, "chat.messages.list", { threadId }).then(
        () => true,
        () => false,
      );
    const may = async (who: string, id: string) =>
      (await ok(d, "access.check", { principal: { kind: "person", id: who }, action: { level: "use" }, resource: { type: "thread", id } }))
        .decision.effect as string;
    const told = (who: string) =>
      d.db!.all("SELECT id FROM notifications_items WHERE person = ? AND kind LIKE '%mention%'", who).length;
    const set = (audience: string) =>
      ok(d, "access.audience_set", { resource: { type: "record", id: made.recordId }, audience });

    // the main chat is for the people added; a thread open to the project is for everyone who sees it, so Noah reads and writes there while the project is open
    for (const [name, threadId] of Object.entries(chats)) {
      await ok(d, "chat.post", { threadId, body: "zanzibar plan" });
      assert.equal(await reads("usr_noah", threadId), threadId === form, name + ": Noah while the project is open");
    }

    await okAs(d, "usr_noah", "chat.post", { threadId: form, body: "zanzibar, noted" });

    await set("added");
    await d.hooks?.pump?.();
    const wrong: string[] = [];
    const no = (what: string, bad: boolean) => { if (bad) wrong.push(what); };
    no("Noah sees the project", await okAs(d, "usr_noah", "projects.get", { projectId }).then(() => true, () => false));
    const before = told("usr_noah");
    for (const [name, threadId] of Object.entries(chats)) {
      no(name + ": Noah reads it", await reads("usr_noah", threadId));
      no(name + ": the access check says yes to Noah", (await may("usr_noah", threadId)) === "allow");
      for (const [cap, input] of [["threads.get", {}], ["chat.post", { body: "still here" }]] as Array<[string, object]>)
        no(name + ": " + cap, await okAs(d, "usr_noah", cap, { threadId, ...input }).then(() => true, () => false));
      assert.equal(await reads("usr_mia", threadId), true, name + ": Mia was added and keeps it");
      await ok(d, "chat.post", { threadId, body: "Please look", mentions: [{ kind: "person", id: "usr_noah" }] });
      await ok(d, "chat.post", { threadId, body: "Please look", mentions: [{ kind: "person", id: "usr_mia" }] });
    }
    await waitFor(async () => told("usr_mia") >= 1 || null);
    await d.hooks?.pump?.();
    no("a mention reaches Noah", told("usr_noah") !== before);
    no("search finds it", (await okAs(d, "usr_noah", "chat.history.search", { q: "zanzibar" })).hits.length > 0);
    for (const input of [{}, { state: "all" }, { projectId, state: "all" }]) {
      const said = await okAs(d, "usr_noah", "threads.list_with_state", input).then((r) => JSON.stringify(r), () => "");
      no("the list of threads names it " + JSON.stringify(input), said.includes(main) || said.includes(form) || said.includes("Zanzibar"));
    }
    assert.deepEqual(wrong, []);

    await set("space");
    await d.hooks?.pump?.();
    assert.equal(await reads("usr_noah", form), true, "open again with the project");
  } finally {
    await w.stop();
  }
});
