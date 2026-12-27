// A real server, a chat that Mia reads too: what is closed to Mia sounds to the agent like something that does not exist, whichever action reads it. Alone with the agent everything opens.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";

test("in a chat others read, a closed goal, automation, run, event and post are not there", { timeout: 600_000 }, async () => {
  process.env["REACH_WAIT"] ??= "60000"; // a busy machine answers late, and a late answer is not a refusal
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const p = await r.must(O, "projects.create", { type: "project", title: "ZEBRA takeover", members: [{ principal: bot, role: "member" }] });
    await r.must(O, "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
    await r.must(O, "access.share", { resource: { type: "record", id: p.recordId }, subject: { kind: "agent", id: bot }, level: "edit" });
    const main = (await r.must(O, "chat.start", { kind: "chat", agentIds: [bot] })).thread.threadId as string;
    const shared = (await r.must(O, "channels.create", { name: "room", visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;
    const goalOf = async (more: object): Promise<string> =>
      (await r.must(O, "goals.create", { title: "ZEBRA goal", leadAgentId: bot, start: false, finish: { kind: "owner", line: "ZEBRA is bought" }, deadline: Date.now() + 9e8, ...more })).goal.id as string;
    const goal = await goalOf({ projectId: p.projectId });
    await r.must(O, "goals.board.add", { goalId: goal, kind: "decision", text: "ZEBRA decision" });
    const open = await r.must(O, "projects.create", { type: "project", title: "Garden", members: [{ principal: bot, role: "member" }] });
    const openGoal = await goalOf({ projectId: open.projectId, title: "Garden goal" });
    const flow = (name: string) => ({ name, definition: { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: main, text: "ZEBRA list" } }] } });
    const auto = (await r.must(O, "automations.create", flow("ZEBRA flow"))).automation.id as string;
    const run = (await r.must(O, "automations.run", { automationId: auto })).runId as string;
    const cal = await r.must(O, "calendar.create_calendar", { title: "Olivia", personal: true });
    const at = Date.now() + 9e7;
    const event = (await r.must(O, "calendar.create_event", { calendarId: cal.calendar?.id ?? cal.calendarId ?? cal.id, title: "ZEBRA surgery", startsAt: at, endsAt: at + 36e5 })) as { event?: { id: string }; eventId?: string };
    const posted = (await r.must(O, "forum.post", { body: "ZEBRA post", place: "me" })) as { post?: { id?: string; postId?: string }; postId?: string };

    // everything asked in one chat goes in one turn: a turn for each question took longer than a test file may
    const ask = async (thread: string, asked: (readonly [tool: string, input: object])[]): Promise<string[]> => {
      const out = await r.chain(O, asked.map(([tool, input], i) => ({ k: `q${i}`, tool, input: () => input as Record<string, unknown> })), undefined, bot, thread);
      return asked.map((_a, i) => `${out[`q${i}`]?.ok ? "OPENED" : "refused"} ${(out[`q${i}`]?.text ?? "not run").replace(/"traceId":"[^"]*"/, "")}`);
    };
    const mixed = (id: string) => id.replace(/_(.*)$/, (_m, x: string) => `_${[...x].reverse().join("")}`);
    const wrong: string[] = [];
    const calls: [string, string, string | undefined][] = [
      ...["goals_get", "goals_board_list", "goals_brief", "goals_progress_read", "goals_activity"].map((t): [string, string, string] => [t, "goalId", goal]),
      ["automations_get", "automationId", auto],
      ["automations_readiness", "automationId", auto],
      ["runs_get", "runId", run],
      ["runs_steps", "runId", run],
      ["calendar_get_event", "eventId", event.event?.id ?? event.eventId],
      ["forum_get", "postId", posted.post?.id ?? posted.post?.postId ?? posted.postId],
    ];
    for (const [tool, , id] of calls) assert.ok(id, `${tool}: nothing was made to open`);
    const callsAlone = await ask(main, calls.map(([tool, field, id]) => [tool, { [field]: id }]));
    const callsShared = await ask(shared, calls.flatMap(([tool, field, id]) => [[tool, { [field]: id }], [tool, { [field]: mixed(id!) }]] as [string, object][]));
    for (const [i, [tool, , id]] of calls.entries()) {
      const [alone, closed, gone] = [callsAlone[i]!, callsShared[2 * i]!, callsShared[2 * i + 1]!];
      // a post for one person is never shown to an agent, so it only has to sound the same
      if (tool !== "forum_get" && !alone.startsWith("OPENED")) wrong.push(`${tool} did not open alone: ${alone.slice(0, 300)}`);
      if (!closed.startsWith("refused") || closed.replaceAll(id!, "ID") !== gone.replaceAll(mixed(id!), "ID")) wrong.push(`${tool}\n  closed ${closed.slice(0, 300)}\n  none   ${gone.slice(0, 300)}`);
    }
    // the side doors (guard, 27 Dec): the thing is named inside the question, or by something that is not its id
    const task = await r.must(O, "tasks.create", { title: "ZEBRA task", recordId: p.recordId, assigned: { kind: "person", id: "usr_olivia" } });
    const taskId = (task.taskId ?? task.id ?? task.task?.id) as string;
    const key = (await r.must(O, "tasks.get", { taskId })).key ?? (await r.must(O, "tasks.get", { taskId })).task?.key;
    const about = (type: string) => (id: string) => ({ subject: { type, id } });
    const doors: [string, string, (id: string) => object][] = [
      ["events_list", taskId, about("task")],
      ["events_list", auto, about("automation")],
      ["events_list", p.recordId, about("record")],
      ["tasks_by_key", key, (id) => ({ key: id })],
      ["tasks_list", p.recordId, (id) => ({ scope: "all", recordId: id })],
      ["transcript_search", main, (id) => ({ threadId: id, q: "ZEBRA" })],
      ["chat_history_search", main, (id) => ({ threadId: id, q: "ZEBRA" })],
      ["chat_search", main, (id) => ({ threadId: id, q: "ZEBRA" })],
      ["engine_thread_states", main, (id) => ({ threadIds: [id] })],
      ["hooks_list", main, (id) => ({ threadId: id })],
      ["watchdog_rules_list", p.projectId, (id) => ({ projectId: id })],
      ["threads_list", p.recordId, (id) => ({ recordId: id })],
      ["forum_feed", p.projectId, (id) => ({ projectId: id })],
    ];
    for (const [tool, id] of doors) assert.ok(id, `${tool}: nothing was made to ask about`);
    const noneOf = (tool: string, id: string) => (tool === "tasks_by_key" ? id.replace(/\d+$/, "987") : mixed(id));
    const doorsAlone = await ask(main, doors.map(([tool, id, input]) => [tool, input(id)]));
    const doorsShared = await ask(shared, doors.flatMap(([tool, id, input]) => [[tool, input(id)], [tool, input(noneOf(tool, id))]] as [string, object][]));
    for (const [i, [tool, id]] of doors.entries()) {
      const [alone, closed, gone] = [doorsAlone[i]!, doorsShared[2 * i]!, doorsShared[2 * i + 1]!];
      // an agent reads the posts of a project only in that project's own chat, so the feed only has to sound the same
      if (tool !== "forum_feed" && !alone.startsWith("OPENED")) wrong.push(`${tool} did not open alone: ${alone.slice(0, 300)}`);
      if (closed.includes("ZEBRA") || closed.replaceAll(id, "ID") !== gone.replaceAll(noneOf(tool, id), "ID")) wrong.push(`${tool} (side door)\n  closed ${closed.slice(0, 400)}\n  none   ${gone.slice(0, 300)}`);
    }
    // the same with no id at all: the words are searched, the news is read
    const news: [string, object][] = [["transcript_search", { q: "ZEBRA" }], ["chat_history_search", { q: "ZEBRA" }], ["events_list", { types: ["task.created", "goal.created", "automation.created"] }], ["calendar_list_events", { from: at - 1000, to: at + 36e5 }]];
    const free: [string, object][] = ["goals_get", "goals_board_list", "goals_progress_read"].map((t) => [t, { goalId: openGoal }]);
    const lists: [string, object][] = [["runs_list", { scope: "mine" }], ["automations_list", {}], ["tasks_list", { scope: "mine" }]];
    const there = await ask(shared, [...news, ...free, ...lists]);
    const listsAlone = await ask(main, lists);
    for (const [i, [tool]] of [...news, ...free, ...lists].entries()) {
      const isFree = i >= news.length && i < news.length + free.length;
      if (!there[i]!.startsWith("OPENED") || (!isFree && there[i]!.includes("ZEBRA"))) wrong.push(`${tool} ${isFree ? "of a goal everybody may open" : "in the shared chat"}: ${there[i]!.slice(0, 500)}`);
    }
    for (const [i, [tool]] of lists.entries()) if (!listsAlone[i]!.startsWith("OPENED") || (tool !== "tasks_list" && !listsAlone[i]!.includes("ZEBRA"))) wrong.push(`${tool} alone: ${listsAlone[i]!.slice(0, 300)}`);
    // a count, the overview of tasks, and what an agent reports on a task (guard, 27 Dec)
    const mine = { kind: "agent", id: bot };
    const idOf = (x: unknown): string => /tsk_[a-z0-9]+/.exec(JSON.stringify(x))![0];
    const held = idOf(await r.must(O, "tasks.create", { title: "ZEBRA papers", recordId: p.recordId, assigned: mine }));
    const reports: [string, object][] = [["tasks_working_notes_set", { key: "a", value: "b" }], ["task_ask", { question: "which?" }], ["task_submit", { summary: "did it" }]];
    const countOf = (title: string): [string, object] => ["records_counts", { type: "project", filter: { field: "title", op: "eq", value: title } }];
    const counted = [countOf("ZEBRA takeover"), countOf("QUAGGA takeover"), countOf("Garden"), ["task_digest", {}]] as [string, object][];
    const alone3 = await ask(main, counted);
    // a chat of its own: what the agent read in the one above is not what is asked about here
    const room = (await r.must(O, "channels.create", { name: "room two", visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;
    const shared3 = await ask(shared, [...counted, ...reports.map(([t, i]): [string, object] => [t, { taskId, ...i }]), ...reports.map(([t, i]): [string, object] => [t, { taskId: held, ...i }])]);
    if (!/"count":1/.test(alone3[0]!) || !/"count":1/.test(shared3[2]!)) wrong.push(`counting does not work: ${alone3[0]} / ${shared3[2]}`);
    if (shared3[0] !== shared3[1]) wrong.push(`records_counts\n  closed ${shared3[0]}\n  none   ${shared3[1]}`);
    // in a chat the whole company reads it can say how its own task goes, and hears nothing of what is on it
    const hall = (await r.must(O, "channels.create", { name: "hall", visibility: "public", agentIds: [bot] })).channel.mainThreadId as string;
    for (const [i, said] of (await ask(hall, reports.slice(0, 2).map(([t, x]): [string, object] => [t, { taskId: held, ...x }]))).entries())
      if (!said.startsWith("OPENED") || said.includes("ZEBRA")) wrong.push(`${reports[i]![0]} in a public chat: ${said.slice(0, 400)}`);
    // one row about a guess, and one row at a time through a whole table: no page is short, or goes on, because of a closed row
    const guess = (title: string): [string, object] => ["records_query", { type: "project", filter: { field: "title", op: "eq", value: title }, limit: 1 }];
    const [one, none, all] = await ask(room, [guess("ZEBRA takeover"), guess("QUAGGA takeover"), ["records_query", { type: "project", limit: 1 }]]);
    if (!one!.startsWith("OPENED") || one !== none) wrong.push(`records_query, one row about a guess\n  closed ${one}\n  none   ${none}`);
    if (!all!.includes("Garden") || all!.includes("ZEBRA") || all!.includes("next_")) wrong.push(`records_query, one at a time: ${all}`);
    // the next page, asked in a message of its own, goes on where the last one stopped
    for (const n of [1, 2, 3]) await r.must(O, "records.create", { type: "contact", fields: { name: `Leaf ${n}`, email: `leaf${n}@fixture.example` } });
    const leaves = { type: "contact", filter: { field: "name", op: "contains", value: "Leaf" }, limit: 1 };
    const seen: string[] = [];
    for (let cursor: string | undefined, n = 0; n < 3 && (n === 0 || cursor); n++) {
      const [page] = await ask(room, [["records_query", { ...leaves, ...(cursor ? { cursor } : {}) }]]);
      seen.push(...new Set(page!.match(/Leaf \d/g) ?? [page!.slice(0, 300)]));
      cursor = /next_[a-f0-9]+/.exec(page!)?.[0];
    }
    if ([...seen].sort().join() !== "Leaf 1,Leaf 2,Leaf 3") wrong.push(`records_query, page after page: ${seen.join(" | ")}`);
    if (!alone3[3]!.includes("ZEBRA papers") || !shared3[3]!.startsWith("OPENED") || shared3[3]!.includes("ZEBRA")) wrong.push(`tasks_digest\n  alone  ${alone3[3]}\n  shared ${shared3[3]}`);
    for (const [i, [tool]] of reports.entries()) {
      const [other, own] = [shared3[4 + i]!, shared3[7 + i]!];
      if (!other.startsWith("refused") || other.includes("ZEBRA")) wrong.push(`${tool} on a task it does not hold: ${other.slice(0, 300)}`);
      // a task that somebody can open who can not open this chat gets no words out of it: an old rule, in words that say nothing of the task
      if (own.includes("ZEBRA") || (!own.startsWith("OPENED") && !own.includes("not open to everyone who can open this task") && !own.includes("That was not saved"))) wrong.push(`${tool} on its own task: ${own.slice(0, 300)}`);
    }
    // what the chat itself asked for stays in the agent's hands
    const out = await r.chain(O, [
      { k: "made", tool: "automations_create", input: () => flow("Room flow") },
      { k: "read", tool: "automations_get", input: (o) => ({ automationId: /aut_[a-z0-9]+/.exec(o["made"]?.text ?? "")?.[0] ?? "aut_none" }) },
    ], undefined, bot, shared);
    if (!out["read"]?.ok) wrong.push(`made here: ${out["made"]?.text?.slice(0, 300)} / ${out["read"]?.text?.slice(0, 300)}`);
    assert.equal(wrong.join("\n"), "");
  } finally {
    await r.stop();
  }
});
