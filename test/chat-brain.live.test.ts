// The turn context on a booted daemon (CHAT-DESIGN "The turn"): what an agent is told before it answers. Nothing inside the daemon is faked; the model vendor stand-in answers with the prompt
// a CLI engine is sent for the turn (agent/src/drivers/cli/prompt.ts), so what the engine put in front of the model is what the reply says. A Vault request and the asker's time zone are here too; long sessions, API chats and
// the reviewer seat are in chat-brain.sessions.live.test.ts; both boot through test/support/live.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultPrompt } from "../agent/src/drivers/cli/prompt.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";
import { boot, call, connect, makeAgent, post, say, sayAuto, scriptedModel, seededDir } from "./support/live.ts";
import { waitFor } from "./support/eco-live.ts";

const standIn: OpenSession = async () =>
  ({
    warm: true,
    async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
      yield { type: "text", text: defaultPrompt(input, true) };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  }) as EngineSession;

test("turn context: identity, where, skills, what the agent can do here and the time reach the engine, with real names", async () => {
  const d = await boot(seededDir(), standIn);
  try {
    await connect(d);
    const id = await makeAgent(d, "Intake", "You answer intake questions.");
    const { reply, threadId } = await say(d, id, "hello", "ctx1");
    const front = /<vyre-context>\n([\s\S]*?)\n<\/vyre-context>/.exec(reply)?.[1] ?? "";
    assert.ok(front !== "", reply);
    assert.match(
      front,
      new RegExp(`^You are Intake \\(agentId ${id}\\), an agent in Vyre\\. You answer intake questions\\.`),
    );
    assert.match(front, /Your AGENT\.md:\n# Intake/);
    assert.match(front, /Where you are:\nSpace: Core \(team\)\./);
    assert.match(front, new RegExp(`threadId ${threadId}\\. This is a chat\\.`));
    assert.match(front, /You are talking with Olivia Park \(usr_olivia; /, "the person is named, not only an id");
    assert.match(front, /Working in Vyre \(always loaded\):\n# Working in Vyre/, "the manual is in front of the agent");
    // the index lists every built-in skill by name, sorted: about-vyre (added with the product self-knowledge) now comes first, agent-computer right after it
    assert.match(
      front,
      /Other skills, by name\. When one fits what you are doing, load it with load_skill \{name\}[^\n]*:\n- about-vyre: [^\n]*\n- agent-computer: /,
    );
    assert.match(front, /agents_routine_save/);
    assert.match(front, /Vault: no items are set for you/);
    assert.match(
      front,
      /\nIt is \w+day, \d+ \w+ 20\d\d, \d\d:\d\d \([A-Za-z/_]+\)\. That is UTC[+-]\d+(:\d\d)?\. The person's time zone is [A-Za-z/_]+: say times in it\..*call time_convert[^\n]*yourself\.$/,
    );
    assert.ok(reply.endsWith("hello"), "the person's words come last");
    assert.doesNotMatch(reply, /sk-ant-/, "no key in the context");
  } finally {
    await d.stop();
  }
});

test("loops: an agent sets, lists, changes and stops its own schedules and watchers from chat, and they show on its page", async () => {
  // The model reads the context (it must name the routine tools), finds the tool with tool_search and acts for itself. Each branch is what a model does for that ask.
  type Routine = {
    routineId: string;
    title: string;
    cron?: string;
    kind?: string;
    enabled: boolean;
    watch?: { channelId: string };
  };
  const model = scriptedModel(async function* (input, run) {
    const text = input.trigger?.body ?? "";
    const can = input.context?.sections.find((x) => x.id === "can")?.text ?? "";
    if (!/agents_routine_save/.test(can) || !/agents_routines_list/.test(can)) {
      yield { type: "text", text: "the context did not name the routine tools" };
      return;
    }
    yield* run("tool_search", { query: "routine schedule watcher for myself" });
    const agentId = input.agent.id;
    if (/every Monday/.test(text)) {
      const r = yield* run("agents_routine_save", {
        agentId,
        title: "Overdue invoices",
        cron: "0 9 * * 1",
        tz: "Asia/Karachi",
        prompt: "Send the asker the list of overdue invoices.",
        idempotencyKey: "rt-1",
      });
      yield { type: "text", text: r.ok ? "scheduled" : `FAILED ${JSON.stringify(r.content)}` };
    } else if (/^watch /.test(text)) {
      const channelId = /(chn_[a-z0-9]+)/.exec(text)?.[1] ?? "";
      const r = yield* run("agents_routine_save", {
        agentId,
        title: "Triage intake",
        kind: "watch",
        watch: { on: "message", channelId },
        prompt: "Read the new message and tag it.",
        idempotencyKey: "rt-2",
      });
      yield { type: "text", text: r.ok ? "watching" : `FAILED ${JSON.stringify(r.content)}` };
    } else if (/Tuesday/.test(text)) {
      const list = yield* run("agents_routines_list", { agentId });
      const rows =
        (list.content as { data?: { routines?: Array<{ routineId: string; title: string }> } }).data?.routines ?? [];
      const mine = rows.find((x) => x.title === "Overdue invoices");
      const r = yield* run("agents_routine_save", {
        agentId,
        routineId: mine?.routineId,
        title: "Overdue invoices",
        cron: "0 9 * * 2",
        tz: "Asia/Karachi",
        prompt: "Send the asker the list of overdue invoices.",
        idempotencyKey: "rt-3",
      });
      yield { type: "text", text: r.ok ? "moved to Tuesday" : `FAILED ${JSON.stringify(r.content)}` };
    } else if (/stop the watcher/.test(text)) {
      const list = yield* run("agents_routines_list", { agentId });
      const rows =
        (list.content as { data?: { routines?: Array<{ routineId: string; kind?: string }> } }).data?.routines ?? [];
      const w = rows.find((x) => x.kind === "watch");
      const r = yield* run("agents_routine_delete", { agentId, routineId: w?.routineId });
      yield { type: "text", text: r.ok ? "stopped" : `FAILED ${JSON.stringify(r.content)}` };
    }
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const id = await makeAgent(d, "Biller", "You chase invoices.");
    const chan = await call(d, "channels.create", { name: "intake", visibility: "invite", idempotencyKey: "cb-chan" });
    assert.equal(chan.status, 200, JSON.stringify(chan.data));
    const channelId = chan.data.channel.channelId as string;
    const list = async (): Promise<Routine[]> =>
      (await call(d, "agents.routines.list", { agentId: id })).data.routines as Routine[];

    const first = await sayAuto(d, id, "every Monday 9am send me the overdue invoices", "loop1");
    assert.equal(first.reply, "scheduled");
    assert.deepEqual(
      (await list()).map((r) => [r.title, r.cron, r.enabled]),
      [["Overdue invoices", "0 9 * * 1", true]],
    );

    const second = await post(d, first.threadId, id, `watch ${channelId} for new messages and tag them`, "loop2");
    assert.equal(second.trim(), "watching");
    const both = await list();
    assert.equal(both.length, 2);
    assert.ok(
      both.some((r) => r.kind === "watch" && r.watch?.channelId === channelId),
      JSON.stringify(both),
    );

    const third = await post(d, first.threadId, id, "make the invoices go out on Tuesday instead", "loop3");
    assert.equal(third.trim(), "moved to Tuesday");
    const after = await list();
    assert.equal(after.length, 2, "changed in place, not copied");
    assert.equal(after.find((r) => r.title === "Overdue invoices")?.cron, "0 9 * * 2");

    const fourth = await post(d, first.threadId, id, "stop the watcher", "loop4");
    assert.equal(fourth.trim(), "stopped");
    assert.deepEqual(
      (await list()).map((r) => r.title),
      ["Overdue invoices"],
    );
  } finally {
    await d.stop();
  }
});

test("screen context: what the person had open reaches the agent with the focus skill of the place, only for the message that carried it", async () => {
  const d = await boot(seededDir(), standIn);
  try {
    await connect(d);
    const id = await makeAgent(d, "Intake");
    const first = await say(d, id, "hello", "scr0");
    assert.doesNotMatch(first.reply, /On the person's screen/, "a plain chat has no screen");
    assert.doesNotMatch(first.reply, /Focus for this place/);
    const screen = {
      place: "records",
      title: "Contacts",
      open: [{ type: "record", id: "rec_demo1", title: "Maya Chen" }],
      filters: { stage: "New" },
      rows: { shown: 25, total: 137, sample: ["Maya Chen, New"] },
      actions: ["records.update"],
    };
    const reply = await post(d, first.threadId, id, "who is this?", "scr1", { screen });
    // the screen is words from the client and from whoever wrote the records, so it sits in a framed block (labelFrame): the title, the frame's begin line with its code, then what the person had open
    assert.match(
      reply,
      /On the person's screen:\n[^\n]*\n\[screen words (\w+) begin\]\nThe person is in records, on "Contacts"\.[\s\S]*?\[screen words \1 end\]/,
    );
    assert.match(reply, /Open: record rec_demo1 "Maya Chen"\./);
    assert.match(reply, /Rows on screen: 25 of 137\./);
    assert.match(reply, /Focus for this place:\nfocus-records\n/);
    assert.match(reply, /Call `schema_describe` for the type\./);
    const loaded = await call(d, "agents.builtin_skill.get", { name: "focus-vault" });
    assert.equal(loaded.status, 200, JSON.stringify(loaded.data));
    assert.match(loaded.data.body, /You never see a value/);
    assert.equal((await call(d, "agents.builtin_skill.get", { name: "../etc/passwd" })).status, 422);
    assert.equal((await call(d, "agents.builtin_skill.get", { name: "no-such-skill" })).status, 404);
    const next = await post(d, first.threadId, id, "thanks", "scr2");
    const head = (r: string): string => r.slice(0, r.indexOf("</vyre-context>"));
    assert.doesNotMatch(head(next), /On the person's screen/, "the next message, sent without a screen, has none");
    assert.match(head(reply), /On the person's screen/);
    const got = await call(d, "chat.screen.get", { threadId: first.threadId });
    assert.equal(got.data.screen.place, "records");
  } finally {
    await d.stop();
  }
});

test("settings: an agent reads the asker's time zone, and changing it waits for that person's yes, which makes the change", async () => {
  const model = scriptedModel(async function* (input, run) {
    yield* run("tool_search", { query: "settings get set" });
    const r = yield* run("settings_get", { key: "profile.timezone" });
    if (input.trigger?.body?.includes("change")) yield* run("settings_set", { key: "profile.timezone", value: "UTC", idempotencyKey: "tz-w" });
    yield { type: "text", text: (r.content as { data?: { row?: { value?: string } } }).data?.row?.value ?? "none" };
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Clock");
    await call(d, "settings.set", { key: "profile.timezone", value: "Asia/Karachi" });
    assert.equal((await sayAuto(d, agent, "what is my zone", "tz")).reply, "Asia/Karachi");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent], idempotencyKey: "tz2-start" })).data.thread.threadId;
    await call(d, "chat.post", { threadId, body: "change my zone to UTC", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "tz2-post" });
    const asked = await waitFor(async () => ((await call(d, "tasks.needs_you", {})).data.items as Array<{ task: { id: string; title: string } }>)[0] ?? null);
    assert.equal(asked.task.title, "Clock wants to change your time zone from Asia/Karachi to UTC");
    assert.equal((await call(d, "settings.get", { key: "profile.timezone" })).data.row.value, "Asia/Karachi");
    const yes = await call(d, "tasks.act", { taskId: asked.task.id, action: "approve", idempotencyKey: "tz2-yes" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    assert.equal((await call(d, "settings.get", { key: "profile.timezone" })).data.row.value, "UTC");
  } finally {
    await d.stop();
  }
});

test("vault: an agent's request for a key reaches a real person as a task, and approving it gives the agent Use without ever showing the value", async () => {
  const model = scriptedModel(async function* (input, run) {
    const folder = /folder (vfd_[a-z0-9]+)/.exec(input.trigger?.body ?? "")?.[1];
    // vault_request is found with tool_search, as a model finds it (vault_connect is the listed tool for a service)
    yield* run("tool_search", { query: "vault request key" });
    const r = yield* run("vault_request", {
      name: "Mailchimp_Key",
      reason: "Export the client list",
      ...(folder ? { folderId: folder } : {}),
      idempotencyKey: "vr-1",
    });
    yield {
      type: "text",
      text: r.ok
        ? `asked ${JSON.stringify((r.content as { data?: { request?: { id?: string } } }).data?.request?.id)}`
        : `refused ${JSON.stringify(r.content).slice(0, 200)}`,
    };
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Fetcher", "You fetch lists.");
    const folder = (
      await call(d, "vault.folders.create", { name: "Team keys", scope: "shared", idempotencyKey: "vk-f" })
    ).data.folder.id as string;
    assert.equal(
      (
        await call(d, "vault.share", {
          resource: { type: "vault_folder", id: folder },
          subject: { kind: "person", id: "usr_adam" },
          level: "manage",
          idempotencyKey: "vk-s",
        })
      ).status,
      200,
    );
    // the agent cannot see the folder's shares, yet its request reaches the people who manage it
    const reply = (await say(d, agent, `Export the list with Mailchimp, the key goes in folder ${folder}`, "vr")).reply;
    assert.match(reply, /^asked "vrq_/, reply);
    const id = /vrq_[a-z0-9]+/.exec(reply)![0];
    const got = (await call(d, "vault.requests.get", { requestId: id })).data.request;
    assert.equal(got.state, "waiting");
    assert.ok(got.taskId, "a task asks the managers");
    const task = (await call(d, "tasks.get", { taskId: got.taskId })).data.task;
    assert.equal(task.assigned?.kind, "person", JSON.stringify(task));
    assert.ok(["usr_adam", "usr_olivia"].includes(task.assigned.id));
    // a manager supplies the key in the fulfil call; the agent gets Use on the new item and never sees the value
    const done = await call(d, "vault.requests.fulfil", {
      requestId: id,
      folderId: folder,
      fields: [{ key: "value", value: "mc-live-FAKE-0001" }],
    });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.ok(!JSON.stringify(done.data).includes("mc-live-FAKE-0001"), "the value is not echoed");
    const used = await call(d, "vault.use", { item: "Mailchimp_Key", purpose: "export" });
    assert.equal(used.status, 200, JSON.stringify(used.data));
    assert.equal(used.data.handle, "#Mailchimp_Key");
    assert.equal((await call(d, "vault.requests.get", { requestId: id })).data.request.state, "fulfilled");
  } finally {
    await d.stop();
  }
});
