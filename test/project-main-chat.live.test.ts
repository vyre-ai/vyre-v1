// On a booted server: a project has one main chat that is its own, a thread started from a message there is one of the project's threads, and when it ends the main chat says so (2.0, one main chat with threads beside it).
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, newAgent, waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

test("a thread from a project's main chat stays in the project, says who has it, and reports back there when done", async () => {
  const w = await world();
  try {
    await newAgent(w.d, "Mira");
    const made = await ok(w.d, "projects.create", { type: "project", title: "New website" });
    const projectId = String(made.project?.id ?? made.projectId ?? made.id);
    let main = "";
    for (let i = 0; i < 100 && main === ""; i++) {
      await w.d.hooks?.pump?.();
      const listed = await ok(w.d, "threads.list_with_state", { projectId, state: "all" });
      main = (listed.threads[0]?.threadId as string | undefined) ?? "";
      if (main === "") await new Promise<void>((r) => setTimeout(r, 100));
    }
    assert.notEqual(main, "", "the main chat is the project's");
    const { message } = await ok(w.d, "chat.post", { threadId: main, body: "We need a contact form" });
    const { thread } = await ok(w.d, "chat.thread", { threadId: main, messageId: message.id ?? message.messageId });
    assert.equal(thread.projectId, projectId);
    await ok(w.d, "threads.update", { threadId: thread.threadId, title: "Contact form" });
    const open = (await ok(w.d, "threads.list_with_state", { projectId })).threads as Array<{
      threadId: string;
      line: string;
    }>;
    const row = open.find((t) => t.threadId === thread.threadId);
    assert.ok(row && row.line.length > 0, "the thread is listed with its one line");
    await ok(w.d, "threads.close", { threadId: thread.threadId });
    const after = (await ok(w.d, "chat.messages.list", { threadId: main })).messages as Array<{ body: string }>;
    assert.ok(
      after.some((m) => m.body === "Contact form is done."),
      JSON.stringify(after.map((m) => m.body)),
    );
    const done = after.find((m) => m.body === "Contact form is done.") as {
      blocks?: Array<{ data: { target?: unknown; reach?: string } }>;
    };
    assert.deepEqual(
      done.blocks?.[0]?.data.target,
      { type: "thread", id: thread.threadId },
      "the line opens the thread",
    );
    assert.notEqual(done.blocks?.[0]?.data.reach, "none", "and its reader may open it");
    // the button on a message: the new thread is the project's too; narrowed to some people, the main chat neither names nor links it
    const next = (
      await ok(w.d, "threads.continue_from", { threadId: main, messageId: message.id ?? message.messageId })
    ).thread;
    const all = (await ok(w.d, "threads.list_with_state", { projectId })).threads as Array<{ threadId: string }>;
    assert.ok(
      all.some((t) => t.threadId === next.threadId),
      "it is in the project's list",
    );
    const pay = (
      await ok(w.d, "threads.continue_from", {
        threadId: main,
        messageId: message.id ?? message.messageId,
        title: "Pay review",
        reach: "people",
      })
    ).thread;
    const said = JSON.stringify((await ok(w.d, "chat.messages.list", { threadId: main })).messages);
    assert.ok(
      !said.includes("Pay review") && !said.includes(pay.threadId),
      "the main chat keeps the private thread to itself",
    );
  } finally {
    await w.stop();
  }
});

test("a private thread beside the main chat is closed to the rest of the project, and the lines threads leave there ask for nothing", async () => {
  const w = await world();
  const d = w.d;
  try {
    const lead = await newAgent(d, "Mira");
    const { projectId } = await ok(d, "projects.create", { type: "project", title: "New website", lead: lead.id });
    const mainOf = async () =>
      ((await ok(d, "threads.list_with_state", { projectId, state: "all" })).threads[0]?.threadId ?? "") as string;
    const main = await waitFor(async () => (await mainOf()) || null);
    await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    const say = async (threadId: string, body: string) => {
      const { message } = await ok(d, "chat.post", { threadId, body });
      return String(message.id ?? message.messageId);
    };
    const turns = () => d.db!.all("SELECT turn_id FROM engine_turns WHERE thread_id = ?", main).length;
    const asked = () =>
      (d.db!.all("SELECT target FROM gate_grants") as Array<{ target: string | null }>).map((r) => r.target ?? "");

    const first = await say(main, "We need a contact form");
    await waitFor(async () => turns() === 1 || null);
    const t = (
      await ok(d, "threads.continue_from", {
        threadId: main,
        messageId: first,
        title: "Send an email to bob@example.com",
      })
    ).thread;
    await ok(d, "threads.close", { threadId: t.threadId });
    // events are handled in order, so once this one is through, the two lines before it were too
    await say(main, "Send an email to eve@example.com");
    await waitFor(async () => (asked().some((x) => x.includes("eve@example.com")) && turns() >= 2) || null);
    assert.ok(
      !asked().some((x) => x.includes("bob@example.com")),
      `a thread's name is not a request: ${JSON.stringify(asked())}`,
    );
    assert.equal(turns(), 2, "the lead answers the two messages and neither line");

    const about = await say(main, "About pay");
    const pay = (
      await ok(d, "threads.continue_from", { threadId: main, messageId: about, title: "Pay review", reach: "people" })
    ).thread;
    await say(pay.threadId, "salary is 90");
    assert.ok(
      (await okAs(d, "usr_mia", "chat.messages.list", { threadId: main })).messages.length > 0,
      "Mia reads the main chat",
    );
    const shut = async (cap: string, input: Record<string, unknown>) =>
      assert.rejects(okAs(d, "usr_mia", cap, { threadId: pay.threadId, ...input }), /permission\.not_found/, cap);
    const closed = async () => {
      await shut("threads.get", {});
      await shut("chat.messages.list", {});
      await shut("chat.post", { body: "hello" });
    };
    await closed();
    const mine = (await okAs(d, "usr_mia", "chat.thread", { threadId: main, messageId: about })).thread;
    assert.notEqual(mine.threadId, pay.threadId, "pressing reply does not hand over the private thread");
    await closed();

    // searching what was said: by a word, by the message itself, and by a reply under it
    const secret = await say(pay.threadId, "zanzibar salary is 91");
    const under = (await ok(d, "chat.thread", { threadId: pay.threadId, messageId: secret })).thread;
    const reply = await say(under.threadId, "zanzibar reply is 92");
    const none = async () => {
      for (const input of [{ q: "zanzibar" }, { ref: secret }, { ref: reply }])
        assert.deepEqual((await okAs(d, "usr_mia", "chat.history.search", input)).hits, [], JSON.stringify(input));
    };
    assert.equal((await ok(d, "chat.history.search", { q: "zanzibar" })).hits.length, 2, "its own person finds both");
    await none();
    // taken out of the project, it stays with the people who were in it
    await ok(d, "threads.move", { threadId: pay.threadId, projectId: null });
    await closed();
    await assert.rejects(
      okAs(d, "usr_mia", "chat.messages.list", { threadId: under.threadId }),
      /permission\.not_found/,
    );
    await none();
    assert.ok(
      (await ok(d, "chat.messages.list", { threadId: pay.threadId })).messages.length > 0,
      "its own person still reads it",
    );
  } finally {
    await w.stop();
  }
});

test("a thread open to the whole project opens for everybody in it, and for nobody who cannot see the project", async () => {
  const w = await world();
  const d = w.d;
  try {
    const mira = await newAgent(d, "Mira");
    const { projectId } = await ok(d, "projects.create", { type: "project", title: "New website" });
    await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    const { thread } = await ok(d, "threads.start", {
      kind: "chat",
      projectId,
      agentIds: [mira.id],
      title: "Contact form",
    });
    const threadId = String(thread.threadId);
    await ok(d, "chat.post", { threadId, body: "First draft is up" });
    const read = async (who: string) =>
      (await okAs(d, who, "chat.messages.list", { threadId })).messages as Array<{ body: string }>;
    assert.ok(
      (await read("usr_mia")).some((m) => m.body === "First draft is up"),
      "Mia is in the project",
    );
    // she only reads it through the project: a mention still reaches her, and never someone who cannot see the project
    const told = (who: string) =>
      d.db!.all("SELECT id FROM notifications_items WHERE person = ? AND kind LIKE \u0027%mention%\u0027", who).length;
    const mention = (id: string) =>
      ok(d, "chat.post", { threadId, body: "Please look", mentions: [{ kind: "person", id }] });
    await mention("usr_tess");
    await mention("usr_mia");
    await waitFor(async () => told("usr_mia") === 1 || null);
    assert.equal(told("usr_tess"), 0, "Tess, a guest, is not told");
    await okAs(d, "usr_mia", "chat.post", { threadId, body: "Looks good" });
    const seen = async (who: string) =>
      okAs(d, who, "projects.get", { projectId }).then(
        () => true,
        () => false,
      );
    assert.equal(await seen("usr_tess"), false, "Tess, a guest, does not see the project");
    for (const who of ["usr_noah", "usr_sana", "usr_tess"]) {
      const inside = await seen(who);
      const opens = await read(who).then(
        () => true,
        () => false,
      );
      assert.equal(opens, inside, `${who} opens the thread exactly when the project is theirs to see`);
    }
    const pay = (
      await ok(d, "threads.start", {
        kind: "chat",
        projectId,
        agentIds: [mira.id],
        title: "Pay review",
        reach: "people",
      })
    ).thread;
    await assert.rejects(
      okAs(d, "usr_mia", "chat.messages.list", { threadId: pay.threadId }),
      /permission\.not_found/,
      "one for some people is closed to her",
    );
  } finally {
    await w.stop();
  }
});

test("in a project no agent leads, a message naming nobody is answered by the writer's own Assistant, and without one nothing is made up", async () => {
  const w = await world();
  const d = w.d;
  try {
    const gone = await newAgent(d, "Mira");
    const { projectId } = await ok(d, "projects.create", { type: "project", title: "New website", lead: gone.id });
    const main = await waitFor(
      async () =>
        ((await ok(d, "threads.list_with_state", { projectId, state: "all" })).threads[0]?.threadId ?? null) as
          | string
          | null,
    );
    // a project always has a lead: the agent goes only once a person leads it
    await assert.rejects(ok(d, "projects.members.remove", { projectId, principal: gone.id }), /last_lead/);
    await ok(d, "projects.members.set", { projectId, principal: "usr_olivia", role: "lead" });
    await ok(d, "projects.members.remove", { projectId, principal: gone.id });
    const agents = async () =>
      (await ok(d, "threads.get", { threadId: main })).thread.agents as Array<{ agentId: string; mode: string }>;
    assert.deepEqual(await agents(), [], "no agent leads it now");
    const turnsOf = (agentId: string) =>
      d.db!.all("SELECT turn_id FROM engine_turns WHERE agent_id = ?", agentId).length;
    const seen = () =>
      JSON.stringify([
        d.db!.all("SELECT turn_id, agent_id, state, error, retry_of FROM engine_turns"),
        hostLog(d),
      ]).slice(0, 4000);

    await ok(d, "chat.post", { threadId: main, body: "Can someone look at the form?" });
    assert.deepEqual(await agents(), [], "no Assistant: nobody is brought in");
    // what the line on screen does: the person picks a lead, who then answers the message they were on
    const { message: waiting } = await ok(d, "chat.post", { threadId: main, body: "Who has the header?" });
    const nia = await newAgent(d, "Nia");
    await ok(d, "projects.members.set", { projectId, principal: nia.id, role: "lead" });
    assert.deepEqual(
      (await agents()).map((a) => [a.agentId, a.mode]),
      [[nia.id, "lead"]],
    );
    await ok(d, "chat.post", {
      threadId: main,
      body: "@Nia",
      mentions: [{ kind: "agent", id: nia.id }],
      replyTo: waiting.id ?? waiting.messageId,
    });
    await waitFor(async () => turnsOf(nia.id) > 0 || null, 40_000, seen);
    assert.equal(turnsOf(nia.id), 1, "answered once");
    await ok(d, "projects.members.remove", { projectId, principal: nia.id });

    // her Assistant, as her account makes one
    const pip = await newAgent(d, "Pip");
    d.db!.run("UPDATE agents_agent SET kind = ?, ownerId = ?, chiefAt = 1 WHERE id = ?", "assistant", "usr_olivia", pip.id);
    await ok(d, "chat.post", { threadId: main, body: "And the footer, can someone check it?" });
    await waitFor(async () => turnsOf(pip.id) > 0 || null, 40_000, seen);
    assert.equal(turnsOf(pip.id), 1, "answered once");
    assert.deepEqual(
      (await agents()).map((a) => [a.agentId, a.mode]),
      [[pip.id, "listen"]],
    );
    // the screens read this to know that somebody answers, and ask for no lead
    const rows = (await ok(d, "chat.messages.list", { threadId: main, limit: 20 })).messages as Array<{
      body: string;
      mentions?: Array<{ id: string }>;
    }>;
    const named = (start: string) => (rows.find((r) => r.body.startsWith(start))?.mentions ?? []).map((m) => m.id);
    assert.deepEqual([named("Can someone"), named("And the footer")], [[], [pip.id]]);
  } finally {
    await w.stop();
  }
});

test("everybody in a project is answered by their own Assistant, in a new project and in one its maker's Assistant still leads", async () => {
  const w = await world();
  const d = w.d;
  try {
    // each has their own Assistant, as their account makes one
    const assistant = async (name: string, who: string) => {
      const a = await newAgent(d, name);
      d.db!.run("UPDATE agents_agent SET kind = ?, ownerId = ?, chiefAt = 1 WHERE id = ?", "assistant", who, a.id);
      return a.id;
    };
    const olivias = await assistant("Pip", "usr_olivia");
    const mias = await assistant("Bo", "usr_mia");
    const start = async (title: string) => {
      const { projectId } = await ok(d, "projects.create", { type: "project", title });
      await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
      return waitFor(
        async () =>
          ((await ok(d, "threads.list_with_state", { projectId, state: "all" })).threads[0]?.threadId ?? null) as
            | string
            | null,
      );
    };
    const seats = (threadId: string) =>
      (
        d.db!.all("SELECT agentId, mode FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL", threadId) as Array<{
          agentId: string;
          mode: string;
        }>
      ).map((a) => [a.agentId, a.mode]);
    const turns = (threadId: string) =>
      d.db!.all("SELECT agent_id, state, error FROM engine_turns WHERE thread_id = ? ORDER BY rowid", threadId) as Array<{
        agent_id: string;
        state: string;
        error: string | null;
      }>;
    const answered = async (who: string, threadId: string, body: string) => {
      const before = turns(threadId).length;
      await okAs(d, who, "chat.post", { threadId, body });
      await waitFor(
        async () => (turns(threadId).length > before && turns(threadId).every((t) => t.state === "completed" || t.state === "failed")) || null,
        40_000,
        () => JSON.stringify([turns(threadId), hostLog(d)]).slice(0, 4000),
      );
      return turns(threadId).slice(before).map((t) => [t.agent_id, t.state]);
    };

    const fresh = await start("New website");
    assert.deepEqual(seats(fresh), [], "nobody's Assistant leads a new project");
    assert.deepEqual(await answered("usr_mia", fresh, "Who looks at the form?"), [[mias, "completed"]]);
    assert.deepEqual(await answered("usr_olivia", fresh, "And the footer?"), [[olivias, "completed"]]);

    const old = await start("Old website");
    await ok(d, "threads.add_agent", { threadId: old, agentId: olivias, mode: "lead" });
    assert.deepEqual(await answered("usr_olivia", old, "Is it live?"), [[olivias, "completed"]]);
    assert.deepEqual(await answered("usr_mia", old, "Who looks at the form?"), [[mias, "completed"]], "hers, and only hers");
    assert.deepEqual(await answered("usr_olivia", old, "And the footer?"), [[olivias, "completed"]]);
  } finally {
    await w.stop();
  }
});
