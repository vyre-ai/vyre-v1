// The shell's queries and actions mapped to capabilities of the product (the shared live provider calls them). A name with no map is a gap: a read answers null, an action
// rejects, and each is listed in GAPS.md. Nothing here invents data the product does not have. The Space and the person are the runtime's own reads (session.space, session.me).
import { askVerb } from "../room/ask-title.ts";
import { homeQuestionMap } from "../home-question.ts";
import { uploadActs } from "../upload-maps.ts";
import type { Reminder } from "./reminders.ts";
import { answerOf } from "../view/file-work.ts";
import type { OldWork } from "./old-work.ts";
import { homeSayMap } from "../home-say.ts";
import { answerGiven, takes } from "../room/answers.ts";
import { called } from "../room/called.ts";
import { assistantOf, helloOf } from "./assistant.ts";
import { foldProjects } from "./find-fold.ts";
import { ASK_FOR_LICENSE } from "../../../../lib/words/license-ask.ts";
import { knowFaces } from "../faces/shapes.ts";
import { chromeRowsOf } from "./chrome.ts";
import { goOnMap } from "../go-on.ts";
import { chatMenuMaps } from "../chatmenu/live.ts";
import { chatRows, oldChats } from "./chat-list.ts";
import type { LiveCall, LiveMaps } from "../provider/types.ts";
import type { Answer, Ask, CatchUp, Hit, LockItem, Project } from "./types.ts";
import { pauseOf } from "../pause.ts";
import { undoOf } from "./undo.ts";
import { num, personOf, rec, str, type Rec } from "./util.ts";
import { dateIn, deviceZone } from "../../../../lib/zones.ts";
import { measureOf, unitOf } from "./measure.ts";
import { tileFacts } from "./tile-facts.ts";
import { stoppedOf } from "./stopped.ts";
import { isKeyAsk } from "../../../../lib/key-command.ts";
import { forumPostRows } from "../../../../lib/forum-post-rows.ts";
import { visibleWords } from "../../../../lib/visible-text.ts";
import { TERMS } from "../../../../lib/words/terms.ts";
import { sharedAsk } from "../shared-ask.ts";
import { skillsMap } from "../skill-list.ts";

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const WORDS: Record<string, string> = { active: "On the way", waiting: "Waiting", stuck: "Stuck", paused: "Paused", done: "Done", missed: "Missed", stopped: "Stopped", draft: "Draft", planning: "Planning" };

/** A goal that ended says how, whatever pieces of work are still open. */
const OVER: Record<string, string> = { done: "Finished", missed: "Missed", stopped: "Stopped" };

/** The card's headline: the goal's number, else its tasks. One task alone is said as what is happening, not counted. */
function headOf(g: Rec, p: Rec, hasNumber: boolean, tasks: number): Pick<Project, "num" | "of" | "word"> {
  if (hasNumber) {
    const f = rec(g.finish);
    const start = typeof p.start === "number" ? { start: p.start } : {};
    return measureOf({ value: p.value as number, target: p.target as number, ...start, direction: str(f.direction), unit: str(f.unit), words: `${str(f.line)}\n${str(g.title)}` });
  }
  if (str(g.status) === "draft" && tasks <= 1) return { num: "", of: "", word: "Draft" };
  const over = OVER[str(g.status)];
  if (over) return { num: "", of: "", word: over };
  if (tasks === 1) return { num: "", of: "", word: num(p.tasksDone) ? "Finished" : str(rec(g.question).taskId) ? "Waiting for you" : str(g.status) === "paused" ? "Paused" : "In progress" };
  /* with no tasks there is nothing to count, and a lone 0 says nothing */
  return tasks ? { num: String(num(p.tasksDone)), of: `of ${tasks} tasks` } : { num: "", of: "" };
}

/** A goal is a project of the wall until projects carry their own card facts (GAPS.md: project card). */
export function projectOf(g: Rec): Project {
  const p = rec(g.progress);
  const tasks = num(p.tasks);
  const hasNumber = typeof p.value === "number" && typeof p.target === "number";
  const status = str(g.status);
  const id = str(g.id);
  /* the card's own fields from goals.list (s3-goal): faces, the readings, the state word, the latest sentence, the open ask, real money; any that is empty is left out */
  const team = list(g.team)
    .map(rec)
    .filter((m) => m.kind === "agent" && str(m.id))
    .map((m) => ({ id: str(m.id), name: str(m.id) }));
  const readings = list(g.trend).map((r) => rec(r).value).filter((v): v is number => typeof v === "number");
  const expected = list(g.expected).filter((v): v is number => typeof v === "number");
  const q = rec(g.question);
  const micros = num(g.spentMicros);
  const budget = num(g.budgetMicros);
  return {
    id,
    ...(str(g.projectId) ? { projectId: str(g.projectId) } : {}),
    /* no cut of our own: the first two words of a goal are not its name ("Book 10"); the line that shows it ends in an ellipsis */
    short: str(g.title),
    title: str(g.title),
    team,
    ...headOf(g, p, hasNumber, tasks),
    ...tileFacts(g, p, hasNumber),
    trend: !hasNumber && (OVER[status] || (status === "draft" && tasks <= 1)) ? "" : str(g.state) || WORDS[status] || "",
    ...(status === "draft" ? { draft: true } : {}),
    ...(status === "missed" ? { missed: true } : {}),
    line: str(g.now) || str(rec(g.blocked).short) || str(g.statusReason),
    paused: status === "paused",
    spent: micros > 0 ? micros / 1_000_000 : 0,
    ...(budget > 0 ? { budget: budget / 1_000_000 } : {}),
    running: 0,
    ...(readings.length > 1 ? { traj: readings } : {}),
    ...(hasNumber ? { target: p.target as number } : {}),
    ...(expected.length === 2 ? { pace: [expected[0]!, expected[1]!] as [number, number] } : {}),
    ...(str(q.taskId) ? { ask: { id: str(q.taskId), project: id, text: str(q.text), action: "Open", readIn: {} } } : {}),
  };
}

/** The server's reason for an ordinary held act (modules/gate): it says nothing a person needs. */
const PLAIN_RULE = "This Space is set to ask a person before this is done.";

/** A project no goal of the person covers, as a card: the work that is open is its number; with none, the word it stands at. */
export function recordCard(r: Rec): Project {
  const id = str(r.projectId);
  const open = num(r.openTasks);
  const title = str(r.title);
  const word = WORDS[str(r.status)] ?? "On the way";
  return {
    id, projectId: id, short: title, title, team: [], line: str(r.summary), spent: 0, running: 0,
    ...(open ? { num: String(open), of: open === 1 ? "open task" : "open tasks" } : { num: "", of: "No open tasks" }), trend: word,
  };
}

/** Home's cards: the person's goals, then their projects that none of those goals belongs to. */
export function cardsOf(goals: unknown, projects: unknown): Project[] {
  const cards = list(rec(goals).goals).map((g) => projectOf(rec(g)));
  const covered = new Set(cards.map((c) => c.projectId));
  /* a project with one goal is called by its own name; two goals of one project keep their own, or both would read the same */
  const names = new Map(list(rec(projects).projects).map(rec).map((r) => [str(r.projectId), str(r.title)]));
  for (const c of cards) {
    const own = c.projectId ? names.get(c.projectId) : "";
    if (own && cards.filter((x) => x.projectId === c.projectId).length === 1) c.short = own;
  }
  return [...cards, ...list(rec(projects).projects).map(rec).filter((r) => str(r.projectId) && !covered.has(str(r.projectId))).map(recordCard)];
}

/** The hold's own sentence, once: the longest of its why, summary and title (a title may be cut short by the server and a summary may only repeat it). */
export function sentenceOf(t: Rec): string {
  // a held act says what is asked in its title and summary; its why is the rule that held it
  const asked = rec(t.source).kind === "gate" ? [t.summary, t.title] : [t.why, t.summary, t.title];
  const all = asked.map((x) => str(x).trim()).filter(Boolean);
  return all.reduce((best, x) => (x.length > best.length ? x : best), "");
}

const low = (s: string): string => s.toLowerCase();

/** What a request is about, and under it the longest thing said about it. One line when the note repeats the title, or the server cut the title short. */
function saidOf(t: Rec): { text: string; detail?: string } {
  if (rec(t.source).kind === "gate") return { text: sentenceOf(t) };
  const title = str(t.title).trim();
  const [why, summary] = [str(t.why).trim(), str(t.summary).trim()];
  const note = why.length > summary.length ? why : summary;
  const stem = title.replace(/(\.\.\.|\u2026)$/, "").trim();
  if (!title || low(note).includes(low(stem))) return { text: note || title };
  return { text: title, ...(note && !low(title).includes(low(note)) ? { detail: note } : {}) };
}

/** Work that waits on the person: handed in to be checked, their own to finish, or somebody else's to look at. */
function workOf(t: Rec): Pick<Ask, "text" | "detail" | "action" | "yes" | "no" | "readIn"> {
  const said = saidOf(t);
  const state = str(t.state);
  if (state !== "todo" && state !== "doing") return { ...said, action: TERMS.workYes.screen, no: { key: "reject", label: OWN.review!.no.label } };
  if (rec(t.assigned).kind !== "agent") return { ...said, action: "Done", yes: { key: "complete", label: "Done" } };
  const chat = str(t.workerThread) || askedIn(t);
  return { ...said, action: "Open", readIn: chat ? { threadId: chat } : {} };
}

/** The kinds that refuse approve and reject: the words the server takes for yes and no (modules/tasks ACT_KEYS). The task's own labels win over these. */
const OWN: Record<string, { yes: Answer; no: Answer }> = {
  unblock: { yes: { key: "resolved", label: "Done, continue" }, no: { key: "cannot", label: "Can't do this" } },
  review: { yes: { key: "approve", label: "Looks good" }, no: { key: "send_back", label: "Send back" } },
};

/** A yes or no that names its own two buttons (Move, Keep). Only one with nothing to read first: what would be sent or made is never pressed through under other words. */
function namedChoice(t: Rec): { yes: Answer; no: Answer } | undefined {
  if (str(t.kind) !== "approve" || list(t.blocks).length || str(t.digest) || rec(t.source).kind === "gate") return undefined;
  const label = (key: string): string => str(list(t.actions).map(rec).find((x) => x.key === key)?.label);
  const [yes, no] = [label("approve"), label("reject")];
  return yes && no && yes !== "Allow" ? { yes: { key: "approve", label: yes }, no: { key: "reject", label: no } } : undefined;
}

/** What the two buttons of a question say and send; nothing for a plain yes or no. */
function answersOf(t: Rec): { yes: Answer; no: Answer } | undefined {
  const own = OWN[str(t.kind)] ?? namedChoice(t);
  if (!own) return undefined;
  const named = (a: Answer): Answer => ({ key: a.key, label: str(list(t.actions).map(rec).find((x) => x.key === a.key)?.label) || a.label });
  return { yes: named(own.yes), no: named(own.no) };
}

/** An app asking to join, as a question in Needs you. Vyre does not say which app or what its number is: the person types, on the Allow page, the number their own app shows. */
export function waitingOf(answer: unknown): { listening: boolean; asks: Ask[] } {
  const a = rec(answer);
  return {
    listening: a.listening === true,
    asks: a.asking === true ? [{ id: "app-joining", project: "", text: "An app wants to join", detail: "Type the number it shows you.", action: "Type the number", link: "/oauth/allow" }] : [],
  };
}

/** The chat a request is read in: the one that asked, where its card is. Its own thread only when the server names no asking chat. */
const askedIn = (t: Record<string, unknown>): string => str(t.askThreadId) || str(t.threadId);

/** The person has nothing to say yes to on an agent's question: they pick from its choices or write their own words. A card that does something (sign in, run a command, connect a folder) is done in its chat. */
function questionOf(t: Rec): Pick<Ask, "choices" | "multi" | "words" | "suggested"> | undefined {
  const block = rec(list(t.blocks)[0]);
  const q = rec(block.data);
  if (str(t.kind) !== "answer" || block.type !== "question" || q.card !== undefined) return undefined;
  const all = list(q.options).map(rec).filter((o) => str(o.key) && str(o.label)).map((o) => ({ key: str(o.key), label: str(o.label), ...(str(o.detail) ? { detail: str(o.detail) } : {}) }));
  if (all.some((o) => o.key.startsWith("mount:"))) return undefined;
  const { mode, words } = takes(q);
  return { ...(all.length ? { choices: all } : {}), ...(mode === "multi" ? { multi: true } : {}), ...(words ? { words: true } : {}), ...(mode !== "multi" && all.some((o) => o.key === str(q.suggested)) ? { suggested: str(q.suggested) } : {}) };
}

/** An agent's post for the Forum, or a new agent it wants to make: read whole, in the chat that asked, before a yes. An invitation too: the chat's card is what shows its link after the yes. */
const READ_FIRST = new Set(["forum.post", "agents.create", "members.invites.create"]);
const readsFirst = (t: Rec): boolean => READ_FIRST.has(str(rec(rec(list(t.blocks)[0]).data).cap));

/** The agent that would be made: its name on the line, so two of them can be told apart, whose it will be when that is somebody else (the server says so), and what it is told to do under it. */
function newAgentGoes(input: Rec, about: string[]): Ask["goes"] {
  const name = visibleWords(str(input.name)).trim();
  const body = [input.role, input.instructions].map((x) => visibleWords(str(x)).trim()).filter(Boolean).join("\n\n");
  return name ? { line: `The new agent: ${name}`, to: "", subject: "", body: [...about, body || "It has no instructions yet."].join("\n\n") } : undefined;
}

/** What would go out if the person said yes, read from the held call. Nothing for a request that sends nothing. */
function goesOf(t: Rec): Ask["goes"] {
  const held = rec(rec(list(t.blocks)[0]).data);
  if (held.cap === "agents.create") return newAgentGoes(rec(held.input), list(held.about).map((v) => str(v)).filter(Boolean));
  if (held.cap === "forum.post") {
    // the words of the post stand alone, each other part under its name
    const parts = forumPostRows(rec(held.input)).map((r) => (r.label === "Post" ? r.text : `${r.label}:\n${r.text}`));
    return parts.length ? { line: "The post that would go on the Forum", to: "", subject: "", body: parts.join("\n\n") } : undefined;
  }
  const o = rec(held.outward);
  const names = list(o.to).map(rec).map((r) => str(r.name) || str(r.address)).filter(Boolean);
  const body = str(o.body);
  if (!body && !str(o.subject)) return undefined;
  const what = o.channel === "email" ? "email" : "message";
  const who = names.length > 1 ? `, to ${names.length} people` : names.length ? `, to ${names[0]}` : "";
  return { line: `The ${what} that would go out${who}`, to: names.join(", "), subject: str(o.subject), body };
}

/** The agent that waits on the person: the one that asked, or the one whose hand-in is to be checked. */
export function waiter(t: Rec): { by?: string; since: number | undefined } {
  // a held act is made for the approver, so the Gate says which agent asked (modules/gate hold.ts)
  const own = str(t.kind) === "work" ? str(rec(t.assigned).id) : str(rec(t.workingNotes)["gate.asked_by"]) || str(t.createdBy);
  const since = str(t.kind) === "work" ? t.updatedAt : t.createdAt;
  return { ...(own.startsWith("agt_") ? { by: own } : {}), since: typeof since === "number" ? since : undefined };
}


/** Where a warning leads: a failed run to its automation, else to the chat it was asked in. Nothing for a question, or with nowhere to go. */
function warningAt(t: Rec): Ask["opens"] {
  const notes = rec(t.workingNotes);
  const failed = str(notes["run.failed"]);
  if (str(t.kind) !== "unblock" || (!failed && !str(notes.warning))) return undefined;
  if (failed.startsWith("aut_")) return { kind: "loop", id: failed };
  const chat = str(t.askThreadId) || str(rec(t.source).kind === "chat" ? rec(t.source).id : "");
  return chat ? { kind: "chat", id: chat } : undefined;
}

function askOf(t: Rec): Ask {
  const project = str(t.goalId) || str(rec(t.workingNotes)["goal.id"]) || str(t.projectId) || str(t.askProjectId);
  const read = { readIn: askedIn(t) ? { threadId: askedIn(t) } : {} };
  const question = questionOf(t);
  const goes = goesOf(t);
  const base = { id: str(t.id), project, ...(goes ? { goes } : {}), ...(str(t.kind) ? { kind: str(t.kind) } : {}), ...(sharedAsk(t) ? { shared: true as const } : {}), ...(askedIn(t) ? { chat: askedIn(t) } : {}) };
  const opens = warningAt(t);
  if (opens) return { ...base, text: str(t.title), ...(str(t.summary) ? { detail: str(t.summary) } : {}), action: "Open", opens, no: { key: "cannot", label: "I can't" } };
  if (str(t.kind) === "work") return { ...base, ...workOf(t) };
  /* many helpers: the card has its own two answers, so they stand as buttons. Said by the engine's note, never by the title */
  if (str(t.kind) === "answer" && str(rec(t.workingNotes)["engine.limit"]).startsWith("swarm:"))
    return { ...base, ...saidOf(t), ...read, action: "Start", yes: { key: "answer", label: "Start" }, no: { key: "dismiss", label: "Not now" } };
  if (str(t.kind) === "answer") {
    const no = list(t.actions).map(rec).some((x) => x.key === "dismiss") ? { no: { key: "dismiss", label: "Skip" } } : {};
    /* what can be answered where it stands keeps its chat one press away, on the title */
    const see = question && read.readIn.threadId ? { see: read.readIn.threadId } : {};
    const said = saidOf(t);
    const why = str(t.why).trim();
    const more = question && why && why !== PLAIN_RULE && !low(`${said.text} ${said.detail ?? ""}`).includes(low(why)) ? { why } : {};
    return { ...base, ...said, action: "Open", ...read, ...question, ...see, ...more, ...no };
  }
  // a plan is named by its title, and its steps stand under it, one a line
  if (rec(list(t.blocks)[0]).type === "plan" && str(t.title)) return { ...base, text: str(t.title), ...(str(t.summary) ? { detail: str(t.summary), steps: true } : {}), action: TERMS.planYes.screen };
  const own = isKeyAsk(t) ? undefined : answersOf(t);
  /* a key request, a post for the Forum, a new agent, and an email whose words may differ from an older card (it has a digest), are read whole before a yes */
  /* a request with its own answers is named by its title (who is stuck); the reason stands under it */
  if (own && str(t.title)) {
    const { detail, ...stopped } = stoppedOf(t);
    const why = detail ?? (str(t.why) || str(t.summary));
    return { ...base, text: str(t.title), ...(why ? { detail: why } : {}), action: own.yes.label, ...own, ...stopped };
  }
  // what is read first has no yes here, so what a yes would do is said where the yes is
  const why = rec(t.source).kind === "gate" && str(t.why) !== PLAIN_RULE && !readsFirst(t) ? str(t.why) : "";
  const said = saidOf(t);
  /* the button says what happens ("Send") when the line says it: "Mira wants to send an email" */
  return { ...base, ...said, ...(why ? { detail: why } : {}), ...(isKeyAsk(t) || readsFirst(t) || str(t.digest) ? { action: "Open", ...read } : { action: askVerb(said.text) ?? TERMS.allow.screen }) };
}

/** One agent on one goal or project is one cause: its asks are shown as one card. */
function causeOf(t: Rec): { cause?: string } {
  const agent = [str(rec(t.assigned).id), str(t.createdBy)].find((x) => x.startsWith("agt_"));
  return agent ? { cause: `${agent}|${str(rec(t.workingNotes)["goal.id"]) || str(t.goalId) || str(t.projectId)}` } : {};
}

/** What waits on the person: the most urgent first, then what has waited longest. A fact nobody recorded leaves its line out. */
export function asksOf(answer: unknown): Ask[] {
  const rank = (t: Rec): number => (t.priority === "urgent" ? 0 : t.priority === "high" ? 1 : 2);
  return list(rec(answer).items)
    .filter((it) => rec(it).handledBy === undefined) // somebody else already answered it: news, not something that waits
    .map((it) => rec(rec(it).task))
    .map((t) => ({ t, w: waiter(t) }))
    .sort((a, b) => rank(a.t) - rank(b.t) || (a.w.since ?? Number.MAX_SAFE_INTEGER) - (b.w.since ?? Number.MAX_SAFE_INTEGER))
    .map(({ t, w }): Ask => ({ ...askOf(t), ...causeOf(t), ...(w.by ? { by: w.by } : {}), ...(w.since === undefined ? {} : { since: w.since }), ...(typeof t.due === "number" ? { due: t.due } : {}), ...(t.priority === "urgent" ? { urgent: true } : {}) }));
}

/** The read behind what was set aside: this person's open tasks, with those that are out of the way. */
const ASIDE = { scope: "mine", states: ["todo", "doing", "in_review", "awaiting_approval"], includeSnoozed: true, limit: 200 };

/** Every page of that read as one list, so an ask set aside long ago is not lost behind newer tasks. */
async function everyTask(first: unknown, call?: LiveCall): Promise<unknown[]> {
  const out: unknown[] = [];
  let page = rec(first);
  for (let n = 0; n < 20; n++) {
    out.push(...list(page.tasks));
    if (!call || !page.next) break;
    page = rec(await call("tasks.list", { ...ASIDE, cursor: page.next }));
  }
  return out;
}

/** What this person set aside, the last one first. A task that only sleeps until a day comes back by itself, so it is not one of them. */
export const asideOf = (answer: unknown): Ask[] =>
  list(rec(answer).tasks)
    .map(rec)
    .filter((t) => t.setAside === true)
    .sort((a, b) => num(b.updatedAt) - num(a.updatedAt))
    .map(askOf);

/** How many the list asks for at most: the most the server gives. */
export const ASKS = 200;
/** The number over the list is the rows of the list. The server's own count stands in only when the list is cut off, or could not be read. */
export const needsOf = (rows: number, counted: number): number => (rows === 0 || rows >= ASKS ? Math.max(rows, counted) : rows);

/** What opens a search hit that is not a person, an agent or a chat: the window kind of its place in the app. */
const OPENS: Record<string, string> = { file: "file", folder: "files", setting: "settings", automation: "loop", inbox: "mail", app: "library", memory: "library", note: "library" };
const ICON: Record<string, string> = { file: "folder", folder: "folder", setting: "gear", automation: "reload", inbox: "envelope", record: "table", app: "apps", memory: "mem", note: "doc", task: "check", channel: "room", chat: "room", post: "forum" };

/** What stands under a hit whose own words add nothing to its title. */
const KIND: Record<string, string> = { file: "File", folder: "Folder", setting: "Setting", automation: "Automation", inbox: "Mail", record: "Record", app: "App", memory: "Memory", note: "Note", task: "Task", channel: "Channel", post: "Forum post" };

/** The words around a match as a person reads them: without the marks around the word, and with a day where the text holds a machine's time. */
const readable = (s: string): string =>
  s
    .replace(/\[([^\]]*)\]/g, "$1")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z/g, (t) => dateIn(Date.parse(t), deviceZone(), 0));

/** search.query hits to the shell's: a person and an agent get their face, a chat opens as a chat, the rest open the place they live in. */
export function hitsOf(answer: unknown, input?: unknown): Hit[] {
  const typed = str(rec(input).q).trim();
  const all = list(rec(answer).hits).map(rec);
  const tasks = new Set(all.filter((h) => h.kind === "task").map((h) => `vyre://task/${str(h.id)}`));
  // a task's own chat is the task: beside it, it would be the same line twice
  return all.filter((h) => !(h.kind === "chat" && tasks.has(str(h.link)))).map((h): Hit => {
    const kind = str(h.kind);
    const id = str(h.id);
    const title = str(h.title);
    if (kind === "person") return { kind: "person", id, title, sub: "Person", person: personOf(id, title) };
    if (kind === "goal") return { kind: "project", id, title, sub: "Project", icon: "proj" };
    if (kind === "project") return { kind: "place", id, title, sub: "Project", icon: "proj", open: { kind: "project", id } };
    if (kind === "agent") return { kind: "agent", id, title, sub: "Agent", agent: { id, name: title } };
    const link = str(h.link);
    if (kind === "chat" && link.startsWith("vyre://imported/")) {
      const chatId = link.slice("vyre://imported/".length) || id;
      const words = readable(str(h.snippet));
      return {
        kind: "place",
        id: chatId,
        title,
        sub: words ? `Imported \u00b7 ${words}` : "Imported",
        icon: "room",
        moved: true,
        open: { kind: "imported", id: chatId, ...(str(h.messageId) ? { at: "old:" + str(h.messageId), find: typed } : {}) },
      };
    }
    if (kind === "chat") {
      const words = readable(str(h.snippet));
      return {
        kind: "place",
        id,
        title,
        sub: words && words !== title ? `Chat \u00b7 ${words}` : "Chat",
        icon: "room",
        open: { kind: "chat", id, ...(str(h.messageId) ? { at: str(h.messageId), find: typed } : {}) },
      };
    }
    // a post opens on the Forum, at that post
    if (kind === "post") return { kind: "place", id, title, sub: readable(str(h.snippet)) || "Forum post", icon: ICON.post!, open: { kind: "forum", id: "", at: id } };
    const words = readable(str(h.snippet));
    const path = str(h.path);
    const sub = path ? (words && words !== title && words !== path ? `${path} \u00b7 ${words}` : path) : words && words !== title ? words : (KIND[kind] ?? "");
    // a record is one row of its table, so the Data window needs both; a channel and a task are opened by foundOf
    const open = kind === "record" ? { kind: "data", id: `${str(h.recordType)}~${id}` } : { kind: OPENS[kind] ?? (READ[kind] ? kind : "library"), id };
    return { kind: "place", id, title, sub, icon: ICON[kind] ?? "proj", open };
  });
}

type Open = NonNullable<Hit["open"]>;
/** A goal's own task opens the goal, work an agent does the chat it is done in, a request the chat that asked. Any other task is only its own words: null. */
export const taskPlace = (t: Rec): { kind: string; id: string } | null => {
  const notes = rec(t.workingNotes);
  const source = rec(t.source);
  const goal = str(notes["goal.id"]) || (source.kind === "goal" ? str(source.id) : "");
  if (goal && (notes["goal.root"] || source.kind === "goal")) return { kind: "goal", id: goal };
  if (!str(t.workerThread) && rec(t.assigned).kind !== "agent") return str(t.kind) !== "work" && str(t.askThreadId) ? { kind: "chat", id: str(t.askThreadId) } : null;
  const chat = str(t.workerThread) || askedIn(t);
  return chat ? { kind: "chat", id: chat } : goal ? { kind: "goal", id: goal } : null;
};
/** The hits that are opened in a chat only the Space knows: a channel in its main one; a task where it is worked on, else on the Tasks page. */
const READ: Record<string, (id: string, call: LiveCall) => Promise<Open | null>> = {
  channel: async (channelId, call) => {
    const chat = str(rec(rec(await call("channels.get", { channelId })).channel).mainThreadId);
    return chat ? { kind: "chat", id: chat } : null;
  },
  task: async (taskId, call) => {
    const t = rec(rec(await call("tasks.get", { taskId })).task);
    return taskPlace(t) ?? { kind: "tasks", id: taskId };
  },
};

/** What one channel or task opens, for a link that names only the thing. Null when it is worked on nowhere. */
export const openOf = async (kind: string, id: string, call: LiveCall): Promise<Open | null> => (await READ[kind]?.(id, call)) ?? null;

/** The hits, each with what it opens. One this person may not open is left out; when the Space cannot be reached the search fails, so nothing goes missing in silence. */
export async function foundOf(answer: unknown, input: unknown, _also: unknown, call?: LiveCall): Promise<Hit[]> {
  const opened = await Promise.all(
    hitsOf(answer, input).map(async (h): Promise<Hit | null> => {
      const read = h.open && READ[h.open.kind];
      if (!read || !call) return h;
      try {
        const open = await read(h.id, call);
        return open ? { ...h, open } : null;
      } catch (e) {
        if (/^(permission|validation)\./.test(str(rec(e).code))) return null;
        throw e;
      }
    }),
  );
  const shown = opened.filter((h): h is Hit => h !== null);
  const out = call ? await foldProjects(shown, call) : shown;
  const reading = num(rec(answer).reading);
  return reading > 0 ? Object.assign(out, { reading }) : out;
}

/** The place a catch-up line is about, by the kind of thing the server names. A kind with no place leaves the line as words. */
const ABOUT: Record<string, string> = { task: "task", chat: "chat", thread: "chat", agent: "agent", automation: "loop", run: "autos", record: "data", person: "team" };
function aboutOf(subject: Rec): { open?: { kind: string; id?: string } } {
  const [type, id] = [str(subject.type), str(subject.id)];
  const kind = Object.hasOwn(ABOUT, type) ? ABOUT[type]! : "";
  if (!kind) return {};
  /* a list has no page for one run or one record here */
  return { open: { kind, ...(["autos", "data", "team"].includes(kind) ? {} : { id }) } };
}

/** home.digest to the catch-up: what agents decided for the person (each can be undone) first, then what else changed. What still waits is the asks, which the shell already has. */
export function catchupOf(answer: unknown): CatchUp | null {
  const d = rec(rec(answer).digest);
  const items = list(d.items).map(rec);
  if (!str(d.id) || items.length === 0) return null;
  /* "Did not finish." or "Changed by Tess." alone says nothing: those are read with the name of what they are about */
  const bare = /^(Done|Done for you|Finished|Did not finish|While you were away|Changed by [^.]+)\.$/;
  const said = (it: Rec): string => {
    const [title, line] = [str(it.title), str(it.line)];
    if (!line) return title;
    return title && title !== "A decision" && !line.includes(title) && (it.stuck === true || bare.test(line)) ? `${title}: ${line}` : line;
  };
  const row = (it: Rec, i: number) => ({ id: `${str(d.id)}:${i}`, text: said(it), ...aboutOf(rec(it.subject)) });
  return {
    id: str(d.id),
    asks: [],
    did: items.flatMap((it, i) => (it.kind === "decision" ? [row(it, i)] : [])),
    changed: items.flatMap((it, i) => (it.kind !== "decision" && it.kind !== "waiting" && it.stuck !== true ? [row(it, i)] : [])),
    stuck: items.flatMap((it, i) => (it.stuck === true ? [row(it, i)] : [])),
  };
}

export const maps: LiveMaps = {
  get: {
    "shell.projects.archived": { cap: "projects.list", input: () => ({ archived: true, limit: 200 }), out: (a) => list(rec(a).projects).map(rec).map((p) => ({ id: str(p.projectId), title: str(p.title) })) },
    "shell.projects": { cap: "goals.list", input: () => ({ scope: "mine" }), also: { cap: "projects.list", input: () => ({ mine: true, limit: 200 }) }, out: (a, _i, p) => cardsOf(a, p) },
    "shell.pause": { cap: "goals.get", input: (i) => ({ goalId: str(rec(i).project) }), out: (a) => pauseOf(rec(a).goal) },
    "shell.asks": { cap: "tasks.needs_you", input: () => ({ limit: ASKS }), out: asksOf },
    "shell.aside": { cap: "tasks.list", input: () => ASIDE, out: async (a, _i, _also, call) => asideOf({ tasks: await everyTask(a, call) }) },
    "shell.waiting": { cap: "mcp.oauth.waiting", input: () => ({}), out: waitingOf },
    "shell.count.needs": { cap: "tasks.count_needs_you", out: (a) => ({ count: num(rec(a).count) }) },
    "shell.count.running": { cap: "runs.count", input: () => ({ scope: "mine", statuses: ["running"] }), out: (a) => ({ count: num(rec(a).count) }) },
    "shell.spend": { cap: "engine.spend.by_space", input: () => ({}), out: (a) => ({ byProject: Object.fromEntries(list(rec(a).byProject).map(rec).map((p) => [str(p.projectId), num(p.micros)])) }) },
    "shell.count.messages": { cap: "spaces.switcher", out: (a) => ({ count: num(rec(a).unread) }) },
    "shell.search": { cap: "search.query", input: (i) => ({ q: str(rec(i).q).trim(), limit: 8 }), out: foundOf },
    "shell.search_old": { cap: "sessions.list", input: (i) => ({ q: str(rec(i).q).trim(), limit: 8 }), out: (a) => oldChats(a) },
    "shell.chats": { cap: "chat.recent", input: () => ({ filter: "all", limit: 500 }), out: chatRows },
    "shell.inside": {
      cap: "threads.list_with_state",
      input: (i) => ({ projectId: str(rec(i).projectId) || str(rec(i).project), state: "all", tzOffsetMin: 0, limit: 100 }),
      out: (a, i) => list(rec(a).threads).map(rec).filter((t) => t.closedAt === undefined && t.parentThreadId === undefined).map((t) => ({ id: str(t.threadId), title: str(t.title), at: num(t.lastMessageAt), agents: list(t.agents).map((x) => str(rec(x).agentId)), people: [], projectId: str(rec(i).projectId) || str(rec(i).project) })),
    },
    "shell.old_chats": { cap: "sessions.list", input: () => ({ limit: 100 }), out: (a, _i, _also, call) => oldChats(a, call) },
    "shell.agent_threads": {
      cap: "threads.list_with_state",
      input: (i) => ({ agentId: str(rec(i).agentId), state: "all", tzOffsetMin: 0, limit: 100 }),
      out: (a) => ({ main: str(rec(a).main) || undefined, threads: list(rec(a).threads).map(rec).map((t) => ({ id: str(t.threadId), title: str(t.title), state: t.closedAt !== undefined ? "done" as const : t.lineKind === "asked" ? "needs" as const : t.working ? "working" as const : "open" as const })) }),
    },
    "shell.working": { cap: "engine.now", out: (a) => list(rec(a).working).map((w) => str(rec(w).threadId)).filter(Boolean) },
    "shell.people": { cap: "access.principals.list", input: () => ({ kind: "person", status: "active", limit: 500 }), out: (a) => Object.fromEntries(list(rec(a).principals).map(rec).map((p) => [str(p.id), str(p.name)])) },
    "shell.old_work": { cap: "sessions.old_work", input: () => ({}), out: (a) => ({ work: list(rec(a).work) as OldWork[] }) },
    "shell.dashboard": { cap: "dashboard.get", input: () => ({}), out: (a) => ({ has: rec(a).page !== undefined }) },
    "shell.file_work": {
      cap: "files.versions",
      input: (i) => ({ fileId: str(rec(i).file) }),
      also: { cap: "chat.messages.list", input: (i) => ({ threadId: str(rec(i).thread), limit: 20 }) },
      out: (a, i, chat) => {
        const changed = list(rec(a).versions).map(rec).some((v) => Number(v.n) > Number(rec(i).n) && v.by === rec(i).agentId);
        const said = answerOf(chat as Parameters<typeof answerOf>[0], Number(rec(i).seq));
        return { state: changed ? "changed" : said.failed ? "failed" : said.answer ? "answered" : "working" };
      },
    },
    /* its own wait, not the capability's: the open Chrome view reads the same one and must not be held.
       engine.now is refused in a Personal Space: the button then shows only while Chrome is busy or waits, with no lingering */
    "shell.chrome": { cap: "computers.browser.profiles", input: () => ({}), also: { cap: "engine.now", input: () => ({}), refusable: true }, quietMs: 5_000, out: (a, _i, now) => chromeRowsOf(a, now) },
    "shell.members": { cap: "projects.members.list", input: (i) => ({ projectId: str(rec(i).projectId) }), out: (a) => list(rec(a).members).map(rec).filter((m) => m.kind === "agent").map((m) => str(m.principal)) },
    "shell.checklist": { cap: "home.checklist", input: () => ({}), out: (a) => ({ visible: rec(a).visible === true, items: list(rec(a).items).map(rec).map((i) => ({ key: str(i.key), title: str(i.title), done: i.done === true })) }) },
    "shell.catchup": { cap: "home.digest", out: catchupOf },
    "shell.look": { cap: "agents.look.get", input: () => ({}), out: (a) => ({ available: rec(a).available === true, work: rec(a).work === true, on: rec(a).on === true, hidden: rec(a).hidden === true, ideas: list(rec(a).ideas) }) },
    "shell.unread": { cap: "chat.recent", input: () => ({ filter: "unread" }), out: (a, _i, _also, call) => namedUnread(a, call) },
    "shell.task": { cap: "tasks.get", input: (i) => ({ taskId: str(rec(i).taskId) }), out: (a) => taskPlace(rec(rec(a).task)) },
    "shell.record": { cap: "projects.get", input: (i) => ({ projectId: str(rec(i).projectId) }), out: (a) => ({ name: str(rec(rec(a).project).title) }) },
    "shell.faces": {
      cap: "agents.list",
      input: () => ({ limit: 500 }),
      out: (a) => {
        const all = list(rec(a).agents).map(rec);
        const rows = all.map((g) => ({ agentId: str(g.agentId), face: str(g.face), name: str(g.name) }));
        knowFaces(rows);
        /* the Assistant comes with every company; the others are the ones somebody made. Only its own person sees an Assistant, so its owner is the person looking */
        const theirs = (g: Record<string, unknown>): boolean => (g.kind === undefined ? g.role === "assistant" : g.kind === "assistant");
        const own = all.find(theirs);
        const me = str(own?.ownerId);
        const made = (own ? [own] : []).concat(all.filter((g) => !theirs(g)))
          .map((g) => ({ id: str(g.agentId), name: str(g.name), status: str(g.status), ...(theirs(g) ? { assistant: true } : {}), ...(me && str(g.ownerId) !== me ? { mine: false } : {}) }));
        return { count: rows.length, made };
      },
    },
    "shell.skills": skillsMap,
    "shell.assistant": { cap: "agents.list", input: () => ({ section: "personal", limit: 100 }), out: assistantOf },
    "shell.home.question": homeQuestionMap,
    "shell.hello": { cap: "agents.list", input: () => ({ section: "personal", limit: 100 }), also: { cap: "memory.profile.get", input: () => ({}), refusable: true }, out: (a, _i, mine) => helloOf(rec(a).agents, mine) ?? null },
    "shell.accounts": { cap: "engine.accounts.list", out: (a) => ({ count: list(rec(a).accounts).map(rec).filter((x) => x.status === "ok" || x.status === "untested").length }) },
    "shell.account": { cap: "spaces.switcher", out: (a) => ({ role: str(rec(a).role), kind: str(rec(a).kind) }) },
    "shell.away.state": { cap: "notifications.away.get", input: () => ({}), out: (a) => ({ away: rec(a).away === true, ...(typeof rec(a).since === "number" ? { since: rec(a).since as number } : {}), ...(typeof rec(a).until === "number" ? { until: rec(a).until as number } : {}), ...(rec(a).catchUp === true ? { catchUp: true } : {}) }) },
    "shell.email": { cap: "identity.whoami", out: (a) => ({ ...(str(rec(a).email) && rec(a).emailVerified !== false ? { email: str(rec(a).email) } : {}) }) }, // only a verified email is shown
    "shell.spaces": { cap: "spaces.mine", out: (a) => list(rec(a).spaces).map(rec).map((s) => ({ id: str(s.id), name: str(s.name), active: s.active === true, ...(str(s.address) ? { address: str(s.address) } : {}) })) },
    "shell.lock": { cap: "notifications.list", input: () => ({ urgent: true, unseenOnly: true, limit: 20 }), out: lockOf },
    "shell.reminders": { cap: "notifications.list", input: () => ({ level: "interrupt", unseenOnly: true, limit: 100 }), out: remindersOf },
    // no map yet (GAPS.md): shell.screens
  },
  act: {
    ...uploadActs,
    "shell.start": { cap: "goals.confirm", input: (i) => ({ goalId: str(rec(i).id) }) },
    "shell.extend": { cap: "goals.extend", input: (i) => ({ goalId: str(rec(i).id), deadline: num(rec(i).deadline) }) },
    "shell.close": { cap: "goals.stop", input: (i) => ({ goalId: str(rec(i).id), onlyMissed: true }) },
    "shell.approve": { cap: "tasks.act", input: (i) => ({ taskId: str(rec(i).ask), action: str(rec(i).key, "approve"), ...answerGiven(rec(i)) }) },
    "shell.decide": { cap: "tasks.decide", input: (i) => ({ taskId: str(rec(i).ask), verdict: "approve" }) },
    "shell.aside.put": { cap: "tasks.snooze", input: (i) => ({ taskId: str(rec(i).ask), aside: true }) },
    "shell.aside.back": { cap: "tasks.snooze", input: (i) => ({ taskId: str(rec(i).ask), until: null }) },
    "shell.reject": { cap: "tasks.act", input: (i) => ({ taskId: str(rec(i).ask), action: str(rec(i).key, "reject"), ...(str(rec(i).note) ? { note: str(rec(i).note) } : {}) }) },
    "shell.snooze": { cap: "tasks.snooze", input: (i) => ({ taskId: str(rec(i).ask), until: num(rec(i).until) }) },
    "shell.drop": { cap: "tasks.archive", input: (i) => ({ taskId: str(rec(i).ask), why: "Dropped from Needs you" }) },
    "shell.decide.reject": { cap: "tasks.decide", input: (i) => ({ taskId: str(rec(i).ask), verdict: "reject", reason: str(rec(i).note) }) },
    "shell.signout": { cap: "identity.sign_out", input: () => ({}) },
    /* Archive on a chat's row: the chat menu's own two calls */
    "chatmenu.archive": chatMenuMaps.act!["chatmenu.archive"]!,
    "chatmenu.unarchive": chatMenuMaps.act!["chatmenu.unarchive"]!,
    "chatmenu.archiveProject": chatMenuMaps.act!["chatmenu.archiveProject"]!,
    "chatmenu.unarchiveProject": chatMenuMaps.act!["chatmenu.unarchiveProject"]!,
    "shell.away": { cap: "notifications.away.set", input: () => ({}) }, // open-ended Away, no delegate (L58)
    "shell.undo": { cap: "home.undo_item", input: (i) => undoOf(str(rec(i).id)) },
    "shell.lock.act": { cap: "notifications.act", input: (i) => ({ id: str(rec(i).id), action: str(rec(i).action) }) },
    "shell.reminder.seen": { cap: "notifications.mark_seen", input: (i) => ({ notificationIds: [str(rec(i).id)] }) },
    "shell.checklist.dismiss": { cap: "home.dismiss_checklist", input: () => ({}) },
    "shell.look.set": { cap: "agents.look.set", input: (i) => ({ on: rec(i).on === true, zone: str(rec(i).zone), ...(rec(i).hide === true ? { hide: true } : {}) }) },
    "shell.look.mark": { cap: "agents.look.mark", input: (i) => ({ ideaId: str(rec(i).ideaId), mark: str(rec(i).mark) }) },
    "shell.look.missed": { cap: "agents.look.missed", input: (i) => ({ text: str(rec(i).text), idempotencyKey: globalThis.crypto.randomUUID() }) },
    "shell.look.run": { cap: "agents.look.run", input: () => ({ idempotencyKey: globalThis.crypto.randomUUID() }), out: () => ({ ok: true }) },
    "shell.away.clear": { cap: "notifications.away.clear", input: () => ({}) },
    "shell.chat.main": { cap: "threads.main", input: (i) => ({ agentId: str(rec(i).agentId) }), out: threadIdOf },
    "shell.chat.ask_license": { cap: "chat.post", input: (i) => ({ threadId: str(rec(i).thread), body: ASK_FOR_LICENSE, idempotencyKey: globalThis.crypto.randomUUID() }), out: () => ({ ok: true }) },
    "shell.chat.start": { cap: "chat.start", input: (i) => ({ kind: "chat", agentIds: [], personId: str(rec(i).personId), idempotencyKey: str(rec(i).key) }), out: threadIdOf },
    "shell.project.start": { cap: "projects.create", input: (i) => ({ type: "project", title: str(rec(i).name), idempotencyKey: str(rec(i).key) }), out: (a) => ({ projectId: str(rec(a).projectId), recordId: str(rec(a).recordId) }) },
    "shell.home.say": homeSayMap,
    "shell.chat.post": { cap: "chat.post", input: (i, _call, client) => ({ threadId: str(rec(i).threadId), body: str(rec(i).text), idempotencyKey: str(rec(i).key), ...called(str(rec(i).text), client) }), out: (a) => ({ ok: !!rec(a).message }) },
    "shell.project.goal": { cap: "records.update", input: (i) => ({ type: "project", recordId: str(rec(i).recordId), patch: { goal: str(rec(i).goal) } }), out: () => ({ ok: true }) },
    "shell.old_work.settle": { cap: "sessions.settle_work", input: (i) => ({ conversationIds: list(rec(i).conversationIds).map((x) => str(x)) }) },
    "shell.old_work.continue": goOnMap,
    "shell.catchup.seen": { cap: "home.mark_digest_seen", input: (i) => ({ digestId: str(rec(i).id) }) },
    // no map yet (GAPS.md): shell.space.switch, shell.say, shell.screens.save
  },
};

/** notifications.list (interrupt, unseen) to the reminders among them: the ones a person asked for ("remind me at 9"), not other due tasks. */
export function remindersOf(answer: unknown): { items: Reminder[] } {
  return {
    items: list(rec(answer).notifications).map(rec).filter((n) => n.kind === "task.reminder").map((n): Reminder => {
      const subject = rec(n.subject);
      return { id: str(n.id), title: str(n.title), ...(subject.type === "task" && str(subject.id) ? { taskId: str(subject.id) } : {}) };
    }),
  };
}

/** notifications.list (urgent, unseen) to what the lock screen shows. */
export function lockOf(answer: unknown): { items: LockItem[] } {
  return { items: list(rec(answer).notifications).map(rec).map((n): LockItem => lockItem(n)) };
}

/** Fail safe: only a send or a delete is decided from the lock screen. Money, keys, code, other, a missing kind and any kind this code has not heard of open the card (notifications.act refuses most of them with "Open it to decide"). */
const DIRECT_HOLDS = new Set(["send", "delete"]);
function lockItem(n: Rec): LockItem {
  const subject = rec(n.subject);
  const buttons = list(n.actions).map((a) => str(rec(a).word) || str(rec(a).label) || str(a));
  /* the server names the kind of hold (holdKind); a row with no Allow button cannot be allowed from here either */
  const open = !DIRECT_HOLDS.has(str(n.holdKind)) || !buttons.includes("Allow");
  return {
    id: str(n.id),
    title: str(n.title),
    ...(str(n.body) ? { body: str(n.body) } : {}),
    count: num(n.count, 1),
    decide: open ? "open" : "here",
    ...(str(subject.type) && str(subject.id) ? { subject: { type: str(subject.type), id: str(subject.id) } } : {}),
  };
}

function threadIdOf(answer: unknown): { threadId: string } {
  return { threadId: str(rec(rec(answer).thread).threadId) };
}

/** chat.recent (the unread filter) to the chat the person should open: the one it names as next unread, else the first with something unread. threads.list has no unread count for a chat. */
export function unreadOf(answer: unknown, names: ReadonlyMap<string, string> = new Map()): Array<{ threadId: string; title: string; unread: number }> {
  const a = rec(answer);
  const rows = ["starred", "today", "yesterday", "earlier"].flatMap((s) => list(a[s]).map(rec)).filter((r) => str(r.threadId));
  return rows.filter((r) => num(r.unread) > 0 || num(r.repliesUnread) > 0)
    .map((r) => ({ threadId: str(r.threadId), title: names.get(namedBy(r)) ?? (str(r.title) || "Chat"), unread: num(r.unread) }));
}

/** Who an untitled chat is named for, as the chat itself does it (room/tidy.ts): its agent, else the one other person. Else "". */
function namedBy(r: Rec): string {
  if (str(r.title) && str(r.title) !== "New chat") return "";
  const people = list(r.people);
  return str(list(r.agents)[0]) || (people.length === 1 ? str(people[0]) : "");
}

/** The unread chats with those names read, only when a chat needs one. Names that cannot be read leave the list as it is. */
async function namedUnread(answer: unknown, call?: LiveCall): Promise<ReturnType<typeof unreadOf>> {
  const plain = unreadOf(answer);
  if (!call || !plain.some((r) => r.title === "New chat")) return plain;
  const read = async (cap: string, key: string): Promise<unknown[]> => {
    try {
      return list(rec(await call(cap, {}))[key]);
    } catch { // standard-ok: the list is worth showing without this name
      return [];
    }
  };
  const [people, agents] = await Promise.all([read("members.list", "people"), read("agents.list", "agents")]);
  return unreadOf(answer, new Map([...people, ...agents].map(rec).map((x) => [str(x.id), str(x.name)] as const).filter(([, name]) => name)));
}
