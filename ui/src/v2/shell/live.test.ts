// The shell's live maps through the shared live provider, with a fake client answering the shapes the modules return. No browser.
import type { CapMap } from "../../../../generated/types.ts";
import { startProject } from "./first-project.ts";
import assert from "node:assert/strict";
import { withRequests } from "./home.ts";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { NotAvailableError, createLiveProvider } from "../provider/index.ts";
import type { DataProvider } from "../provider/index.ts";
import { asksOf, cardsOf, maps, projectOf, remindersOf } from "./live.ts";
import type { Ask, CatchUp, Hit, Project } from "./types.ts";

function world(over: Record<string, (i: unknown) => unknown> = {}): { p: DataProvider; calls: Array<{ cap: string; input: unknown }> } {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const caps: Record<string, (i: unknown) => unknown> = {
    "spaces.switcher": () => ({ name: "Harbor Dental", unread: 5 }),
    "goals.list": () => ({ goals: [{ id: "g1", title: "Book 10 demo calls", status: "active", progress: { value: 3, target: 10, tasksDone: 1, tasks: 4 } }, { id: "g2", title: "Clean the books", status: "stuck", blocked: { short: "Needs a login" }, progress: { tasksDone: 2, tasks: 6 } }] }),
    "projects.list": () => ({ projects: [] }),
    "tasks.needs_you": () => ({ items: [{ task: { id: "t1", title: "Send version 3?", goalId: "g1" }, yourTurn: true }], total: 1 }),
    "tasks.count_needs_you": () => ({ count: 1 }),
    "runs.count": () => ({ count: 7 }),
    "tasks.decide": () => ({}),
    "identity.sign_out": () => ({}),
    "identity.whoami": () => ({ principal: { kind: "person", id: "per_1" }, name: "Dana Reyes" }),
    ...over,
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const f = caps[cap];
    if (!f) throw new Error("no such capability: " + cap);
    return f(input);
  };
  return { p: createLiveProvider({ call }, maps, createTestClock()), calls };
}

test("the top line's numbers: waiting from tasks.count_needs_you, messages from the Space's unread, running from runs.count", async () => {
  const w = world();
  assert.deepEqual(await w.p.get("shell.count.needs"), { count: 1 });
  assert.deepEqual(await w.p.get("shell.count.messages"), { count: 5 });
  assert.deepEqual(await w.p.get("shell.count.running"), { count: 7 });
  assert.deepEqual(w.calls.find((x) => x.cap === "runs.count")?.input, { scope: "mine", statuses: ["running"] });
});

test("projects are the person's goals, in the card's words; no money is invented", async () => {
  const p = (await world().p.get("shell.projects")) as Project[];
  assert.deepEqual(p.map((x) => x.title), ["Book 10 demo calls", "Clean the books"]);
  assert.equal(p[0]?.num, "3");
  assert.equal(p[0]?.of, "of 10");
  assert.equal(p[1]?.of, "of 6 tasks");
  assert.equal(p[1]?.line, "Needs a login", "what holds it back, in the server's few words");
  assert.equal(p[1]?.trend, "Stuck");
  assert.equal(p[0]?.spent, 0, "zero is not shown");
});

test("the card's own fields from goals.list: faces, readings, the state word, the latest sentence, the open ask, real money; empty ones are left out", async () => {
  const goal = {
    id: "g1",
    title: "Book 10 demo calls",
    status: "active",
    progress: { value: 3, target: 10, tasksDone: 1, tasks: 4 },
    team: [{ kind: "agent", id: "mira" }, { kind: "agent", id: "otto" }, { kind: "person", id: "per_1" }],
    trend: [{ at: 1, value: 0 }, { at: 2, value: 1 }, { at: 3, value: 3 }],
    state: "On pace",
    expected: [0.5, 2],
    now: "Mira is testing the send",
    question: { taskId: "t9", text: "Send version 3?", since: 5 },
    spentMicros: 212_000_000,
    budgetMicros: 600_000_000,
  };
  const bare = { id: "g2", title: "Clean the books", status: "draft", progress: { tasksDone: 0, tasks: 0 }, team: [], trend: [], spentMicros: 0 };
  const w = world({ "goals.list": () => ({ goals: [goal, bare] }) });
  const [a, b] = (await w.p.get("shell.projects")) as Project[];
  assert.deepEqual(a?.team.map((x) => x.id), ["mira", "otto"], "agents get faces; a person does not");
  assert.deepEqual(a?.traj, [0, 1, 3]);
  assert.equal(a?.target, 10);
  assert.deepEqual(a?.pace, [0.5, 2], "the dashes are the line the word was judged against");
  assert.equal(a?.trend, "On pace");
  assert.equal(a?.line, "Mira is testing the send");
  assert.equal(a?.spent, 212);
  assert.deepEqual([a?.budget, b?.budget], [600, undefined], "spent of the budget, only where there is one");
  assert.deepEqual([a?.ask?.id, a?.ask?.text], ["t9", "Send version 3?"]);
  assert.deepEqual([b?.team, b?.traj, b?.ask, b?.spent], [[], undefined, undefined, 0], "nothing invented for a goal with no readings, ask or spend");
});

test("the projects' money is one call for all of them, engine.spend.by_space, matched by the goal's project id", async () => {
  const w = world({
    "goals.list": () => ({ goals: [{ id: "g1", projectId: "pr1", title: "Book calls", status: "active", progress: { tasksDone: 0, tasks: 1 } }] }),
    "engine.spend.by_space": () => ({ totalMicros: 7_500_000, byProject: [{ projectId: "pr1", name: "Calls", micros: 7_500_000 }] }),
  });
  const [g] = (await w.p.get("shell.projects")) as Project[];
  assert.equal(g?.projectId, "pr1");
  assert.deepEqual(await w.p.get("shell.spend"), { byProject: { pr1: 7_500_000 } });
  assert.deepEqual(w.calls.filter((x) => x.cap.startsWith("engine.spend")), [{ cap: "engine.spend.by_space", input: {} }]);
  const none = world();
  const [p] = (await none.p.get("shell.projects")) as Project[];
  assert.equal(p?.projectId, undefined);
});

test("while engine.spend.by_space cannot answer the read fails and the goal's own figure stays", async () => {
  const w = world();
  await assert.rejects(w.p.get("shell.spend"));
});

test("a question that needs the person comes from tasks.needs_you with its goal as the project", async () => {
  const a = (await world().p.get("shell.asks")) as Ask[];
  assert.deepEqual(a.map((x) => [x.id, x.project, x.text]), [["t1", "g1", "Send version 3?"]]);
});

test("set aside asks come from every page of the person's open tasks; one that only sleeps is not among them", async () => {
  const w = world({
    "tasks.list": (i: unknown) =>
      (i as { cursor?: string }).cursor
        ? { tasks: [{ id: "old", title: "Pay the invoice?", kind: "approve", setAside: true, updatedAt: 1 }], total: 3 }
        : { tasks: [{ id: "asleep", title: "Later", kind: "work", snoozedUntil: 9, updatedAt: 3 }, { id: "new", title: "Send it?", kind: "approve", setAside: true, updatedAt: 2 }], next: "2", total: 3 },
  });
  const got = (await w.p.get("shell.aside")) as Ask[];
  assert.deepEqual(got.map((x) => x.id), ["new", "old"]);
  const input = w.calls.find((x) => x.cap === "tasks.list")?.input as Record<string, unknown>;
  assert.equal(input["includeSnoozed"], true, "without it the server leaves them out");
});

test("an ask that several people can answer says so, for the computer and the phone", async () => {
  const task = (id: string, approver: unknown) => ({ task: { id, title: "Send it?", kind: "approve", state: "awaiting_approval", approver } });
  const w = world({ "tasks.needs_you": () => ({ items: [task("all", { kind: "role", id: "admin" }), task("mine", { kind: "person", id: "usr_me" })], total: 2 }) });
  const got = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual(got.map((x) => [x.id, x.shared]), [["all", true], ["mine", undefined]]);
});

test("setting an ask aside and bringing it back is neither a yes nor a no", async () => {
  const w = world({ "tasks.snooze": () => ({}) });
  await w.p.act("shell.aside.put", { ask: "t1" });
  await w.p.act("shell.aside.back", { ask: "t1" });
  assert.deepEqual(w.calls.filter((x) => x.cap === "tasks.snooze").map((x) => x.input), [{ taskId: "t1", aside: true }, { taskId: "t1", until: null }]);
  assert.equal(w.calls.some((x) => x.cap === "tasks.act" || x.cap === "tasks.decide"), false);
});

test("approving a held act or request goes through tasks.act; a work hand-in goes through tasks.decide; a refusal from the server is not swallowed", async () => {
  const w = world({ "tasks.act": () => ({}) });
  await w.p.act("shell.approve", { ask: "t1" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.act")?.input, { taskId: "t1", action: "approve" });
  assert.equal(w.calls.some((x) => x.cap === "tasks.decide"), false, "a held act is not decided with the baton");
  await w.p.act("shell.decide", { ask: "t2" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.decide")?.input, { taskId: "t2", verdict: "approve" });
  const bad = world({
    "tasks.act": () => {
      throw new Error("not your turn");
    },
  });
  await assert.rejects(bad.p.act("shell.approve", { ask: "t1" }));
});

test("saying no to a held act goes through tasks.act with the reason; only a work hand-in is rejected with tasks.decide", async () => {
  const w = world({ "tasks.act": () => ({}) });
  await w.p.act("shell.reject", { ask: "t1", note: "Not this week" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.act")?.input, { taskId: "t1", action: "reject", note: "Not this week" });
  assert.equal(w.calls.some((x) => x.cap === "tasks.decide"), false, "tasks.decide refuses a held act");
  await w.p.act("shell.decide.reject", { ask: "t2", note: "Fix the subject line" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.decide")?.input, { taskId: "t2", verdict: "reject", reason: "Fix the subject line" });
  const bad = world({
    "tasks.act": () => {
      throw new Error("Say why you reject it");
    },
  });
  await assert.rejects(bad.p.act("shell.reject", { ask: "t1" }), "the server's refusal reaches the caller");
});

test("an ask says what it is about, and the reason under it; a cut title and a summary that repeats it become one line", async () => {
  const full = "Dana Kim at Tidewater Clinic asks you to send the price list to everyone, the default list included.";
  const w = world({
    "tasks.needs_you": () => ({
      items: [
        { task: { id: "t1", kind: "approve", title: "Dana Kim at Tidewater Clinic asks you to send the price list to everyone, the defaul...", summary: full } },
        { task: { id: "t2", kind: "approve", title: "Send version 3?", summary: "Send version 3?" } },
        { task: { id: "t3", kind: "approve", title: "Pay the invoice", why: "The invoice is due Friday and the supplier charges a late fee after that." } },
      ],
    }),
  });
  const a = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual(a.map((x) => x.text), [full, "Send version 3?", "Pay the invoice"]);
  assert.deepEqual(a.map((x) => x.detail), [undefined, undefined, "The invoice is due Friday and the supplier charges a late fee after that."], "no second line that says it again");
});

test("an ask keeps its task kind so the shell can choose; the unread chat comes from chat.recent (threads.list has no unread for a chat)", async () => {
  const w = world({
    "tasks.needs_you": () => ({ items: [{ task: { id: "t1", kind: "approve", title: "Send it?" } }, { task: { id: "t2", kind: "work", title: "Version 3 is ready" } }] }),
    "chat.recent": () => ({ starred: [], today: [{ threadId: "th_1", title: "Old", unread: 0 }, { threadId: "th_2", title: "Assistant", unread: 2 }], yesterday: [], earlier: [], nextUnread: "th_2", threadsUnread: 0 }),
  });
  assert.deepEqual(((await w.p.get("shell.asks")) as Ask[]).map((a) => [a.id, a.kind]), [["t1", "approve"], ["t2", "work"]]);
  assert.deepEqual(await w.p.get("shell.unread"), [{ threadId: "th_2", title: "Assistant", unread: 2 }]);
  assert.deepEqual(w.calls.find((x) => x.cap === "chat.recent")?.input, { filter: "unread" });
  const none = world({ "chat.recent": () => ({ starred: [], today: [{ threadId: "th_1", title: "Old", unread: 0 }], yesterday: [], earlier: [], nextUnread: null }) });
  const replies = world({ "chat.recent": () => ({ starred: [], today: [], yesterday: [{ threadId: "th_3", title: "Launch", unread: 0, repliesUnread: 1 }], earlier: [], nextUnread: "th_3" }) });
  assert.deepEqual(await replies.p.get("shell.unread"), [{ threadId: "th_3", title: "Launch", unread: 0 }], "an unread reply lists the chat it hangs in");
  assert.deepEqual(await none.p.get("shell.unread"), []);
});

test("an untitled chat under the envelope is named as the chat itself is: by its agent, or the one other person", async () => {
  const chat = (threadId: string, agents: string[], people: string[]) => ({ threadId, title: "New chat", agents, people, unread: 1 });
  const recent = () => ({ starred: [], today: [chat("th_dm", [], ["per_ben"]), chat("th_agent", ["agt_mila"], []), chat("th_group", [], ["per_ben", "per_ana"]), { ...chat("th_named", [], ["per_ben"]), title: "Invoices" }], yesterday: [], earlier: [] });
  const w = world({
    "chat.recent": recent,
    "members.list": () => ({ people: [{ id: "per_ben", name: "Ben Writer" }, { id: "per_ana", name: "Ana" }] }),
    "agents.list": () => ({ agents: [{ id: "agt_mila", name: "Mila" }] }),
  });
  const titles = ((await w.p.get("shell.unread")) as Array<{ title: string }>).map((r) => r.title);
  assert.deepEqual(titles, ["Ben Writer", "Mila", "New chat", "Invoices"]);
  const shut = world({ "chat.recent": recent });
  assert.equal(((await shut.p.get("shell.unread")) as unknown[]).length, 4, "names that cannot be read still leave the list");
});

test("an empty Space is an empty wall, not the sample", async () => {
  const w = world({ "goals.list": () => ({ goals: [] }), "tasks.needs_you": () => ({ items: [], total: 0 }), "tasks.count_needs_you": () => ({ count: 0 }), "runs.count": () => ({ count: 0 }), "spaces.switcher": () => ({ name: "New", unread: 0 }) });
  assert.deepEqual(await w.p.get("shell.projects"), []);
  assert.deepEqual(await w.p.get("shell.asks"), []);
  assert.deepEqual(await w.p.get("shell.count.needs"), { count: 0 });
});

/* ---------- Find, Account, Lock, Away and the catch-up ---------- */
const hits = {
  hits: [
    { kind: "person", id: "per_2", title: "Sam Ortiz", link: "/p/per_2", score: 1 },
    { kind: "agent", id: "mira", title: "Mira", link: "/a/mira", score: 1 },
    { kind: "chat", id: "ch_1", title: "Launch chat", link: "/c/ch_1", score: 1 },
    { kind: "file", id: "f_1", title: "Price list.pdf", path: "Sales/Price list.pdf", link: "/f/f_1", score: 1 },
    { kind: "setting", id: "s_1", title: "Notifications", link: "/s/s_1", score: 1 },
  ],
};

test("Find: search.query with the typed words and a short page; people and agents get their faces, a chat opens as a chat, the rest open the place they live in", async () => {
  const w = world({ "search.query": () => hits });
  const out = (await w.p.get("shell.search", { q: "  sam " })) as Hit[];
  assert.deepEqual(w.calls.find((x) => x.cap === "search.query")?.input, { q: "sam", limit: 8 });
  assert.deepEqual(out.map((h) => [h.kind, h.title]), [["person", "Sam Ortiz"], ["agent", "Mira"], ["place", "Launch chat"], ["place", "Price list.pdf"], ["place", "Notifications"]]);
  assert.equal(out[0]?.person?.initials, "SO");
  assert.equal(out[1]?.agent?.id, "mira");
  assert.deepEqual(out[2]?.open, { kind: "chat", id: "ch_1" });
  assert.deepEqual(out[3]?.open, { kind: "file", id: "f_1" });
  assert.equal(out[3]?.sub, "Sales/Price list.pdf");
  assert.deepEqual(out[4]?.open, { kind: "settings", id: "s_1" });
});

test("Find carries the server's reading count only while files wait to be read", async () => {
  const waits = world({ "search.query": () => ({ ...hits, reading: 3 }) });
  const both = (await waits.p.get("shell.search", { q: "sam" })) as Hit[] & { reading?: number };
  assert.equal(both.reading, 3);
  assert.equal(both.length, 5);
  const clear = (await world({ "search.query": () => ({ ...hits, reading: 0 }) }).p.get("shell.search", { q: "sam" })) as Hit[] & { reading?: number };
  assert.equal(clear.reading, undefined);
});

test("Account: the role in this Space comes from spaces.switcher", async () => {
  const w = world({ "spaces.switcher": () => ({ name: "Harbor Dental", kind: "team", role: "Owner", unread: 0 }) });
  assert.deepEqual(await w.p.get("shell.account"), { role: "Owner", kind: "team" });
});

test("Away: the state is read from notifications.away.get; coming back is notifications.away.clear; going away has no capability yet", async () => {
  const on = world({ "notifications.away.get": () => ({ away: true, since: 50, until: 99, delegate: { kind: "person", id: "p2" } }) });
  const ended = world({ "notifications.away.get": () => ({ away: false, catchUp: true }) });
  assert.deepEqual(await ended.p.get("shell.away.state"), { away: false, catchUp: true });
  assert.deepEqual(await on.p.get("shell.away.state"), { away: true, since: 50, until: 99 });
  const off = world({ "notifications.away.get": () => ({ away: false }) });
  assert.deepEqual(await off.p.get("shell.away.state"), { away: false });
  const back = world({ "notifications.away.clear": () => ({ waitedApprovals: 2, waitedDigest: 1, digestId: "dgs_1" }) });
  await back.p.act("shell.away.clear");
  assert.ok(back.calls.some((x) => x.cap === "notifications.away.clear"));
  const set = world({ "notifications.away.set": () => ({}) });
  await set.p.act("shell.away", { on: true });
  assert.deepEqual(set.calls.find((x) => x.cap === "notifications.away.set")?.input, {}, "open-ended: no until, no delegate");
});

test("the catch-up: the digest's decisions (each undoable) first, then what changed; what still waits is the shell's own asks", async () => {
  const digest = {
    digest: {
      id: "dgs_1",
      items: [
        { kind: "decision", title: "Moved the follow-up", line: "Mira moved the Tuesday follow-up to 10:00", undo: { cap: "tasks.update", input: {} } },
        { kind: "finished", title: "Version 3 read", line: "Otto read version 3 twice" },
        { kind: "waiting", title: "Send version 3?", line: "Waiting on you" },
      ],
    },
  };
  const w = world({ "home.digest": () => digest });
  const c = (await w.p.get("shell.catchup")) as CatchUp;
  assert.equal(c.id, "dgs_1");
  assert.deepEqual(c.did.map((x) => x.text), ["Mira moved the Tuesday follow-up to 10:00"]);
  assert.deepEqual(c.changed.map((x) => x.text), ["Otto read version 3 twice"]);
  assert.deepEqual(c.asks, []);
  const bare = world({ "home.digest": () => ({ digest: { id: "dgs_2", items: [{ kind: "finished", title: "Morning inbox", line: "Did not finish.", stuck: true }, { kind: "changed", title: "Northwind", line: "Changed by Tess." }] } }) });
  const b = (await bare.p.get("shell.catchup")) as CatchUp;
  assert.deepEqual([...(b.stuck ?? []), ...b.changed].map((x) => x.text), ["Morning inbox: Did not finish.", "Northwind: Changed by Tess."]);
  const none = world({ "home.digest": () => ({ digest: null }) });
  assert.equal(await none.p.get("shell.catchup"), null);
});

test("reading the catch-up marks the digest seen; undoing one decision goes through home.undo_item", async () => {
  const w = world({ "home.mark_digest_seen": () => ({ ok: true }) });
  await w.p.act("shell.catchup.seen", { id: "dgs_1" });
  assert.deepEqual(w.calls.find((x) => x.cap === "home.mark_digest_seen")?.input, { digestId: "dgs_1" });
  const u = world({ "home.undo_item": () => ({ undone: true }) });
  await u.p.act("shell.undo", { id: "dgs_1:2" });
  assert.deepEqual(u.calls.find((x) => x.cap === "home.undo_item")?.input, { digestId: "dgs_1", index: 2 });
});


test("Account: the Spaces from spaces.mine and the person's email from identity.whoami", async () => {
  const w = world({
    "spaces.mine": () => ({ spaces: [{ id: "sp_1", name: "Harbor Dental", kind: "team", active: true, address: "https://harbor.example/v2" }, { id: "sp_2", name: "Home", kind: "personal", active: false }] }),
    "identity.whoami": () => ({ principal: { kind: "person", id: "per_1" }, name: "Dana Reyes", email: "dana@harbor.example" }),
  });
  assert.deepEqual(await w.p.get("shell.spaces"), [{ id: "sp_1", name: "Harbor Dental", active: true, address: "https://harbor.example/v2" }, { id: "sp_2", name: "Home", active: false }]);
  assert.deepEqual(await w.p.get("shell.email"), { email: "dana@harbor.example" });
  const unverified = world({ "identity.whoami": () => ({ principal: { kind: "person", id: "per_1" }, name: "Dana Reyes", email: "dana@harbor.example", emailVerified: false }) });
  assert.deepEqual(await unverified.p.get("shell.email"), {}, "an email that is not verified is not shown");
  const joinedByLink = world();
  assert.deepEqual(await joinedByLink.p.get("shell.email"), {}, "no email: nothing invented");
});

test("Find: a goal is a project the shell can open, and a project record opens as a project", async () => {
  const w = world({
    "search.query": () => ({ hits: [{ kind: "goal", id: "g1", title: "Book 10 demo calls", link: "vyre://goal/g1", score: 1 }, { kind: "project", id: "pr1", title: "Launch", link: "vyre://project/pr1", score: 1 }] }),
  });
  const out = (await w.p.get("shell.search", { q: "book" })) as Hit[];
  assert.deepEqual([out[0]?.kind, out[0]?.id, out[0]?.sub], ["project", "g1", "Project"]);
  assert.deepEqual(out[1]?.open, { kind: "project", id: "pr1" });
});

test("Find: a Forum post opens on the Forum at that post", async () => {
  const w = world({
    "search.query": () => ({ hits: [{ kind: "post", id: "pst_a", title: "Price list is changed", snippet: "read it before Friday", link: "vyre://post/pst_a", score: 1 }] }),
  });
  const out = (await w.p.get("shell.search", { q: "friday" })) as Hit[];
  assert.deepEqual([out[0]?.sub, out[0]?.icon, out[0]?.open], ["read it before Friday", "forum", { kind: "forum", id: "", at: "pst_a" }]);
});

test("Find: a channel, a task, a record and an automation open themselves, not the place they are kept in", async () => {
  const gone = Object.assign(new Error("not yours"), { code: "permission.not_found" });
  const w = world({
    "search.query": () => ({
      hits: [
        { kind: "channel", id: "chn_1", title: "Harborline", snippet: "[Harborline]" },
        { kind: "channel", id: "chn_gone", title: "Harbor staff" },
        { kind: "record", id: "rec_1", recordType: "contact", title: "Dorothea Vance" },
        { kind: "automation", id: "aut_1", title: "Tidewatch" },
        { kind: "task", id: "tsk_work", title: "Repaint the jetty" },
        { kind: "task", id: "tsk_ask", title: "Send the letter?" },
        { kind: "task", id: "tsk_own", title: "Order rope" },
        { kind: "task", id: "tsk_goal", title: "Count the boats" },
      ],
    }),
    "channels.get": (i) => {
      if ((i as { channelId: string }).channelId === "chn_gone") throw gone;
      return { channel: { mainThreadId: "thr_main" } };
    },
    "tasks.get": (i) => ({
      task: {
        tsk_work: { workerThread: "thr_work", askThreadId: "thr_ask", threadId: "thr_own" },
        tsk_ask: { askThreadId: "thr_ask", threadId: "thr_own" },
        tsk_own: { threadId: "thr_own" },
        tsk_goal: { workingNotes: { "goal.id": "goal_1", "goal.root": "1" } },
      }[(i as { taskId: string }).taskId],
    }),
  });
  const out = (await w.p.get("shell.search", { q: "x" })) as Hit[];
  assert.deepEqual(out.map((h) => [h.title, h.open?.kind, h.open?.id]), [
    ["Harborline", "chat", "thr_main"],
    ["Dorothea Vance", "data", "contact~rec_1"],
    ["Tidewatch", "loop", "aut_1"],
    ["Repaint the jetty", "chat", "thr_work"],
    ["Send the letter?", "chat", "thr_ask"],
    ["Order rope", "tasks", "tsk_own"],
    ["Count the boats", "goal", "goal_1"],
  ], "one this person may not open is left out");
  assert.equal(out[0]?.sub, "Channel", "the name is not said twice");
});

/** The project Launch and everything the index keeps under its name, the record first. */
const launch = (more: unknown[] = []) => [
  { kind: "record", id: "rec_1", recordType: "project", title: "Launch" },
  { kind: "channel", id: "chn_1", title: "Launch" },
  { kind: "folder", id: "fld_1", title: "Launch" },
  { kind: "chat", id: "thr_main", title: "Launch" },
  { kind: "goal", id: "g1", title: "Launch" },
  { kind: "project", id: "prj_1", title: "Launch" },
  ...more,
];
const launchCaps = {
  "projects.get": () => ({ project: { projectId: "prj_1", recordId: "rec_1", channelId: "chn_1", folderId: "fld_1" } }),
  "channels.get": (i: unknown) => ({ channel: { mainThreadId: (i as { channelId: string }).channelId === "chn_1" ? "thr_main" : "thr_other" } }),
  "goals.get": (i: unknown) => ({ goal: (i as { goalId: string }).goalId === "g_alone" ? {} : { projectId: "prj_1" } }),
};
const found = async (hits: unknown[], over: Record<string, (i: unknown) => unknown> = {}): Promise<[string, string][]> =>
  ((await world({ "search.query": () => ({ hits }), ...launchCaps, ...over }).p.get("shell.search", { q: "launch" })) as Hit[]).map((h) => [h.open?.kind ?? h.kind, h.id]);

test("Find: a project is one row, first where the best of its parts stood", async () => {
  assert.deepEqual(await found([{ kind: "agent", id: "agt_1", title: "Launcher" }, ...launch()]), [["agent", "agt_1"], ["project", "prj_1"]]);
});

test("Find: what only shares the project's name stays, and so does a goal of it with a name of its own", async () => {
  const strangers = [
    { kind: "folder", id: "fld_2", title: "Launch" },
    { kind: "chat", id: "thr_2", title: "Launch" },
    { kind: "channel", id: "chn_2", title: "Launch" },
    { kind: "record", id: "rec_2", recordType: "deal", title: "Launch" },
    { kind: "goal", id: "g_alone", title: "Launch" },
    { kind: "goal", id: "g2", title: "Launch party" },
  ];
  assert.deepEqual(await found(launch(strangers)), [["project", "prj_1"], ["files", "fld_2"], ["chat", "thr_2"], ["chat", "chn_2"], ["data", "rec_2"], ["project", "g_alone"], ["project", "g2"]]);
});

test("Find: the parts stay when their project is not among the hits, or when it may not be read", async () => {
  assert.equal((await found(launch().filter((h) => (h as { kind: string }).kind !== "project"))).length, 5);
  const no = () => {
    throw Object.assign(new Error("not yours"), { code: "permission.not_found" });
  };
  assert.equal((await found(launch().filter((h) => (h as { kind: string }).kind !== "channel"), { "projects.get": no, "goals.get": no })).length, 5);
  await assert.rejects(found(launch(), { "projects.get": () => { throw new TypeError("fetch failed"); } }), "a Space that cannot be reached is said");
});

test("Find: when the Space cannot be reached, search fails and does not lose results in silence", async () => {
  const w = world({
    "search.query": () => ({ hits: [{ kind: "channel", id: "chn_1", title: "Harborline" }] }),
    "channels.get": () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(w.p.get("shell.search", { q: "x" }));
});

test("Lock: Allow and Deny go through notifications.act with the button's own word", async () => {
  const w = world({ "notifications.act": () => ({ done: true, action: "Allow" }) });
  await w.p.act("shell.lock.act", { id: "ntf_1", action: "Allow" });
  assert.deepEqual(w.calls.find((x) => x.cap === "notifications.act")?.input, { id: "ntf_1", action: "Allow" });
});

const ALLOW = [{ label: "Allow", cap: "x" }, { label: "Deny", cap: "y" }];
type LockOut = { items: Array<{ id: string; title: string; body?: string; count: number; decide: string; subject?: { type: string; id: string } }> };

test("Lock: the urgent things, grouped as the server counts them; a send or a delete can be allowed from here", async () => {
  const w = world({
    "notifications.list": () => ({
      notifications: [
        { id: "n1", title: "Send version 3?", body: "Mira waits", count: 1, actions: ALLOW, holdKind: "send", subject: { type: "task", id: "t1" } },
        { id: "n2", title: "Invoice failed", count: 3, actions: ALLOW, holdKind: "send" },
      ],
    }),
  });
  const l = (await w.p.get("shell.lock")) as LockOut;
  assert.deepEqual(w.calls.find((x) => x.cap === "notifications.list")?.input, { urgent: true, unseenOnly: true, limit: 20 });
  assert.deepEqual(l.items, [
    { id: "n1", title: "Send version 3?", body: "Mira waits", count: 1, decide: "here", subject: { type: "task", id: "t1" } },
    { id: "n2", title: "Invoice failed", count: 3, decide: "here" },
  ]);
});

test("Lock: a money, keys or code hold shows Open, not Allow, and carries what to open; so does a row with no Allow button", async () => {
  const w = world({
    "notifications.list": () => ({
      notifications: [
        { id: "m1", title: "Pay $4,000?", holdKind: "money", count: 1, actions: ALLOW, subject: { type: "task", id: "t7" } },
        { id: "k1", title: "Use the Stripe key?", holdKind: "keys", count: 1, actions: ALLOW },
        { id: "c1", title: "Run this script?", holdKind: "code", count: 1, actions: ALLOW },
        { id: "o1", title: "Reply to Sam", count: 1, actions: [{ label: "Reply", cap: "chat.post" }] },
      ],
    }),
  });
  const l = (await w.p.get("shell.lock")) as LockOut;
  assert.deepEqual(l.items.map((x) => [x.id, x.decide]), [["m1", "open"], ["k1", "open"], ["c1", "open"], ["o1", "open"]]);
  assert.deepEqual(l.items[0]?.subject, { type: "task", id: "t7" });
});

test("the one composer: the Assistant is the person's own personal agent of kind assistant; accounts that can answer are counted; the main chat is found and posted to through threads.main and chat.post", async () => {
  const w = world({
    "agents.list": () => ({ agents: [{ agentId: "agt_1", name: "Scout", ownerId: "per_1", kind: "agent" }, { agentId: "agt_2", name: "Vyre", ownerId: "per_1", kind: "assistant" }] }),
    "engine.accounts.list": () => ({ accounts: [{ ref: "a", status: "ok" }, { ref: "b", status: "expired" }, { ref: "c", status: "untested" }] }),
    "threads.main": () => ({ thread: { threadId: "th_9" } }),
    "chat.post": () => ({ message: { messageId: "m1" } }),
  });
  assert.deepEqual(await w.p.get("shell.assistant"), { agentId: "agt_2", name: "Vyre" });
  assert.deepEqual(w.calls.find((x) => x.cap === "agents.list")?.input, { section: "personal", limit: 100 });
  assert.deepEqual(await w.p.get("shell.accounts"), { count: 2 }, "an expired account cannot answer");
  assert.deepEqual(await w.p.act("shell.chat.main", { agentId: "agt_2" }), { threadId: "th_9" });
  assert.deepEqual(w.calls.find((x) => x.cap === "threads.main")?.input, { agentId: "agt_2" });
  assert.deepEqual(await w.p.act("shell.chat.post", { threadId: "th_9", text: "hello", key: "k2" }), { ok: true });
  assert.deepEqual(w.calls.find((x) => x.cap === "chat.post")?.input, { threadId: "th_9", body: "hello", idempotencyKey: "k2" });
  const none = world({ "agents.list": () => ({ agents: [{ agentId: "agt_1", name: "Scout", kind: "agent" }] }) });
  assert.equal(await none.p.get("shell.assistant"), null, "no assistant row: null, not a guess");
});

test("Lock fails safe: only send and delete are decided here; other, a missing kind and a kind never heard of open the card", async () => {
  const row = (id: string, kind?: string) => ({ id, title: id, count: 1, actions: ALLOW, ...(kind ? { holdKind: kind } : {}) });
  const w = world({
    "notifications.list": () => ({
      notifications: [row("s", "send"), row("d", "delete"), row("o", "other"), row("none"), row("new", "wire_transfer"), row("authority", "authority"), row("m", "money")],
    }),
  });
  const l = (await w.p.get("shell.lock")) as LockOut;
  assert.deepEqual(l.items.map((x) => [x.id, x.decide]), [["s", "here"], ["d", "here"], ["o", "open"], ["none", "open"], ["new", "open"], ["authority", "open"], ["m", "open"]]);
});

test("Lock: the server's refusal of a hold it will not decide from here reaches the caller, not a quiet success", async () => {
  const w = world({
    "notifications.act": () => {
      throw new Error("Open it to decide");
    },
  });
  await assert.rejects(w.p.act("shell.lock.act", { id: "m1", action: "Allow" }), /Open it to decide|Couldn/);
});

test("what the product cannot answer yet is null or refused, never the sample, and it is listed as a gap", async () => {
  const w = world();
  assert.equal(await w.p.get("shell.screens"), null);
  await assert.rejects(w.p.act("shell.space.switch", { id: "own" }), NotAvailableError);
  const gaps = w.p.gaps().map((g) => g.name);
  for (const n of ["shell.screens", "shell.space.switch"]) assert.ok(gaps.includes(n), n);
});

test("Close on a missed goal's card closes it only while it is missed, so an old card does not stop a goal that runs again", async () => {
  const w = world({ "goals.stop": () => ({}) });
  await w.p.act("shell.close", { id: "g1" });
  assert.deepEqual(w.calls.find((x) => x.cap === "goals.stop")?.input, { goalId: "g1", onlyMissed: true });
});

test("sign out goes through identity.sign_out", async () => {
  const w = world();
  await w.p.act("shell.signout");
  assert.ok(w.calls.some((x) => x.cap === "identity.sign_out"));
});

test("the first-run checklist is home.checklist: the product's items and their done marks; dismissing calls home.dismiss_checklist", async () => {
  const w = world({ "home.checklist": () => ({ visible: true, items: [{ key: "meet_assistant", title: "Meet your assistant", done: true }, { key: "import", title: "Import", done: false }] }), "home.dismiss_checklist": () => ({}) });
  const c = (await w.p.get("shell.checklist")) as { visible: boolean; items: { key: string; done: boolean }[] };
  assert.equal(c.visible, true);
  assert.deepEqual(c.items.map((i) => [i.key, i.done]), [["meet_assistant", true], ["import", false]]);
  await w.p.act("shell.checklist.dismiss");
  assert.ok(w.calls.some((x) => x.cap === "home.dismiss_checklist"));
});

test("pressing a person: their one direct chat, through chat.start", async () => {
  const w = world({ "chat.start": () => ({ thread: { threadId: "th_dm" } }) });
  assert.deepEqual(await w.p.act("shell.chat.start", { personId: "usr_b", key: "k" }), { threadId: "th_dm" });
  assert.deepEqual(w.calls.find((x) => x.cap === "chat.start")?.input, { kind: "chat", agentIds: [], personId: "usr_b", idempotencyKey: "k" });
});

test("a request for a saved key is not approved from the list: its button opens the chat with the whole card", () => {
  const blocks = [{ type: "gate.send", v: 1, data: { cap: "terminal.key.allow" } }];
  const [key, plain] = asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Use a key", threadId: "thr_9", blocks } }, { task: { id: "t2", kind: "approve", title: "Send version 3?" } }] });
  assert.deepEqual([key!.action, key!.readIn], ["Open", { threadId: "thr_9" }]);
  assert.deepEqual([plain!.action, plain!.readIn], ["Allow", undefined]);
});

test("a warning's button says I can't, and pressing it tells the agent so", async () => {
  const warning = { id: "t7", kind: "unblock", title: "Three emails came back", askThreadId: "thr_7", workingNotes: { warning: "mail" } };
  const w = world({ "tasks.act": () => ({}), "tasks.needs_you": () => ({ items: [{ task: warning }] }) });
  const [a] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual([a!.action, a!.opens, a!.no], ["Open", { kind: "chat", id: "thr_7" }, { key: "cannot", label: "I can't" }]);
  await w.p.act("shell.reject", { ask: "t7", key: "cannot", note: "I can't" });
  assert.deepEqual(w.calls.filter((x) => x.cap === "tasks.act").map((x) => x.input), [{ taskId: "t7", action: "cannot", note: "I can't" }]);
});

test("a request with its own answers shows them and sends the one pressed: a used-up limit is raised or stopped, never approved", async () => {
  const limit = { id: "t9", kind: "unblock", title: "Ben hit their daily limit", summary: "Raise it once, or stop the work.", why: "Used 40 of 40 turns.", actions: [{ key: "resolved", label: "Raise once" }, { key: "cannot", label: "Stop", note: "optional" }] };
  const w = world({ "tasks.act": () => ({}), "tasks.needs_you": () => ({ items: [{ task: limit }, { task: { id: "t8", kind: "unblock", title: "Log in to the bank" } }, { task: { id: "t1", kind: "approve", title: "Send it?" } }] }) });
  const [a, b, c] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual([a!.text, a!.detail, a!.action, a!.yes, a!.no], ["Ben hit their daily limit", "Used 40 of 40 turns.", "Raise once", { key: "resolved", label: "Raise once" }, { key: "cannot", label: "Stop" }]);
  assert.deepEqual([b!.yes?.label, b!.no?.label], ["Done, continue", "Can't do this"]);
  assert.deepEqual([c!.action, c!.yes, c!.no], ["Allow", undefined, undefined]);
  await w.p.act("shell.approve", { ask: "t9", key: "resolved" });
  await w.p.act("shell.reject", { ask: "t9", key: "cannot", note: "Stop" });
  assert.deepEqual(w.calls.filter((x) => x.cap === "tasks.act").map((x) => x.input), [{ taskId: "t9", action: "resolved" }, { taskId: "t9", action: "cannot", note: "Stop" }]);
});

test("starting the first project makes a real project and answers the project's id", async () => {
  const w = world({ "projects.create": () => ({ projectId: "prj_1", recordId: "rec_1", channelId: "chn_1", folderId: "f" }) });
  assert.deepEqual(await startProject(w.p, "  Move the office ", "k1"), { projectId: "prj_1", recordId: "rec_1" });
  assert.deepEqual(w.calls.map((x) => [x.cap, x.input]), [["projects.create", { type: "project", title: "Move the office", idempotencyKey: "k1" }]]);
});

test("what finished looks like is saved on the project's record, which has an id of its own", async () => {
  const w = world({ "projects.create": () => ({ projectId: "prj_1", recordId: "rec_1" }), "records.update": () => ({}) });
  const { recordId } = await startProject(w.p, "Tea shop", "k1");
  await w.p.act("shell.project.goal", { recordId, goal: "It sells tea" });
  assert.deepEqual(w.calls.at(-1), { cap: "records.update", input: { type: "project", recordId: "rec_1", patch: { goal: "It sells tea" } } });
});

test("Continue on an old chat answers the id of the chat the server made", async () => {
  const answer: CapMap["sessions.continue"]["out"] = { threadId: "thr_9", linkedFrom: "isc_1" };
  const w = world({ "sessions.continue": () => answer });
  assert.deepEqual(await w.p.act("shell.old_work.continue", { conversationId: "isc_1", spaceId: "spc_1", agentId: "agt_1" }), { threadId: "thr_9" });
});

test("a project without a name is not made", async () => {
  const w = world({});
  await assert.rejects(startProject(w.p, "   ", "k1"), { sentence: "Give the project a name." });
  assert.equal(w.calls.length, 0);
});

test("an email whose words may differ from an older card is not approved from the list: it opens to be read", () => {
  const [held] = asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Send the fee?", threadId: "thr_9", digest: "d1" } }] });
  assert.deepEqual([held!.action, held!.readIn], ["Open", { threadId: "thr_9" }]);
});

test("an agent's post for the Forum is not approved from the list: its words stand under it, and its button opens the chat that asked", () => {
  const input = { body: "The new price is 90.", more: "Why:\nthe old one was wrong.", choices: ["Yes", "No"], mark: "idea" };
  const post = (data: object) => asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Post on the Forum?", threadId: "thr_task", askThreadId: "thr_ask", blocks: [{ type: "table", v: 1, data }] } }] })[0]!;
  const held = post({ cap: "forum.post", input });
  assert.deepEqual([held.action, held.readIn], ["Open", { threadId: "thr_ask" }]);
  assert.equal(held.goes?.line, "The post that would go on the Forum");
  for (const words of ["The new price is 90.", "Why:\nthe old one was wrong.", "Yes\nNo", "Idea"]) assert.ok(held.goes?.body.includes(words), words);
  assert.equal(post({ cap: "forum.post", input: {} }).action, "Open", "also when its words can not be read");
  assert.equal(post({ cap: "files.share", input }).action, "Allow");
  assert.deepEqual([post({ cap: "members.invites.create", input: { email: "ann@example.com" } }).action, post({ cap: "members.invites.create", input: {} }).readIn], ["Open", { threadId: "thr_ask" }], "an invitation opens the chat, where its link is shown after Allow");
});

test("two new agents that wait are told apart by name, say what they are told to do, and are opened, not approved, from the list", () => {
  const why = "Only you can do this here. Allow runs it as you, once, exactly as shown.";
  const of = (input: object) => ({ task: { id: "t1", kind: "approve", title: "Mila wants to create an agent", why, source: { kind: "gate", id: "h1" }, askThreadId: "thr_ask", blocks: [{ type: "table", v: 1, data: { cap: "agents.create", input } }] } });
  const [books, plain, blank] = asksOf({ items: [of({ name: "Bookkeeper", role: "Keeps the books", instructions: "Match every bill.\nAsk before you pay." }), of({ name: "Sc\u202eout" }), of({})] });
  for (const a of [books, plain, blank]) assert.deepEqual([a!.action, a!.readIn, a!.detail], ["Open", { threadId: "thr_ask" }, undefined]);
  assert.deepEqual([books!.goes?.line, books!.goes?.body], ["The new agent: Bookkeeper", "Keeps the books\n\nMatch every bill.\nAsk before you pay."]);
  assert.deepEqual([plain!.goes?.line, plain!.goes?.body], ["The new agent: Sc\\u202eout", "It has no instructions yet."]);
});

test("Open goes to the chat that asked, where the card is, not to the request's own empty thread", () => {
  const [held, key] = asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Send the fee?", threadId: "thr_task", askThreadId: "thr_ask", digest: "d1" } }, { task: { id: "t2", kind: "approve", title: "Use a key", threadId: "thr_task2", askThreadId: "thr_ask2", blocks: [{ type: "gate.send", v: 1, data: { cap: "terminal.key.allow" } }] } }] });
  assert.deepEqual([held!.readIn, key!.readIn], [{ threadId: "thr_ask" }, { threadId: "thr_ask2" }]);
});

test("a held email says what is asked, not only the rule that held it", async () => {
  const w = world({ "tasks.needs_you": () => ({ items: [{ task: { id: "t1", kind: "approve", title: "Drafter wants to email Dana Fox", summary: "Drafter wants to email Dana Fox", why: "This Space is set to ask a person before this is done.", source: { kind: "gate", id: "h1" } } }, { task: { id: "t2", kind: "approve", title: "Delete the old list?", why: "All of it can be put back from the Trash.", source: { kind: "gate", id: "h2" } } }] }) });
  const [mail, other] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual([mail!.text, mail!.detail], ["Drafter wants to email Dana Fox", undefined]);
  assert.deepEqual([other!.text, other!.detail], ["Delete the old list?", "All of it can be put back from the Trash."]);
});

test("a project with no goal is on Home too, and a project one of the goals belongs to is there once", async () => {
  const w = world({
    "goals.list": () => ({ goals: [{ id: "g1", projectId: "prj_1", title: "Book calls", status: "active", progress: { tasksDone: 0, tasks: 1 } }] }),
    "projects.list": () => ({ projects: [{ projectId: "prj_1", title: "Calls", status: "active", openTasks: 1 }, { projectId: "prj_2", title: "Spring fair", summary: "A stand in May", status: "active", openTasks: 0 }, { projectId: "prj_3", title: "New site", status: "active", openTasks: 2 }] }),
  });
  const p = (await w.p.get("shell.projects")) as Project[];
  assert.deepEqual(p.map((x) => [x.id, x.title]), [["g1", "Book calls"], ["prj_2", "Spring fair"], ["prj_3", "New site"]]);
  assert.deepEqual([p[1]?.of, p[1]?.num, p[1]?.line, p[1]?.trend, p[1]?.word], ["No open tasks", "", "A stand in May", "On the way", undefined], "nothing to count is a short card that says so, not a zero and not a headline");
  assert.deepEqual([p[2]?.num, p[2]?.of, p[2]?.word], ["2", "open tasks", undefined]);
  assert.deepEqual(w.calls.find((x) => x.cap === "projects.list")?.input, { mine: true, limit: 200 }, "only the person's own projects");
});

test("Find: a task and its own chat are one line, and the words under a hit are for people", async () => {
  const w = world({
    "search.query": () => ({
      hits: [
        { kind: "task", id: "tsk_1", title: "Budget used: Newsletter", snippet: "[Budget] used, due 2027-01-08T12:00:00.000Z", link: "vyre://task/tsk_1", score: 2 },
        { kind: "chat", id: "thr_1", title: "Budget used: Newsletter", link: "vyre://task/tsk_1", score: 1 },
        { kind: "chat", id: "thr_2", title: "Budget talk", link: "vyre://thread/thr_2", score: 1 },
        { kind: "chat", id: "thr_3", title: "Another task's chat", link: "vyre://task/tsk_9", score: 1 },
      ],
    }),
    "tasks.get": () => ({ task: { threadId: "thr_1" } }),
  });
  const out = (await w.p.get("shell.search", { q: "budget" })) as Hit[];
  assert.deepEqual(out.map((x) => x.id), ["tsk_1", "thr_2", "thr_3"], "what was said in a task's chat is still found when the task itself is not");
  assert.equal(out[0]?.sub, "Budget used, due Fri 8 Jan 2027");
});

test("a goal card shows the unit, what it was, and what is happening when there is one task", () => {
  const down = projectOf({ id: "g1", title: "Cost per lead under $40", status: "active", finish: { kind: "number", line: "Cost per lead under $40", direction: "down" }, progress: { value: 52, target: 40, start: 71, tasks: 3, tasksDone: 1 }, state: "Improving" });
  assert.deepEqual([down.num, down.of, down.trend], ["$52", "was $71", "Improving"]);
  const two = projectOf({ id: "g2", title: "Launch", status: "active", progress: { tasks: 2, tasksDone: 0 } });
  assert.deepEqual([two.num, two.of], ["0", "of 2 tasks"]);
  const one = projectOf({ id: "g3", title: "Launch", status: "active", progress: { tasks: 1, tasksDone: 0 } });
  assert.deepEqual([one.word, one.num, one.of], ["In progress", "", ""]);
  const asked = projectOf({ id: "g4", title: "Launch", status: "waiting", progress: { tasks: 1, tasksDone: 0 }, question: { taskId: "t1", text: "OK?" } });
  assert.equal(asked.word, "Waiting for you");
  const done = projectOf({ id: "g5", title: "Launch", status: "done", progress: { tasks: 1, tasksDone: 1 } });
  assert.equal(done.word, "Finished");
});

test("a goal that ended says so in big, whatever pieces are still open, and says it once", () => {
  const card = (status: string, state: string, tasks: number) => projectOf({ id: "g", title: "Launch", status, state, progress: { tasks, tasksDone: 0 } });
  assert.deepEqual([card("done", "Done", 1).word, card("done", "Done", 1).trend], ["Finished", ""]);
  assert.deepEqual([card("done", "Done", 3).word, card("done", "Done", 3).num], ["Finished", ""]);
  assert.deepEqual([card("missed", "Missed", 1).word, card("missed", "Missed", 1).trend], ["Missed", ""]);
  assert.deepEqual([card("stopped", "Stopped", 2).word, card("stopped", "Stopped", 2).trend], ["Stopped", ""]);
  const counted = projectOf({ id: "g", title: "Sign-ups", status: "done", state: "Done", finish: { kind: "number" }, progress: { value: 40, target: 40, tasks: 1, tasksDone: 1 } });
  assert.deepEqual([counted.num, counted.word, counted.trend], ["40", undefined, "Done"], "a number that was reached stays the headline");
});

test("a drafted goal with no tasks says Draft once, never a big 0, and is marked for Start", () => {
  const card = projectOf({ id: "g3", title: "Launch", status: "draft", progress: { tasks: 0, tasksDone: 0 } });
  assert.deepEqual([card.word, card.num, card.of, card.trend, card.draft], ["Draft", "", "", "", true]);
  assert.equal(projectOf({ id: "g4", title: "Launch", status: "active", progress: { tasks: 2, tasksDone: 0 } }).draft, undefined);
});

test("a waiting plan on Home is named by its title, with its steps one a line", () => {
  const [plan] = asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Send the letters", summary: "1. Write it\n2. Show it to you", blocks: [{ type: "plan", v: 1, data: {} }] } }] });
  assert.equal(plan!.text, "Send the letters");
  assert.equal(plan!.detail, "1. Write it\n2. Show it to you");
  assert.equal(plan!.action, "Go ahead");
});

test("your agent is the Chief of Staff before an older assistant; with no agent there is none, not a guess", async () => {
  const chief = world({ "agents.list": () => ({ agents: [{ agentId: "agt_old", name: "Old", kind: "assistant" }, { agentId: "agt_chief", name: "Juno", kind: "agent", chief: true }] }) });
  assert.deepEqual(await chief.p.get("shell.assistant"), { agentId: "agt_chief", name: "Juno" });
  const none = world({ "agents.list": () => ({ agents: [{ agentId: "agt_1", name: "Scout", kind: "agent" }] }) });
  assert.equal(await none.p.get("shell.assistant"), null);
});

test("Chats: up to 500 of the person's chats from chat.recent, and the people's names for a chat nobody named", async () => {
  const w = world({
    "chat.recent": () => ({ starred: [], today: [{ threadId: "t1", title: "Launch", lastAt: 2, agents: [] }], yesterday: [], earlier: [], archived: [], nextUnread: null }),
    "access.principals.list": () => ({ principals: [{ id: "per_s", name: "Sam Ortiz" }] }),
  });
  assert.deepEqual(await w.p.get("shell.chats"), [{ id: "t1", title: "Launch", at: 2, agents: [], people: [] }]);
  assert.deepEqual(w.calls.find((x) => x.cap === "chat.recent")?.input, { filter: "all", limit: 500 });
  assert.deepEqual(await w.p.get("shell.people"), { per_s: "Sam Ortiz" });
});

test("a yes or no that names its own buttons shows them; one with something to read first does not", () => {
  const actions = [{ key: "approve", label: "Move" }, { key: "reject", label: "Keep" }];
  const task = { id: "tsk_z", kind: "approve", title: "Move it to 08:00 your time?", actions, createdAt: 1 };
  const [plain] = asksOf({ items: [{ task }] });
  assert.deepEqual([plain!.text, plain!.yes, plain!.no], [task.title, actions[0], actions[1]]);
  for (const more of [{ blocks: [{ type: "held_act", data: {} }] }, { digest: "abc" }, { source: { kind: "gate", id: "hld_1" } }]) {
    const [read] = asksOf({ items: [{ task: { ...task, ...more } }] });
    assert.deepEqual([read!.yes, read!.no], [undefined, undefined]);
  }
});

test("a goal card keeps the facts the tile draws from: dates, readings, stages, days and which way is better", () => {
  const card = projectOf({
    id: "g1", title: "Cost per lead under $40", status: "active", from: 1000, deadline: 5000, finish: { kind: "number", line: "Cost per lead under $40", direction: "down" },
    progress: { value: 52, target: 40, start: 71, tasks: 0, tasksDone: 0 }, trend: [{ at: 1000, value: 71 }, { at: 2000, value: 52 }],
    stops: { done: 1, total: 3, what: "stages", now: "Plans" }, days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2],
  });
  assert.deepEqual([card.num, card.of, card.unit], ["$52", "was $71", "money"]);
  assert.deepEqual([card.from, card.to, card.start, card.target, card.down, card.status], [1000, 5000, 71, 40, true, "active"]);
  assert.deepEqual(card.readings, [{ at: 1000, value: 71 }, { at: 2000, value: 52 }]);
  assert.deepEqual(card.stops, { done: 1, total: 3, what: "stages", now: "Plans" });
  assert.equal(card.days?.[13], 2);
});

test("a fact the server did not send is absent from the card, never zero or made up", () => {
  const card = projectOf({ id: "g2", title: "Launch", status: "active", progress: { tasks: 0, tasksDone: 0 } });
  for (const k of ["from", "to", "readings", "start", "target", "down", "stops", "days", "unit"] as const) assert.equal(card[k], undefined, k);
});

test("a chat found by a message opens at that message, with the words typed", async () => {
  const { hitsOf } = await import("./live.ts");
  const out = hitsOf({ hits: [{ kind: "chat", id: "thr_1", title: "Plan", messageId: "msg_7", link: "vyre://thread/thr_1", score: 1 }] }, { q: "clinic logo" });
  assert.deepEqual(out[0]?.open, { kind: "chat", id: "thr_1", at: "msg_7", find: "clinic logo" });
});

test("Reminders: only the reminders among what was sent, each with the task it is about", () => {
  assert.deepEqual(
    remindersOf({ notifications: [
      { id: "n1", kind: "task.reminder", title: "Reminder: Water the plants", subject: { type: "task", id: "t1" } },
      { id: "n2", kind: "task.due", title: "Pay the rent is due", subject: { type: "task", id: "t2" } },
      { id: "n3", kind: "task.reminder", title: "Reminder: Call the bank" },
    ] }),
    { items: [{ id: "n1", title: "Reminder: Water the plants", taskId: "t1" }, { id: "n3", title: "Reminder: Call the bank" }] },
  );
});

test("a held act is made in no agent's name: the Gate's note says who asked", () => {
  const [a] = asksOf({ items: [{ task: { id: "t1", kind: "approve", title: "Juno wants to email Dana Kim", createdBy: "usr_owner", workingNotes: { "gate.asked_by": "agt_juno" } } }] });
  assert.equal(a!.by, "agt_juno");
});

test("a request asked in a project's chat stands on the card of that project's goal; one asked for the goal itself comes first", () => {
  const held = (id: string, more: object) => ({ task: { id, kind: "approve", title: "Juno wants to email Dana Kim", askThreadId: "thr_main", ...more } });
  const goal = { id: "gol_1", projectId: "prj_1" } as Project;
  const other = { id: "gol_2" } as Project;
  const on = (...items: object[]) => withRequests([goal, other], asksOf({ items })).map((p) => p.ask?.id);
  assert.deepEqual(on(held("t1", { askProjectId: "prj_1" })), ["t1", undefined]);
  assert.deepEqual(on(held("t1", { askProjectId: "prj_1" }), held("t2", { goalId: "gol_1" })), ["t2", undefined]);
  assert.deepEqual(on(held("t1", {})), [undefined, undefined], "a chat outside every project is on no card");
});

test("a project goes by its own name, not by the first words of its goal", () => {
  const goal = (id: string, projectId: string, title: string) => ({ id, projectId, title, status: "active", progress: { tasksDone: 0, tasks: 0 } });
  const cards = cardsOf({ goals: [goal("g1", "p1", "Book 10 demo calls"), goal("g2", "p2", "Grow the list"), goal("g3", "p2", "Win two clinics")] }, { projects: [{ projectId: "p1", title: "Demo calls" }, { projectId: "p2", title: "Sales" }] });
  assert.deepEqual(cards.map((c) => c.short), ["Demo calls", "Grow the list", "Win two clinics"]);
});
