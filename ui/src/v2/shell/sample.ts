// The prototype's sample data (next-b PROJ, the Northwind Space), answering every query and action of queries.ts. The shell renders fully from this alone.
// What a person changes in the sample (an approved ask, a Space switch, an undo) is kept per provider, so two mounts never share it.
import { createSampleData } from "../room/sample.ts";
import type { ChatRow } from "./chat-list.ts";
import type { SampleHelpers, SampleSet } from "../provider/types.ts";
import type { Agent, Ask, CatchUp, Hit, Project, Screen, SpaceRef } from "./types.ts";

const mira: Agent = { id: "mira", name: "Mira" };
const sage: Agent = { id: "sage", name: "Sage" };
const otto: Agent = { id: "otto", name: "Otto" };
const rook: Agent = { id: "rook", name: "Rook", state: "resting" };
const AGENTS: Agent[] = [mira, otto, sage, rook];
const ROLE: Record<string, string> = { mira: "Builder", otto: "Reviewer", sage: "Research", rook: "Operations" };
const PEOPLE = [
  { id: "sam", name: "Sam Ortiz", initials: "SO", color: "hsl(210 38% 46%)" },
  { id: "priya", name: "Priya Nair", initials: "PN", color: "hsl(260 38% 46%)" },
];

const ASKS: Ask[] = [
  { id: "a-calls-1", kind: "answer", project: "calls", by: "mira", text: "Send version 3 to 120 dental clinics?", action: "Open", waited: "40 min", see: "ch_launch",
    goes: { line: "The email that would go out, 120 dental clinics", to: "120 dental clinics", subject: "The calls you miss", body: "Hi,\n\nA clinic your size misses about 4 calls a day. I made a page where you can try your own numbers.\n\nWould Tuesday at 10 work for a short call?" },
    choices: [
      { key: "all", label: "Send to all 120", detail: "120 emails from 8 inboxes, mornings only, over 3 days" },
      { key: "forty", label: "Send to 40 first", detail: "Mira reports the replies on Monday and asks again" },
      { key: "hold", label: "Hold version 3", detail: "Mira keeps sending version 2" },
    ],
    why: "Sending costs about $3, and it goes to people outside your company.", suggested: "forty" },
  { id: "a-calls-2", kind: "approve", project: "calls", by: "mira", text: "Dana Kim at Tidewater Clinic asked the price for 40 seats. Send this answer?", action: "Send this answer", waited: "3 h",
    goes: { line: "The email that would go out, to Dana Kim", to: "dana@brightsmile.com", subject: "The number you asked about", body: "Hi Dana,\n\nFor 40 seats it is $4,312 a month. Would Tuesday at 10 work for a short call?" } },
  { id: "a-inv-1", kind: "approve", project: "calls", by: "mira", text: "Let Mira send follow-ups without asking?", detail: "Saves about 10 min a day.", action: "Yes, up to 40 a day", waited: "1 h" },
  { id: "a-inv-2", kind: "approve", project: "inv", by: "mira", text: "Send 12 invoices on Friday 09:00?", detail: "$18,420 in all.", action: "Send", waited: "3 h" },
];

/* the facts the Home tiles draw from, around the day the sample is shown */
const T = 1798257600000; /* 26 Dec 2026, 11:00 Phuket */
const D = 86_400_000;
const PROJECTS: Project[] = [
  { id: "calls", from: T - 9 * D, to: T + 5 * D, start: 0, target: 10, readings: [{ at: T - 7 * D, value: 1 }, { at: T - 4 * D, value: 2 }, { at: T - D, value: 3 }], short: "Demo calls", title: "Book 10 demo calls", team: [mira, sage, otto, rook], num: "3", of: "of 10", traj: [0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3], pace: [0, 1.94], trend: "On pace", line: "Mira is waiting for your OK to send version 3", spent: 212, budget: 600, running: 7, last: "2 h ago" },
  { id: "ads", from: T - 9 * D, to: T + 8 * D, start: 71, readings: [{ at: T - 8 * D, value: 68 }, { at: T - 5 * D, value: 60 }, { at: T - D, value: 52 }], short: "Meta ads", title: "Cost per lead under $40 on Meta", team: [otto, sage], num: "$52", of: "was $71", traj: [71, 70, 68, 66, 63, 60, 58, 55, 52], target: 40, trend: "Improving", line: "Testing 6 new creatives. Two are winning.", spent: 41, budget: 150, running: 3, last: "Yesterday" },
  { id: "web", from: T - 6 * D, to: T + 11 * D, stops: { done: 4, total: 9, what: "tasks" }, short: "New site", title: "New site live on 6 January", team: [mira, otto, sage], num: "4", of: "of 9 tasks", traj: [0, 1, 1, 2, 2, 3, 3, 4], pace: [0, 2.2], trend: "On pace", line: "Contact form: Mira is testing the send", spent: 64, budget: 200, running: 4, last: "3 h ago" },
  { id: "ab", from: T - 4 * D, to: T + 9 * D, start: 0, readings: [{ at: T - 3 * D, value: 5 }, { at: T - 2 * D, value: 4 }, { at: T - D, value: 9 }], short: "Pricing test", title: "15% more trial starts from pricing", team: [mira, otto], num: "+9%", of: "day 5 of 14", traj: [2, 5, 4, 8, 9], target: 15, trend: "Too early to call", line: "Version B is ahead. Too early to call.", spent: 9, running: 2, last: "Yesterday" },
  { id: "support", from: T - 7 * D, to: T + 7 * D, start: 5, readings: [{ at: T - 6 * D, value: 3.1 }, { at: T - 3 * D, value: 2.0 }, { at: T - D, value: 1.7 }], short: "Replies", title: "Customer replies in under 2 hours", team: [sage], num: "1 h 40", of: "this week", traj: [5, 4.2, 3.1, 2.4, 2.0, 1.8, 1.7], target: 2, trend: "Holding", line: "38 replies today. 3 passed to Sam.", spent: 27, running: 2, last: "Mon" },
  { id: "inv", runs: { ok: [true, true], next: T + 6 * D }, short: "Invoices", title: "December invoices", team: [mira], num: "12", of: "ready", trend: "Due Friday", line: "Ready to send on Friday 09:00", spent: 3, running: 1, last: "1 h ago" },
  { id: "partner", short: "Tidewater", title: "Partnership with Tidewater Group", team: [otto, sage], num: "Step 3 of 5", of: "their review", steps: ["Intro call", "Proposal sent", "Their review", "Terms agreed", "Signed"], stepAt: 2, trend: "Waiting on them", line: "Proposal went out Tuesday. Otto follows up on Monday.", spent: 12, running: 1, last: "Tue" },
  { id: "brand", short: "Brand refresh", title: "Brand refresh", team: [mira], num: "Exploring", of: "3 directions", word: "Exploring three directions", wordSub: "No measure yet", trend: "Moving", line: "Direction B board added. Priya is reacting to it.", spent: 18, running: 0, last: "2 h" },
];
const SCREENS: Screen[] = [
  { name: "Work", items: ["calls", "ads", "web", "ab", "support", "inv", "partner", "brand"] },
];
const PLACES: Array<[string, string, string]> = [["mail", "Mail", "envelope"], ["files", "Files", "folder"], ["library", "Library", "lib"], ["settings", "Settings", "gear"]];

interface State {
  asks: Ask[];
  aside: Ask[];
  screens: Screen[];
  own: boolean;
  undone: Set<string>;
  /** The chats put away. */
  put: Set<string>;
}
const states = new WeakMap<SampleHelpers, State>();
const st = (h: SampleHelpers): State => {
  let s = states.get(h);
  if (!s) {
    s = { asks: ASKS.map((a) => ({ ...a })), aside: [], screens: SCREENS.map((x) => ({ name: x.name, items: x.items.slice() })), own: false, undone: new Set(), put: new Set(["ch_fair", "ch_lease"]) };
    states.set(h, s);
  }
  return s;
};

const move = (s: State, from: "asks" | "aside", to: "asks" | "aside", i: unknown): void => {
  const id = (i as { ask: string }).ask;
  s[to] = [...s[from].filter((a) => a.id === id), ...s[to]];
  s[from] = s[from].filter((a) => a.id !== id);
};

/** Three chats, a day apart, so the newest is first: one named by a person, one with a person, one named. And two older ones that start put away. */
const sampleChats = (): ChatRow[] => {
  const DAY = 86_400_000, now = Date.UTC(2026, 11, 17, 9);
  return [
    { id: "ch_launch", title: "Launch plan", at: now, agents: ["mira"], people: [] },
    { id: "ch_sam", title: "New chat", at: now - DAY, agents: [], people: ["per_s"] },
    { id: "ch_price", title: "Price list", at: now - 2 * DAY, agents: ["otto"], people: [] },
    { id: "ch_fair", title: "Stand for the autumn fair", at: now - 20 * DAY, agents: ["mira"], people: [] },
    { id: "ch_lease", title: "Office lease questions", at: now - 34 * DAY, agents: ["otto"], people: [] },
  ];
};

const hits = (q: string): Hit[] => {
  const all: Hit[] = [
    ...AGENTS.map((a): Hit => ({ kind: "agent", id: a.id, title: a.name, sub: ROLE[a.id] ?? "Agent", agent: a })),
    ...PEOPLE.map((p): Hit => ({ kind: "person", id: p.id, title: p.name, sub: "Person", person: p })),
    ...PROJECTS.map((p): Hit => ({ kind: "project", id: p.id, title: p.title, sub: p.short, icon: "proj" })),
    ...PLACES.map(([id, title, icon]): Hit => ({ kind: "place", id, title, sub: "Place", icon })),
  ];
  const n = q.trim().toLowerCase();
  return all.filter((x) => !n || (x.title + " " + x.sub).toLowerCase().includes(n)).slice(0, 8);
};

export const sample: SampleSet = {
  "session.me": { id: "jordan", name: "Jordan Lee" },
  "session.space": (_i, h) => ({ id: st(h).own ? "own" : "northwind", kind: st(h).own ? "personal" : "team", name: st(h).own ? "Personal" : "Northwind" }),
  "shell.projects.archived": () => [],
  "chatmenu.archiveProject": () => ({ ok: true }),
  "chatmenu.unarchiveProject": () => ({ ok: true }),
  "shell.projects": (_i, h) => (st(h).own ? [] : PROJECTS.map((p) => ({ ...p, projectId: p.id }))),
  "session.principals": () => [{ id: "agt_mira", name: "Mira", kind: "agent" }, { id: "agt_otto", name: "Otto", kind: "agent" }, { id: "agt_sage", name: "Sage", kind: "agent" }],
  "shell.screens": (_i, h) => (st(h).own ? [{ name: "Work", items: [] }] : st(h).screens),
  "shell.asks": (_i, h) => (st(h).own ? [] : st(h).asks),
  "shell.aside": (_i, h) => (st(h).own ? [] : st(h).aside),
  "shell.aside.put": (i, h) => move(st(h), "asks", "aside", i),
  "shell.aside.back": (i, h) => move(st(h), "aside", "asks", i),
  "shell.count.running": (_i, h) => ({ count: st(h).own ? 0 : 21 }),
  "shell.count.needs": (_i, h) => ({ count: st(h).own ? 0 : st(h).asks.length }),
  "shell.count.messages": (_i, h) => ({ count: st(h).own ? 0 : 7 }),
  "session.spaces": [],
  "shell.spaces": (_i, h): SpaceRef[] => [
    { id: "", name: "Northwind", active: !st(h).own },
    { id: "own", name: "Personal", active: st(h).own },
  ],
  "shell.search": (i) => hits((i as { q?: string } | undefined)?.q ?? ""),
  "shell.chats": (_i, h) => (st(h).own ? [] : sampleChats().map((c): ChatRow => (st(h).put.has(c.id) ? { ...c, archived: true } : c))),
  "chatmenu.archive": (i, h) => (st(h).put.add((i as { threadId: string }).threadId), { ok: true }),
  "chatmenu.unarchive": (i, h) => (st(h).put.delete((i as { threadId: string }).threadId), { ok: true }),
  /* the same chats the project's own page lists in the sample */
  "shell.inside": async (i) => {
    const project = String((i as { project: string }).project);
    const rows = (await createSampleData().data.get("room.threads", { project })) as Array<{ id: string; name: string; status: string; faces: string[] }>;
    return rows.filter((t) => t.status !== "done").map((t): ChatRow => ({ id: t.id, title: t.name, at: 0, agents: t.faces, people: [], projectId: project }));
  },
  "shell.agent_threads": (i, h) => {
    const agent = String((i as { agentId: string }).agentId);
    const mine = st(h).own ? [] : sampleChats().filter((c) => c.projectId === undefined && c.agents.includes(agent));
    return { main: mine[0]?.id, threads: mine.map((c) => ({ id: c.id, title: c.title, state: "open" as const })) };
  },
  "shell.old_chats": [],
  "shell.search_old": [],
  "shell.people": { per_s: "Sam Ortiz" },
  "shell.spend": () => ({ byProject: Object.fromEntries(PROJECTS.map((p) => [p.id, p.spent * 1_000_000])) }),
  "shell.catchup": (_i, h): CatchUp => ({
    asks: st(h).own ? [] : st(h).asks,
    did: st(h).undone.has("u1") ? [] : [{ id: "u1", text: "Mira moved the Tuesday follow-up to 10:00", project: "calls" }],
    changed: [{ id: "c1", text: "Otto read version 3 twice and found nothing to fix", project: "calls" }],
  }),
  "shell.pause": null,
  "shell.start": () => undefined,
  "shell.extend": () => undefined,
  "shell.close": () => undefined,
  "shell.approve": (i, h) => {
    st(h).asks = st(h).asks.filter((a) => a.id !== (i as { ask: string }).ask);
  },
  "shell.screens.save": (i, h) => {
    st(h).screens = (i as Screen[]).map((x) => ({ name: x.name, items: x.items.slice() }));
  },
  "shell.account": { role: "Owner", kind: "team" },
  "shell.away.state": { away: false },
  "shell.email": { email: "jordan@northwind.example" },
  "shell.lock.act": null,
  "shell.reminders": { items: [] },
  "shell.reminder.seen": null,
  "shell.lock": { items: [{ id: "n1", title: "Send version 3 to 120 clinics?", body: "Mira has waited 40 min", count: 1, decide: "here" }, { id: "n2", title: "Pay the $4,000 invoice?", count: 1, decide: "open", subject: { type: "task", id: "t7" } }] },
  "shell.away": null,
  "shell.away.clear": null,
  "shell.dashboard": { has: true },
  "shell.old_work": { work: [] },
  "shell.file_work": { state: "working" },
  "shell.chrome": [{ agentId: "mira", busy: true }],
  "shell.members": [],
  "shell.checklist": { visible: true, items: [{ key: "enter_license", title: "Enter your license code", done: true }, { key: "connect_ai_account", title: "Connect an AI account", done: false }, { key: "photo_and_title", title: "Add your photo and title", done: true }, { key: "connect_mailbox_and_calendar", title: "Connect your mailbox and calendar", done: false }, { key: "meet_assistant", title: "Meet your Assistant", done: false }, { key: "open_first_project", title: "Open your first project", done: false }, { key: "import", title: "Import what you already have", done: false }, { key: "invite_someone", title: "Invite someone", done: false }] },
  "shell.checklist.dismiss": null,
  "shell.look": { available: true, on: true, ideas: [
    { ideaId: "idea_1", text: "Your Lisbon trip starts on 9 January. The airport metro line is closed that week for works.", why: "A task due 9 January says: fly to Lisbon.", url: "https://example.org/metro-works" },
    { ideaId: "idea_2", text: "The quarterly tax filing is due on 15 January and no task for it exists yet.", why: "Your calendar has 'Tax filing due' on 15 January." },
    { ideaId: "idea_3", text: "Sam's contract review and the board call are on the same afternoon.", why: "Two events on 6 January overlap.", mark: "useful" },
  ] },
  "shell.look.set": null, "shell.look.mark": null, "shell.look.missed": null, "shell.look.run": null,
  "shell.project.start": { projectId: "prj_new", recordId: "rec_new" },
  "shell.catchup.seen": null,
  "shell.space.switch": (i, h) => {
    st(h).own = (i as { id: string }).id === "own";
  },
  "shell.undo": (i, h) => {
    st(h).undone.add((i as { id: string }).id);
  },
  "shell.signout": null,
  "shell.say": { handled: false },
  "shell.record": null,
  "shell.faces": { count: 0 },
  "shell.waiting": { listening: false, asks: [] },
  "shell.skills": [{ name: "/handover", hint: "Write down where a job stands so someone else can take it", insert: "/handover ", group: "Skills" }, { name: "/letters", hint: "Short letters in our own voice", insert: "/letters ", group: "Skills" }, { name: "/weekly-review", hint: "What moved this week, what is stuck, what is next", insert: "/weekly-review ", group: "Skills" }],
  "shell.hello": null,
  "shell.assistant": { agentId: "mira", name: "Mira" },
  "shell.home.question": null,
  "shell.accounts": { count: 1 },
  "shell.unread": [],
  "shell.decide": null,
  "shell.reject": (i, h) => {
    st(h).asks = st(h).asks.filter((a) => a.id !== (i as { ask: string }).ask);
  },
  "shell.decide.reject": null,
  "shell.snooze": (i, h) => {
    st(h).asks = st(h).asks.filter((a) => a.id !== (i as { ask: string }).ask);
  },
  "shell.drop": (i, h) => {
    st(h).asks = st(h).asks.filter((a) => a.id !== (i as { ask: string }).ask);
  },
  /* a chat with someone other than the Assistant is named for them, so the sample conversation knows who it is with */
  "shell.chat.main": (i) => {
    const id = (i as { agentId: string }).agentId;
    return { threadId: id === "mira" ? "th_new" : "th_new_" + id };
  },
  "shell.chat.start": (i) => ({ threadId: "th_new_" + (i as { personId: string }).personId }),
  "shell.chat.post": { ok: true },
  "shell.home.say": { sent: true, reason: "", agentId: "mira", name: "Mira", threadId: "th_new" },
  "shell.project.goal": { ok: true },
  "shell.old_work.settle": null,
  "shell.old_work.continue": { threadId: "th_new" },
};
