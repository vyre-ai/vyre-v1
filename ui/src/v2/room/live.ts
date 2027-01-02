// The room's queries and actions mapped to what the product answers today (threads.*, chat.*, engine.*), for the shared live provider (ui/src/v2/provider).
// In 1.0 a thread is a chat and a project is the scope those chats carry. A name with no mapping is "not available yet" (GAPS.md): the provider answers null or refuses, and the room says so.
// Times stay as milliseconds here; the room writes "Today" and "9:41 AM" from them with the host's clock and the Space's time zone, so nothing here reads a clock.
import { cosNoteOf } from "./cos-note.ts";
import { jobOf } from "../../../../lib/job-brief.ts";
import { homeSayMap } from "../home-say.ts";
import { isFreshLine } from "../fresh.ts";
import { invitedOf } from "./invited.ts";
import { called } from "./called.ts";
import { jobLines } from "./job-lines.ts";
import { goOnMap } from "../go-on.ts";
import { makeMap, proposeMap } from "./make-project.ts";
import { oldChats } from "../shell/chat-list.ts";
import { pauseOf } from "../pause.ts";
import { assistantOf } from "../shell/assistant.ts";
import { withThreadAsks } from "./thread-asks.ts";
import { plainAnswer, questionMessage, questionTasks } from "./question.ts";
import { planMessage, planTasks } from "./plan.ts";
import { accessMessage } from "./access.ts";
import { accessActs, needAccess } from "./access-live.ts";
import { connectActs, connectTold, needConnect } from "./connect-live.ts";
import { needMessage, newestNeeds } from "./needs.ts";
import { talkKeyMessage } from "./talk-key.ts";
import { voice, voiceActs } from "./talk-key-live.ts";
import { needActs, needKey } from "./needs-live.ts";
import { unseenLine } from "./unseen.ts";
import { installActs, installPlan } from "./install-live.ts";
import { installMessage } from "./install.ts";
import { chromeMessage } from "./chrome-card.ts";
import { chromeActs } from "./chrome-card-live.ts";
import { commandActs, commandTail, commandWhere } from "./command-live.ts";
import { SHUT, filesOf, linkedOpen, madeLine, madeOf } from "./made.ts";
import { named, unread, openedOf, withNames } from "./openline.ts";
import { withReplies } from "./replies.ts";
import { jobActs, withJobs } from "./job-live.ts";
import { requestIn, withAnswers } from "./answered.ts";
import { ownAsk, rememberScope } from "./own-ask.ts";
import { placed, posted } from "./posted.ts";
import { ran } from "./ran.ts";
import { storeOnce } from "../chat-upload.ts";
import { uploadActs } from "../upload-maps.ts";
import { sizeWords as size } from "../file-chips.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveClient, LiveMap, LiveMaps } from "../provider/types.ts";
import { aiModels, aiUsed, answering, brain, brainSet, wrote } from "./brain-maps.ts";
import { compact, full } from "./full-maps.ts";
import { afterOf, messageMaps } from "./msg-maps.ts";
import { oldWords } from "./old-words.ts";
import { chatMenuMaps } from "../chatmenu/live.ts";
import { absentMaps } from "./absent-live.ts";
import { TURN_ON_WSL_TEXT, resetWords, statusView, wordsFor } from "../../../../apps/app/src/places/chats/conversation/status.ts";
import { workOf } from "../../stream/work.ts";
import { maps as signinMaps } from "./signin-live.ts";
import { truthOf } from "./work-truth.ts";
import { foldLines, savedLines, withWritten } from "./saved-steps.ts";
import { notedIn, savedDuring } from "./kept-read.ts";
import { keptAct, keptGet } from "./kept-live.ts";
import type { RawHold, Running, Block, Message, Thread, ThreadView, Worked } from "./queries.ts";
import { skillsMap } from "../skill-list.ts";
import { SHUT_VIEW } from "../provider/shut.ts";
import { sharedAsk } from "../shared-ask.ts";
import { folderNotesMap } from "./folder-notes.ts";
import { placeSetMap, placesMap, spaceNameMap } from "./runs-on.ts";
import { STOPPED_LEAD } from "../../../../lib/stopped-lead.ts";

type Row = CapMap["chat.messages.list"]["out"]["messages"][number];
type ThreadRow = CapMap["threads.list"]["out"]["threads"][number];

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const key = (): string => globalThis.crypto.randomUUID();

/** What the reply's saved steps say, or nothing when it took none. */
function workedOf(r: Row): Worked | null {
  const w = workOf({ blocks: r.blocks ?? [] } as unknown as Parameters<typeof workOf>[0]);
  return w ? { secs: w.secs, steps: savedLines(r, w.steps) } : null;
}

export function messageOf(r: Row): Message {
  const base = { id: r.messageId, day: "", at: "", ts: r.createdAt };
  if (r.kind === "text" || r.kind === "agent") {
    // the product's block types are not mapped yet (GAPS.md), so a message shows its words
    const taken = (r.mentions ?? []).length > 0 || (r.blocks ?? []).some((b) => b.type === "from_thread");
    const goal = (r.blocks ?? []).map((b) => (b.type === "goal" ? obj(b.data) : {})).find((d) => d["kind"] === "draft");
    const calls = (r.mentions ?? []).filter((m) => m.kind === "agent").map((m) => m.id);
    const work = workedOf(r);
    const saved = savedDuring(r);
    return { k: "m", ...base, ...(work ? { work } : {}), ...(saved ? { saved } : {}), by: r.filledBy ?? r.author.id, ...(r.filledBy ? { sentFor: r.author.id } : {}), text: r.body, seq: r.threadSeq, ...afterOf(r), ...(calls.length ? { calls } : {}), ...(goal ? { goal: str(goal["goalId"]) } : {}), ...(taken ? { taken } : {}) };
  }
  // a job an agent made here is a card with its own buttons
  const made = (r.blocks ?? []).map((b) => (b.type === "link_card" ? obj(b.data) : {})).find((d) => obj(d["target"])["type"] === "automation");
  if (made) return { k: "job", ...base, ...(r.author.kind === "agent" ? { by: r.author.id } : {}), job: str(obj(made["target"])["id"]), name: str(made["title"]), body: str(made["body"]) };
  // memory's line in a shared chat: what was saved is behind it, with Undo
  const noted = notedIn(r);
  if (noted) return { k: "line", ...base, text: noted.text, noted };
  // a line about a thread opens it; someone who may not read that thread gets the words alone (the server says which, in the card's reach)
  const about = (r.blocks ?? []).map((b) => (b.type === "link_card" ? obj(b.data) : {})).find((d) => obj(d["target"])["type"] === "thread");
  if (about) return { k: "line", ...base, text: r.body, ...(about["reach"] === "none" ? {} : { thread: str(obj(about["target"])["id"]) }) };
  // Vyre's own line about a file or a task opens it
  const thing = (r.blocks ?? []).map(madeOf).find((m) => m !== null);
  if (thing) return { k: "line", ...base, ...madeLine(thing, r.body.trim() || undefined) };
  // a side question that was kept: the question and its answer are for everyone, under the one who kept it
  const kept = (r.blocks ?? []).map((b) => (b.type === "link_card" ? obj(b.data) : {})).find((d) => d["lead"] === "Aside" && str(d["body"]) !== "");
  if (kept) return { k: "m", ...base, by: r.author.id, text: `Side question: ${str(kept["title"])}\n\n${str(kept["body"])}` };
  // system and quiet lines become Notes. What they used and what allowed them is not on the message (GAPS.md), and is said so rather than invented.
  const none = "Not recorded on this line yet";
  return { k: "note", ...base, ...(r.kind === "system" && r.body.startsWith(STOPPED_LEAD) ? { whole: true as const } : {}), ...(isFreshLine(r.kind, r.body) ? { fresh: true as const } : {}), ...(r.author.kind === "agent" ? { by: r.author.id } : {}), text: r.body, facts: { why: none, used: none, allowedBy: none, checked: none } };
}

const failedData = (r: Row): Record<string, unknown> | undefined => (r.blocks ?? []).map((b) => (b.type === "turn_status" ? obj(b.data) : {})).find((d) => d["state"] === "failed");

/** One card for one message. A failed try gives way to what the same agent did next (a reply, or a newer failure) when no person spoke between, and to a newer try of the same turn wherever that is. A card the person talked past stays, and loses Try again once the agent has answered, so the same work is not asked for twice. A missing or refused AI account is said once, under the newest reply it stopped. */
function seen(r: Row, i: number, all: Row[]): Message[] {
  const later = (): Row[] => all.slice(i + 1);
  const overtaken = (turn: string): boolean => {
    if (r.kind !== "agent") return false;
    const next = later().find((x) => x.author.kind === "person" || (x.kind === "agent" && x.author.id === r.author.id && (x.body.trim() !== "" || failedData(x) !== undefined)));
    return (next !== undefined && next.author.kind !== "person") || (turn !== "" && later().some((x) => failedData(x)?.["retryOf"] === turn));
  };
  const answered = (): boolean => later().some((x) => x.kind === "agent" && x.body.trim() !== "" && (r.kind === "system" || x.author.id === r.author.id));
  const saidLater = (): boolean => later().some((x) => x.author.id === r.author.id && failedData(x)?.["code"] === failedData(r)?.["code"] && failedData(x)?.["message"] === failedData(r)?.["message"]);
  return messagesOf(r).flatMap((m): Message[] => {
    if (m.k !== "fail") return [m];
    if (overtaken(str(failedData(r)?.["turnId"])) || ((m.ai || m.go) && saidLater())) return [];
    if (!m.turn || !answered()) return [m];
    const { turn: _over, ...rest } = m;
    return [rest];
  });
}

/** A message, and what its blocks add: an approval the turn is parked on (an open ask, answered with tasks.act) and a quiet status line. The agent's words may be empty when it only parked. */
export function messagesOf(r: Row): Message[] {
  const job = jobLines(r);
  if (job) return [...job.before, ...messagesOf(job.rest), ...job.after];
  // Vyre's own line about a turn it could not answer (no license): its words once, and who can do something about it
  const stopped = r.kind === "system" ? (r.blocks ?? []).map((b) => (b.type === "turn_status" ? obj(b.data) : {})).find((d) => d["state"] === "failed") : undefined;
  if (stopped) return [{ k: "fail", id: r.messageId, day: "", at: "", ts: r.createdAt, text: r.body, ...(str(stopped["fix"]) ? { fix: str(stopped["fix"]) } : {}), ...(str(stopped["ask"]) ? { ask: str(stopped["ask"]), askName: str(stopped["askName"]) } : {}), ...(str(stopped["turnId"]) ? { turn: str(stopped["turnId"]) } : {}) }];
  // only the message a chat begins with: anyone can type these words later on
  const old = r.kind === "text" && r.threadSeq === 1 && r.author.kind === "person" ? oldWords(r.body) : undefined;
  if (old) return [{ k: "old", id: r.messageId, day: "", at: "", ts: r.createdAt, by: r.author.id, text: r.body, old }];
  if (r.kind === "text" && r.author.kind === "person" && (r.blocks ?? []).some((b) => b.type === "job_brief")) return [{ k: "brief", id: r.messageId, day: "", at: "", ts: r.createdAt, by: r.author.id, text: r.body, goal: jobOf(r.blocks ?? []) }];
  // a message of files alone has no words and is still a message
  const out: Message[] = r.body.trim() === "" && !filesOf(r).length && (r.kind === "text" || r.kind === "agent") ? [] : [messageOf(r)];
  for (const b of r.blocks ?? []) {
    const cos = cosNoteOf(b);
    if (cos && out[0]?.k === "m") out[0] = { ...out[0], cos };
    if (b.type === "plan") out.push(planMessage(b, { id: r.messageId, day: "", at: "", ts: r.createdAt }, r.author.id));
    if (b.type === "question") out.push(questionMessage(b, { id: r.messageId, day: "", at: "", ts: r.createdAt }, r.author.id));
    const at = { id: r.messageId, day: "", at: "", ts: r.createdAt };
    const need = needMessage(b, at, r.author.id) ?? installMessage(b, at, r.author.id) ?? chromeMessage(b, at, r.author.id) ?? accessMessage(b, at, r.author.id) ?? talkKeyMessage(b, at, r.author.id);
    if (need) {
      out.push(need);
      continue;
    }
    const made = madeOf(b);
    if (made) {
      const words = r.kind === "text" || r.kind === "agent";
      // a file under somebody's words is its card (withFiles); Vyre's own line has said it above
      if (!(words ? made.kind === "file" : r.body.trim() !== "")) out.push({ k: "line", id: r.messageId + ":" + b.id, day: "", at: "", ts: r.createdAt, ...madeLine(made), ...(made.kind === "page" && str(obj(b.data)["openFor"]) ? { for: str(obj(b.data)["openFor"]) } : {}) });
      continue;
    }
    if (b.type !== "turn_status") {
      const line = unseenLine(b.type === "tab_opened" ? { type: b.type, data: named(obj(b.data)) } : b, r.body);
      const request = requestIn(b);
      // a line of Vyre's own already says it in its words; the same thing twice in one message is said once
      const written = r.kind !== "agent" && r.kind !== "text" && r.body.trim() !== "";
      if (line && !written && !out.some((m) => m.k === "line" && m.text === line && m.request === request)) out.push({ k: "line", id: r.messageId + ":" + b.id, day: "", at: "", ts: r.createdAt, text: line, ...linkedOpen(b), ...(request ? { request } : {}), ...(b.type === "browser_screenshot" && obj(b.data)["live"] === true && str(obj(b.data)["agentId"]) ? { live: str(obj(b.data)["agentId"]) } : {}), ...(b.type === "tab_opened" ? openedOf(obj(b.data)) : {}) , ...shotOf(b) });
      continue;
    }
    const base = { id: r.messageId + ":" + b.id, day: "", at: "", ts: r.createdAt };
    // the 1.0 reading of how a turn ended (status.ts): a failure is its plain sentence and reason, a stop or a wait is a quiet line, a hold is an approval
    const v = statusView(b as unknown as Parameters<typeof statusView>[0], { details: false });
    // a waiting question or plan names its own block: it is its card, never an Allow or Deny (in the chat above the thread, thread-asks.ts reads it)
    if (v.kind === "approval" && v.taskId.startsWith("blk_")) continue;
    if (v.kind === "approval") out.push({ k: "ask", ...base, id: "ask:" + v.taskId, by: r.author.id, question: "Waiting for your OK", what: "", yes: "Allow", no: "Don't allow", task: v.taskId });
    // the question that turns an agent's tools on: a yes is the only answer, and leaving it is the no
    else if (v.kind === "turnon") out.push({ k: "ask", ...base, id: "ask:" + v.taskId, by: r.author.id, question: "Turn on tools?", what: "", yes: "Turn on", no: "", task: v.taskId, turnOn: true });
    else if (v.kind === "note") out.push({ k: "line", ...base, text: v.text, ...whoAnswered(obj(b.data)) });
    // a line that waits keeps its one way out (status.ts "wait"): run it on the server, Continue, Try now, Undo, Unlock
    else if (v.kind === "wait") out.push({ k: "line", ...base, text: v.text, wait: v.action, ...fullOf(obj(b.data), v.action, r.author.id) });
    else {
      const d = obj(v.block.data);
      // a failure the AI account can mend (the 1.0 words say which) leads there, and can be tried again afterwards
      const ai = wordsFor(str(d["code"])).next?.some((n) => n.key === "connect_ai") === true;
      // a failure that names the account opens that account itself in Settings, AI accounts
      const next = Array.isArray(d["next"]) ? d["next"].map((n) => obj(n)) : [];
      const named = next.find((n) => /^(replace_key|sign_in):./.test(str(n["key"])) && str(n["label"]) !== "");
      const go = named
        ? {
            key: str(named["key"]).startsWith("replace_key:") ? ("replace_key" as const) : ("sign_in" as const),
            label: str(named["label"]),
            at: str(named["key"]).slice(str(named["key"]).indexOf(":") + 1),
          }
        : undefined;
      // the reply's own ways out (status.ts "next"), beyond the AI account: each does what 1.0's button did (room.ts "way")
      const turnId = str(d["turnId"]);
      const ways = next.filter((n) => OWN_WAY.test(str(n["key"])) && str(n["label"]) !== "").map((n) => ({ key: str(n["key"]), label: str(n["label"]), turn: turnId, ...(str(n["key"]) === "turn_on_wsl" ? { steps: TURN_ON_WSL_TEXT } : {}) }));
      // Install runs the reply again by itself, so it stands in for Try again
      const installs = ways.some((w) => w.key.startsWith("install:"));
      const buttons = !!go || ai || ways.length > 0 || (d["retryable"] === true && !!turnId);
      const why = str(d["cause"]);
      const step = buttons || !str(d["step"]) || (str(d["message"]) + " " + why).toLowerCase().includes(str(d["step"]).toLowerCase()) ? "" : str(d["step"]);
      out.push({ k: "fail", ...(step ? { step } : {}), ...(ways.length ? { ways } : {}), ...base, by: r.author.id, text: str(d["message"]) || "That reply did not finish.", ...(str(d["cause"]) ? { why: str(d["cause"]) } : {}), ...(go ? { go } : ai ? { ai: true as const } : {}), ...(!installs && (go || ai || d["retryable"] === true) && turnId ? { turn: turnId } : {}) });
    }
  }
  return out;
}

/** The engine's note of who answered a held call (modules/engine/impl.ts): the request it is about and the name. */
const whoAnswered = (d: Record<string, unknown>): { answeredBy?: { request: string; by: string } } => (str(d["request"]) && str(d["by"]) ? { answeredBy: { request: str(d["request"]), by: str(d["by"]) } } : {});

/** A wait for a full AI account says when and whose, for the card above the box (full.ts). */
function fullOf(d: Record<string, unknown>, way: { key: string; label: string }, by: string): { full?: { turn: string; until: string; name: string; account: string; by: string } } {
  return way.label === "Try now" && typeof d["waits"] === "number" ? { full: { turn: str(d["turnId"]), until: resetWords(d["waits"]), name: str(d["accountName"]), account: str(d["account"]), by } } : {};
}

const OWN_WAY = /^(open_vault|set_space_key|run_on_server|run_on_my_computer|pick_model|turn_on_wsl|install:.+)$/;

/** The imported conversation each chat went on from, once any read named it. */
const oldSources = new Map<string, string>();

function rememberOldChat(t: ThreadRow): string {
  const oldChat = t.scopeType === "imported_session" && t.scopeId ? t.scopeId : (oldSources.get(t.threadId) ?? "");
  oldSources.set(t.threadId, oldChat);
  return oldChat;
}

async function oldChatFor(threadId: string, call: LiveCall): Promise<string> {
  const known = oldSources.get(threadId);
  if (known !== undefined) return known;
  const got = (await call("threads.get", { threadId }).catch(() => null)) as { thread?: ThreadRow } | null;
  if (!got?.thread) return "";
  return threadOf(got.thread).oldChat ?? "";
}

export function threadOf(t: ThreadRow): Thread {
  const done = t.closedAt !== undefined;
  const oldChat = rememberOldChat(t);
  const last = t.lastMessageAt ?? t.createdAt;
  const lead = t.agents.find((a) => a.mode === "lead")?.agentId;
  return {
    id: t.threadId,
    // never the starter (that is a person's id): a chat with no title is named by the room from its agent
    name: t.title ?? "",
    status: done ? "done" : "active",
    state: done ? "Done" : (t.preview ?? "Open"),
    faces: t.agents.map((a) => a.agentId),
    ...(lead ? { lead } : {}),
    ...(t.agents.length === 0 && t.members ? { people: t.members.filter((m) => m.kind === "person").map((m) => m.id) } : {}),
    moved: "",
    movedTs: last,
    startedTs: t.createdAt,
    ...(oldChat ? { oldChat } : {}),
    ...(t.hidingOff ? { hidingOff: true as const } : {}),
    ...(t.unread ? { unread: t.unread } : {}),
    ...(done ? { closedTs: t.closedAt as number } : {}),
    ...(t.parentThreadId && t.parentMessageId ? { from: { thread: t.parentThreadId, message: t.parentMessageId } } : {}),
  };
}

/** The row of one chat the list does not carry, or none when it is not there or not yours. A chat of many names no people: it is not a chat with one colleague. */
async function aloneRow(threadId: string, call: LiveCall): Promise<Thread[]> {
  const got = await call("threads.get", { threadId }).catch(() => null);
  if (!got) return [];
  const { people: _many, ...row } = threadOf((got as { thread: ThreadRow }).thread);
  return [row];
}

const threads: LiveMap = {
  cap: "threads.list",
  input: () => ({ kind: ["chat"], mine: true, order: "latest", limit: 40 }),
  out: (raw, input, _also, call) => {
    const project = str(obj(input)["project"]);
    const rows = (raw as CapMap["threads.list"]["out"]).threads;
    rows.forEach(rememberScope);
    // an id that is no project (project-data.ts): only the chats that carry it, never anyone else's
    const own = rows.filter((t) => t.scopeId === project || t.projectId === project);
    // a chat that belongs to no project is opened as "c:<thread>": its own row alone
    if (project.startsWith("c:")) {
      const listed = rows.filter((t) => t.threadId === project.slice(2));
      // the list leaves a project main chat and a channel out: its own row still names it
      return listed.length || !call ? listed.map(threadOf) : aloneRow(project.slice(2), call);
    }
    return own.map(threadOf);
  },
};

const brief: LiveMap = {
  cap: "chat.transcript.brief",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => str((raw as CapMap["chat.transcript.brief"]["out"]).text),
};
/** The file a browser step's picture is kept in, when it took one. */
function shotOf(b: { type: string; data?: unknown }): { shot?: { fileId: string } } {
  // only the line with the live card draws it
  const fileId = b.type === "browser_screenshot" && obj(b.data)["live"] === true ? str(obj(b.data)["fileId"]) : "";
  return fileId ? { shot: { fileId } } : {};
}

const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
/** The picture itself, for a picture file of up to 3 MB; anything else, or one that cannot be read, stays a file by name. */
async function picture(client: LiveClient, fileId: string, bytes: number): Promise<{ src?: string }> {
  if (bytes > 3 * 1024 * 1024) return {};
  try {
    const got = (await client.call("files.read", { fileId, as: "base64" })) as CapMap["files.read"]["out"];
    return got.base64 && !got.truncated && PICTURE.test(got.mime) ? { src: `data:${got.mime};base64,${got.base64}` } : {};
  } catch {
    return {};
  }
}

async function fileCard(client: LiveClient, known: Map<string, Block>, fileId: string): Promise<Block> {
  const have = known.get(fileId);
  if (have) return have;
  try {
    const f = ((await client.call("files.get", { fileId })) as CapMap["files.get"]["out"]).file;
    const made: Block = { kind: "file", name: f.name, meta: size(f.size), id: fileId, ...(await picture(client, fileId, f.size)) };
    known.set(fileId, made);
    return made;
  } catch {
    return { kind: "file", name: "File", meta: "" };
  }
}

/** The pictures of browser steps. One this person may not open is not shown: the line says what was done either way. */
async function withShots(client: LiveClient, messages: Message[]): Promise<Message[]> {
  const known = fileCards.get(client) ?? new Map<string, Block>();
  fileCards.set(client, known);
  return Promise.all(messages.map(async (m) => {
    if (m.k !== "line" || !m.shot) return m;
    const card = await fileCard(client, known, m.shot.fileId);
    return card.kind === "file" && card.src ? { ...m, shot: { fileId: m.shot.fileId, src: card.src } } : m;
  }));
}

/** A message's files by name. A name is read once for each client; a file this person may not open is just "File". */
const fileCards = new WeakMap<LiveClient, Map<string, Block>>();
async function withFiles(client: LiveClient, rows: Row[], messages: Message[]): Promise<Message[]> {
  const known = fileCards.get(client) ?? new Map<string, Block>();
  fileCards.set(client, known);
  const card = (fileId: string): Promise<Block> => fileCard(client, known, fileId);
  const one = (f: { id: string; shut: boolean }): Block | Promise<Block> => (f.shut ? { kind: "file", name: SHUT.file, meta: "" } : card(f.id));
  const files = new Map(await Promise.all(rows.filter((r) => filesOf(r).length).map(async (r) => [r.messageId, await Promise.all(filesOf(r).map(one))] as const)));
  return messages.map((m) => (m.k === "m" && files.has(m.id) ? { ...m, blocks: [...(m.blocks ?? []), ...(files.get(m.id) ?? [])] } : m));
}

const byTime = (raw: unknown): Row[] => [...(raw as CapMap["chat.messages.list"]["out"]).messages].sort((a, b) => a.threadSeq - b.threadSeq);

/** The messages as a person reads them, before their files and replies are read. */
function shown(rows: Row[]): Message[] {
  // a waiting question or plan is its own card: the turn parked on it is not also an Allow or Deny
  const asked = new Set([...questionTasks(rows), ...planTasks(rows)]);
  // a message Vyre marked as only carrying a card's answer: the card's own line says it
  return newestNeeds(rows.filter((r) => !(r.blocks ?? []).some((b) => b.type === "card_answer")).flatMap(seen)).filter((m) => !(m.k === "ask" && m.task && asked.has(m.task))).map((m) => {
    if (m.k !== "m") return m;
    const row = m.work ? rows.find((r) => r.messageId === m.id) : undefined;
    return { ...m, text: plainAnswer(m.text, rows), ...(m.work && row ? { work: { ...m.work, steps: foldLines(row, withWritten(row, m.work.steps, rows)) } } : {}) };
  });
}

const threadOut: NonNullable<LiveMap["out"]> = (raw, i, _also, call, client) => {
  const out = raw as CapMap["chat.messages.list"]["out"];
  const rows = byTime(raw);
  const messages = shown(rows);
  // the thread's own row (name, faces) is filled in by the room from the thread list
  const view: ThreadView = { thread: { id: str(obj(i)["thread"]), name: "", status: "active", state: "", faces: [], moved: "" }, messages, ...(out.hasMore && rows[0] ? { older: rows[0].threadSeq } : {}) };
  const filed = client && rows.some((r) => filesOf(r).length) ? withFiles(client, rows, messages) : null;
  // an "Opened" line that came without the file's name reads it
  const opened = client && messages.some(unread) ? Promise.resolve(filed ?? messages).then((m) => withNames(client, m)) : filed;
  const full = client && messages.some((m) => m.k === "line" && m.shot) ? Promise.resolve(opened ?? messages).then((m) => withShots(client, m)) : opened;
  if (!call) return full ? full.then((m) => ({ ...view, messages: m })) : view;
  return Promise.resolve(full ?? messages).then((m) => withThreadAsks(call, rows, m)).then((m) => withJobs(call, m)).then((m) => withAnswers(call, client, m)).then((m) => withReplies(call, view.thread.id, m)).then((m) => ({ ...view, messages: m }));
};

/** Passwords are not hidden from the AI in this chat although the Space hides them. Asked of the chat itself: a chat with one agent is no row of any list. Not known says nothing. */
const hidingOff = async (call: LiveCall, threadId: string): Promise<boolean> => call("threads.hiding", { threadId }).then((r) => obj(r)["space"] === true && obj(r)["hides"] === false, () => false);

const thread: LiveMap = {
  cap: "chat.messages.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), limit: 80 }),
  gone: SHUT_VIEW,
  out: (raw, i, also, call, client) => {
    const view = threadOut(raw, i, also, call, client);
    if (!call) return view;
    // read side by side: a chat opens no later for it
    const rows = byTime(raw);
    const tid = str(obj(i)["thread"]);
    const own = ownAsk(call, tid, shown(rows), [...questionTasks(rows), ...planTasks(rows)]);
    return Promise.all([view, own, posted(call, tid), hidingOff(call, tid), ran(call, tid)]).then(([v, o, p, off, r]) => {
      const t = v as ThreadView;
      const done: ThreadView = { ...t, ...(off ? { thread: { ...t.thread, hidingOff: true as const } } : {}), messages: [...placed(t.messages, [...p, ...r], t.older !== undefined), ...o] };
      if (!t.messages.some((m) => m.k === "old")) return done;
      return oldChatFor(tid, call).then((oldChat) => (oldChat ? { ...done, thread: { ...done.thread, oldChat } } : done));
    });
  },
};

/** The whole old chat of an imported conversation, from the archive of the messages that kept each id. */
const oldFull: LiveMap = {
  cap: "sessions.get",
  input: (i) => ({ conversationId: str(obj(i)["conversationId"]) }),
  out: (raw) => ({ messages: (raw as CapMap["sessions.get"]["out"]).messages }),
};

/** A page further back, made the same way as the newest one. */
const older: LiveMap = {
  cap: "chat.messages.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), before: Number(obj(i)["before"]), limit: 200 }),
  out: async (...a) => {
    const view = (await threadOut(...a)) as ThreadView;
    return { messages: view.messages, before: view.older ?? null };
  },
};

/** A project's threads with the one line of state code writes for each (threads.list_with_state). */
export function projectThreadOf(t: CapMap["threads.list_with_state"]["out"]["threads"][number]): Thread {
  const base = threadOf(t as unknown as ThreadRow);
  // the only agent in a chat answers there whatever its mode says (lib/route.ts)
  const lead = (t.agents.find((a) => a.mode === "lead") ?? (t.kind === "chat" && t.agents.length === 1 ? t.agents[0] : undefined))?.agentId;
  const needs = t.closedAt === undefined && t.lineKind === "asked";
  return {
    ...base,
    status: t.closedAt !== undefined ? "done" : needs ? "needs" : "active",
    state: t.line ?? base.state,
    ...(needs && t.line ? { question: t.line } : {}),
    ...(t.lineAt !== undefined ? { movedTs: t.lineAt } : {}),
    ...(lead ? { lead } : {}),
    ...(t.working ? { working: true } : {}),
    ...(t.archived ? { archived: true } : {}),
    // the server puts away a chat or an ask of its own, never a thread under a message (modules/chat/handlers/archive.ts)
    ...(t.parentThreadId || (t.kind !== "chat" && t.kind !== "ask") ? { fixed: true as const } : {}),
    ...(t.parentThreadId && t.parentMessageId ? { from: { thread: t.parentThreadId, message: t.parentMessageId } } : {}),
  };
}

const projectThreads: LiveMap = {
  cap: "threads.list_with_state",
  input: (i) => ({ projectId: str(obj(i)["projectId"]), state: "all", withArchived: true, tzOffsetMin: Number(obj(i)["tzOffsetMin"]) || 0, limit: 100 }),
  out: (raw) => (raw as CapMap["threads.list_with_state"]["out"]).threads.map(projectThreadOf),
};

/** The chat with one agent and the threads beside it: the server says which chat is the main one, and it is not among the rows. */
const agentThreads: LiveMap = {
  cap: "threads.list_with_state",
  input: (i) => ({ agentId: str(obj(i)["agentId"]), state: "all", withArchived: true, tzOffsetMin: Number(obj(i)["tzOffsetMin"]) || 0, limit: 100 }),
  out: (raw, input) => {
    const { threads, main } = raw as CapMap["threads.list_with_state"]["out"];
    const agent = str(obj(input)["agentId"]);
    const rows = threads.map(projectThreadOf).filter((t) => t.id !== main);
    return main ? [{ id: main, name: str(obj(input)["name"]), main: true, status: "active", state: "", faces: [agent], moved: "", lead: agent } satisfies Thread, ...rows] : rows;
  },
};

const goal: LiveMap = {
  cap: "goals.get",
  input: (i) => ({ goalId: str(obj(i)["id"]) }),
  out: (raw) => {
    const g = (raw as CapMap["goals.get"]["out"]).goal;
    return { ...(g.projectId ? { projectId: g.projectId } : {}), lead: g.leadAgentId };
  },
};

/** A project is its goal, so its pause is the goal's. */
const pause: LiveMap = {
  cap: "goals.get",
  input: (i) => ({ goalId: str(obj(i)["project"]) }),
  out: (raw) => pauseOf((raw as CapMap["goals.get"]["out"]).goal),
};

const record: LiveMap = {
  cap: "projects.get",
  input: (i) => ({ projectId: str(obj(i)["projectId"]) }),
  out: (raw) => {
    const p = (raw as CapMap["projects.get"]["out"]).project;
    return { name: p.title, recordId: p.recordId, channelId: p.channelId, folderId: p.folderId, ...(p.mark ? { mark: p.mark } : {}), ...(p.lead?.startsWith("agt_") ? { lead: p.lead } : {}) };
  },
};

/** The project's main chat is its channel's own chat. */
const channel: LiveMap = {
  cap: "channels.get",
  input: (i) => ({ channelId: str(obj(i)["channelId"]) }),
  out: (raw) => {
    const c = (raw as CapMap["channels.get"]["out"]).channel;
    const lead = c.agents.find((a) => a.mode === "lead")?.agentId;
    return { thread: c.mainThreadId, ...(lead ? { lead } : {}) };
  },
};

const team: LiveMap = {
  cap: "projects.members.list",
  input: (i) => ({ projectId: str(obj(i)["projectId"]) }),
  out: (raw) => (raw as CapMap["projects.members.list"]["out"]).members.filter((m) => m.kind === "agent").map((m) => m.principal),
};

const managers: LiveMap = {
  cap: "projects.members.list",
  input: (i) => ({ projectId: str(obj(i)["projectId"]) }),
  out: (raw) => (raw as CapMap["projects.members.list"]["out"]).members.filter((m) => m.role === "lead").map((m) => m.principal),
};

const goalCount: LiveMap = {
  cap: "goals.count",
  input: (i) => ({ projectId: str(obj(i)["projectId"]) }),
  out: (raw) => (raw as { count?: number }).count ?? null,
};
/** The goals of a project the reader may open: whether each is over, and the agent that leads it. */
const goalStates: LiveMap = {
  cap: "goals.list",
  input: (i) => ({ scope: "project", projectId: str(obj(i)["projectId"]) }),
  out: (raw) => (raw as { goals?: { status: string; leadAgentId?: string }[] }).goals?.map((g) => ({ status: g.status, ...(g.leadAgentId ? { lead: g.leadAgentId } : {}) })) ?? null,
};
const fileCount: LiveMap = {
  cap: "files.list",
  input: (i) => ({ folder: str(obj(i)["folderId"]), limit: 1 }),
  out: (raw) => (raw as { total?: number }).total ?? null,
};

/** The turns an agent is writing in a thread now (engine.live_turns). The room reads it again whenever the Space changes. A piece-by-piece stream needs a socket the provider can open per thread; the turn frames travel on the sync socket today (GAPS.md). */
const live: LiveMap = {
  cap: "engine.live_turns",
  input: (i) => ({ threadId: str(obj(i)["thread"]), ...(obj(i)["replies"] ? { replies: true } : {}) }),
  out: (raw) => (raw as CapMap["engine.live_turns"]["out"]).turns.map((t) => ({ by: t.agentId, text: t.step ?? "", ...(t.threadId ? { thread: t.threadId } : {}) })),
};

/** Messages nobody has read yet: not the ones a turn is already answering. */
const waits: LiveMap = {
  cap: "engine.queue.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => (raw as CapMap["engine.queue.list"]["out"]).items.flatMap((x) => (x.kind === "message" && x.state === "queued" && x.messageId ? [x.messageId] : [])),
};

/** Commands left running in a chat. The list names one row of each tree of work, so each tree is read for the others. */
/** The name the engine gives a command when it saved no words for it (modules/engine/background-jobs.ts). */
const UNNAMED = "A command in the terminal";
const running: LiveMap = {
  cap: "runs.tree.find",
  input: (i) => ({ threadId: str(obj(i)["thread"]), active: true }),
  out: async (raw, i, _also, call) => {
    if (!call) return [];
    const { roots } = raw as CapMap["runs.tree.find"]["out"];
    const trees = await Promise.all(roots.map(async (r) => ({ full: r.full, ...((await call("runs.tree.get", { runId: r.rootRun })) as CapMap["runs.tree.get"]["out"]) })));
    return trees
      // who may not see all of a tree is told that a command goes on, not whose it is or in which chat, and may not stop it
      .flatMap((x) => x.nodes.filter((n) => n.kind === "terminal" && n.status === "running" && (n.threadId === obj(i)["thread"] || (!x.full && n.threadId === undefined))).map((n) => ({ n, full: x.full })))
      .map(({ n, full }): Running => ({ id: n.id, by: n.whoId ?? "", began: n.startedAt, mayStop: full && n.can?.manage !== false, ...(n.name && n.name !== UNNAMED ? { what: n.name } : {}) }))
      .sort((a, b) => a.began - b.began);
  },
};

/** The helpers and teammates under a chat (engine.crew.status), only those still at it. A subagent has no chat of its own. */
const crew: LiveMap = {
  cap: "engine.crew.status",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => {
    const { members, totals } = raw as CapMap["engine.crew.status"]["out"];
    if (!totals.working && !totals.needsYou) return null;
    return {
      total: totals.members,
      done: totals.done,
      working: totals.working,
      needs: totals.needsYou,
      members: members.flatMap((m) =>
        m.state === "working" || m.state === "needs_you"
          ? [{ id: m.id, agent: m.agentId, title: m.name ?? m.title, state: m.state, ...(m.step ? { step: m.step } : {}), chat: m.kind !== "subagent", ...(m.kind === "teammate" ? { mate: true } : {}) }]
          : [],
      ),
    };
  },
};

/** The work beside a chat, from the log (engine.work.view): every row and number, and the one answer to whether it is done. */
const work: LiveMap = {
  cap: "engine.work.view",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => truthOf(raw),
};

/** What only the Gate knows about a held approval: its group, and how it ended. A reader who may not see the hold gets none of it. */
async function gateSays(call: LiveCall | undefined, blocks: readonly { type: string; data: unknown }[]): Promise<Pick<RawHold, "group" | "ended" | "endedWhy" | "offer" | "holdSeconds"> & { closed?: true }> {
  const holdId = str(obj(blocks.find((b) => b.type === "approval")?.data)["holdId"]);
  if (!call || !holdId) return {};
  const got = (await call("gate.holds.get", { holdId }).catch(() => null)) as CapMap["gate.holds.get"]["out"] | null;
  const h = (got?.hold ?? {}) as Pick<RawHold, "group" | "ended" | "endedWhy" | "holdSeconds">;
  // an ask nobody has to answer is over, even where its task did not close
  return { ...(got?.offer ? { offer: got.offer as NonNullable<RawHold["offer"]> } : {}), ...(h.group ? { group: h.group } : {}), ...(h.holdSeconds ? { holdSeconds: h.holdSeconds } : {}), ...(h.ended ? { ended: h.ended } : {}), ...(h.endedWhy ? { endedWhy: h.endedWhy } : {}), ...(h.ended === "not_needed" ? { closed: true } : {}) };
}

/** A held approval, from its task (the same task the 1.0 approval card reads): the title, the summary and the blocks the Gate wrote. The room turns them into words (hold.ts). */
const hold: LiveMap = {
  cap: "tasks.get",
  input: (i) => ({ taskId: str(obj(i)["task"]) }),
  out: async (raw, _i, _also, call) => {
    const t = (raw as CapMap["tasks.get"]["out"]).task;
    const gate = await gateSays(call, t.blocks);
    return { title: t.title, assigned: str(obj(t.assigned)["id"]), ...(t.priority === "urgent" ? { urgent: true as const } : {}), ...(sharedAsk(t) ? { shared: true as const } : {}), ...(t.snoozedUntil ? { snoozedUntil: t.snoozedUntil } : {}), ...(t.state === "done" || t.state === "canceled" ? { closed: true, ...(t.state === "done" ? { done: true } : {}) } : {}), ...(t.summary ? { summary: t.summary } : {}), ...((t as { digest?: unknown }).digest ? { digest: String((t as { digest?: unknown }).digest) } : {}), blocks: t.blocks.map((b) => ({ type: b.type, data: b.data })), ...gate };
  },
};

/** The current text of a file a held edit would change, for the lines that change. */
const holdText: LiveMap = {
  cap: "files.read",
  input: (i) => ({ fileId: str(obj(i)["fileId"]), as: "text" }),
  out: (raw) => {
    const t = (raw as { text?: unknown }).text;
    return typeof t === "string" ? t : null;
  },
};

/** The key a held test read would send and the host, as the server resolves them (the same read the 1.0 card does); and the keys and hosts of a held connector binding. */
const holdKey: LiveMap = { cap: "automations.key_hosts.pending", input: (i) => obj(obj(i)["input"]) };
const holdBind: LiveMap = { cap: "automations.key_hosts.pending_bind", input: (i) => obj(obj(i)["input"]) };

/** One chat's own row, for a guest, who may open it but may not list chats. */
const own: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => threadOf((raw as { thread: ThreadRow }).thread),
};

const speaks: LiveMap = { cap: "talk.status", input: () => ({}), out: (raw) => obj(raw)["speaks"] === true };

/** Is there a voice that hears this person? */
const talk: LiveMap = {
  cap: "talk.status",
  input: () => ({}),
  out: (raw) => (obj(raw)["on"] !== true ? "off" : obj(raw)["source"] === "none" ? "unset" : "on"),
};

/** What a guest may do in a chat (guest.ts): the level the server gives the caller on it. */
const level: LiveMap = {
  cap: "access.reach",
  input: (i) => ({ items: [{ type: "thread", id: str(obj(i)["thread"]) }] }),
  out: (raw) => {
    const l = (raw as CapMap["access.reach"]["out"]).items[0]?.level ?? "none";
    return l === "none" || l === "view" ? l : "reply";
  },
};

/** The answer to a side question: the last thing the agent wrote in its own quiet thread. */
const aside: LiveMap = {
  cap: "chat.messages.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), limit: 20 }),
  out: (raw) => {
    const said = [...(raw as CapMap["chat.messages.list"]["out"]).messages].sort((a, b) => b.threadSeq - a.threadSeq).find((m) => m.author.kind === "agent" && m.body.trim() !== "");
    if (said) return { answer: said.body.trim() };
    const failed = (raw as CapMap["chat.messages.list"]["out"]).messages.some((m) => m.author.kind === "agent" && (m.blocks ?? []).some((b) => b.type === "turn_status" && (b.data as { state?: unknown }).state === "failed"));
    return failed ? { failed: true } : {};
  },
};

export const maps: LiveMaps = {
  get: { ...chatMenuMaps.get, ...absentMaps.get, ...messageMaps.get, ...signinMaps.get, ...keptGet, "room.places": placesMap, "room.space": spaceNameMap, "room.chapters": { cap: "chat.chapters", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: (raw) => raw }, "room.catchup": { cap: "chat.catch_up", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: (raw) => raw }, "room.pause": pause, "room.brain": brain, "room.wrote": wrote, "room.answering": answering, "room.ai.models": aiModels, "room.ai.used": aiUsed, "room.full": full, "room.folder_notes": folderNotesMap, "room.brief": brief, "room.level": level, "room.row": own, "room.agent": { cap: "agents.get", input: (i) => ({ agentId: str(obj(i)["id"]) }), out: (a) => (a as CapMap["agents.get"]["out"]).agent }, "room.role": { cap: "spaces.switcher", input: () => ({}), out: (a) => (a as CapMap["spaces.switcher"]["out"]).role }, "room.assistant": { cap: "agents.list", input: () => ({ section: "personal", limit: 100 }), out: assistantOf }, "room.talk": talk, "room.skills": skillsMap, "room.speaks": speaks, "room.goal": goal, "room.record": record, "room.channel": channel, "room.team": team, "room.managers": managers, "room.old_chats": { cap: "sessions.list", input: (i) => ({ projectId: str(obj(i)["projectId"]), limit: 100 }), out: (a, i, _also, call) => oldChats(a, call, { projectId: str(obj(i)["projectId"]) }) }, "room.filecount": fileCount, "room.goalcount": goalCount, "room.goalstates": goalStates, "room.project.threads": projectThreads, "room.agent.threads": agentThreads, "room.threads": threads, "room.thread": thread, "room.older": older, "room.old_full": oldFull, "room.live": live, "room.waits": waits, "room.crew": crew, "room.work": work, "room.running": running, "room.aside": aside, "room.hold": hold, "room.install.plan": installPlan, "room.command.where": commandWhere, "room.command.tail": commandTail, "room.need.key": needKey, "room.need.connect": needConnect, "room.connect.told": connectTold, "room.need.access": needAccess, "room.voice": voice, "room.hold.text": holdText, "room.hold.key": holdKey, "room.hold.bind": holdBind },
  act: {
    ...chatMenuMaps.act,
    ...absentMaps.act,
    ...messageMaps.act,
    ...signinMaps.act,
    ...keptAct,
    ...jobActs,
    ...voiceActs,
    "room.brain.set": brainSet,
    "room.compact": compact,
    "room.old_chat.continue": goOnMap,
    "room.project.propose": proposeMap,
    "room.project.make": makeMap,
    "room.talk.session": { cap: "talk.session", input: () => ({}), out: (a) => a },
    "room.read_aloud": { cap: "talk.read_aloud", input: (i) => i, out: (a) => a },
    "room.talk.end": { cap: "talk.session_end", input: (i) => i, out: () => ({ ok: true }) },
    "room.goal.start": { cap: "goals.confirm", input: (i) => ({ goalId: str(obj(i)["id"]) }), out: () => ({ ok: true }) },
    "room.pause": { cap: "goals.pause", input: (i) => ({ goalId: str(obj(i)["project"]) }), out: () => ({ ok: true }) },
    "room.resume": { cap: "goals.resume", input: (i) => ({ goalId: str(obj(i)["project"]) }), out: () => ({ ok: true }) },
    ...uploadActs,
    "room.home.say": homeSayMap,
    "room.send": {
      cap: "chat.post",
      input: async (i, _call, client) => {
        const post = { threadId: str(obj(i)["thread"]), body: str(obj(i)["text"]), idempotencyKey: str(obj(i)["key"]) || key(), ...(str(obj(i)["replyTo"]) ? { replyTo: str(obj(i)["replyTo"]) } : {}), ...called(str(obj(i)["text"]), client) };
        const files = (obj(i)["files"] ?? []) as File[];
        if (!files.length || !client) return post;
        const attachments = await storeOnce(client, files, post.idempotencyKey, obj(i)["onStored"] as ((n: number) => void) | undefined, post.threadId);
        return { ...post, attachments };
      },
      out: (raw) => {
        const m = (raw as CapMap["chat.post"]["out"]).message;
        return { ok: !!m, ...(m ? { message: m.messageId } : {}) };
      },
    },
    "room.running.stop": { cap: "runs.node.control", input: (i) => ({ runId: str(obj(i)["run"]), action: "stop" }), out: () => ({ ok: true }) },
    "room.crew.stop": { cap: "engine.helpers.stop_all", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: (raw) => ({ stopped: (raw as { stopped: number }).stopped }) },
    "room.now": { cap: "engine.move_to_background", input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]) }), out: (raw) => raw as CapMap["engine.move_to_background"]["out"] },
    "room.background": { cap: "engine.move_to_background", input: (i) => ({ threadId: str(obj(i)["thread"]), ...(obj(i)["agent"] ? { agentId: str(obj(i)["agent"]) } : {}) }), out: (raw) => raw as CapMap["engine.move_to_background"]["out"] },
    "room.unqueue": { cap: "engine.drop_queued", input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]) }), out: (raw) => ({ dropped: (raw as CapMap["engine.drop_queued"]["out"]).dropped }) },
    "room.aside.ask": { cap: "chat.aside", input: (i) => ({ threadId: str(obj(i)["thread"]), question: str(obj(i)["question"]), idempotencyKey: str(obj(i)["key"]) }), out: (raw) => ({ aside: (raw as CapMap["chat.aside"]["out"]).asideThreadId }) },
    "room.aside.keep": { cap: "chat.aside_keep", input: (i) => ({ asideThreadId: str(obj(i)["aside"]), idempotencyKey: str(obj(i)["key"]) }), out: () => ({ ok: true }) },
    "room.aside.close": { cap: "threads.delete", input: (i) => ({ threadId: str(obj(i)["aside"]) }), out: () => ({ ok: true }) },
    "room.unsay": { cap: "chat.delete_message", input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]) }), out: () => ({ ok: true }) },
    "room.run_on_server": { cap: "engine.placement.set", input: (i) => ({ threadId: str(obj(i)["thread"]), target: "space", once: true }), out: () => ({ ok: true }) },
    "room.place.set": placeSetMap,
    "room.run_here": { cap: "engine.placement.set", input: (i) => ({ threadId: str(obj(i)["thread"]), target: "device" }), out: () => ({ ok: true }) },
    "room.untrash": { cap: "files.restore", input: (i) => ({ fileId: str(obj(i)["file"]), idempotencyKey: "undo-" + str(obj(i)["file"]) }), out: () => ({ ok: true }) },
    "room.allow_changes": { cap: "changesets.approve", input: (i) => ({ changesetId: str(obj(i)["change"]), push: false, idempotencyKey: "allow-" + str(obj(i)["change"]) }), out: () => ({ ok: true }) },
    "room.retry": { cap: "engine.turn.retry", input: (i) => ({ turnId: str(obj(i)["turn"]) }), out: () => ({ ok: true }) },
    "room.warm": { cap: "engine.warm", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: (raw) => ({ ok: (raw as CapMap["engine.warm"]["out"]).warm }) },
    "room.stop": { cap: "engine.stop", input: (i) => ({ threadId: str(obj(i)["thread"]), ...(obj(i)["agent"] ? { agentId: str(obj(i)["agent"]), keepWaiting: true } : {}) }), out: () => ({ ok: true }) },
    "room.thread.new": {
      // threads.start and not chat.start: chat.start does not know projectId, and the chat would land outside the project
      cap: "threads.start",
      input: (i) => {
        const lead = str(obj(i)["lead"]);
        const project = str(obj(i)["project"]);
        // a thread beside your chat with an agent: that agent, and nothing else about where it lives
        if (obj(i)["solo"]) return { kind: "chat", agentIds: [lead], idempotencyKey: key() };
        return { kind: "chat", agentIds: lead ? [lead] : [], ...(obj(i)["real"] ? { projectId: project } : { scopeType: "project", scopeId: project }), idempotencyKey: key() };
      },
      out: (raw) => ({ thread: (raw as CapMap["threads.start"]["out"]).thread.threadId }),
    },
    "room.thread.fork": {
      cap: "chat.fork",
      input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]), idempotencyKey: key() }),
      out: (raw) => ({ thread: (raw as CapMap["chat.fork"]["out"]).thread.threadId }),
    },
    // in a project the new thread stays one of the project's threads; nothing is copied, and the source keeps a line that opens it
    "room.thread.continue": {
      cap: "threads.continue_from",
      input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]), idempotencyKey: key() }),
      out: (raw) => ({ thread: (raw as CapMap["threads.continue_from"]["out"]).thread.threadId }),
    },
    "room.lead": { cap: "threads.add_agent", input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), mode: "lead" }), out: () => ({ ok: true }) },
    "room.rename": { cap: "agents.update", input: (i) => ({ agentId: str(obj(i)["id"]), patch: { name: str(obj(i)["name"]) } }), out: () => ({ ok: true }) },
    "room.project.lead": { cap: "projects.members.set", input: (i) => ({ projectId: str(obj(i)["project"]), principal: str(obj(i)["agent"]), role: "lead", idempotencyKey: key() }), out: () => ({ ok: true }) },
    // the folder is what a project with no icon shows, so picking it takes the icon off
    "room.mark": { cap: "projects.set", input: (i) => ({ projectId: str(obj(i)["project"]), mark: str(obj(i)["mark"]) === "folder" ? null : str(obj(i)["mark"]) }), out: () => ({ ok: true }) },
    "room.ask_person": { cap: "chat.start", input: (i) => ({ kind: "chat", agentIds: [], personId: str(obj(i)["person"]), idempotencyKey: key() }), out: (raw) => ({ thread: (raw as CapMap["chat.start"]["out"]).thread.threadId }) },
    // reading a thread marks it read: the next visit draws "Since you were here" from what was unread
    "room.seen": { cap: "threads.mark_read", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: () => ({ ok: true }) },
    // said while the chat is on screen: an agent's "open it here" opens only then (the server keeps it for 75 seconds)
    "room.viewing": { cap: "sites.chat_viewing", input: (i) => ({ threadId: str(obj(i)["thread"]), ...(str(obj(i)["opened"]) ? { opened: str(obj(i)["opened"]) } : {}), ...(Array.isArray(obj(i)["beside"]) ? { beside: obj(i)["beside"] } : {}) }), out: () => ({ ok: true }) },
    // a pick or words for an agent's question: the block itself, so it is answered also when no task was made for it
    "room.answer.question": {
      cap: "chat.answer_block",
      input: (i) => ({ threadId: str(obj(i)["thread"]), blockId: str(obj(i)["block"]), answer: { keys: (obj(i)["keys"] ?? []) as string[], ...(str(obj(i)["text"]) ? { text: str(obj(i)["text"]) } : {}) } }),
      out: () => ({ ok: true }),
    },
    "room.question.put_away": { cap: "chat.question.put_away", input: (i) => ({ threadId: str(obj(i)["thread"]), blockId: str(obj(i)["block"]) }), out: () => ({ ok: true }) },
    // set aside: neither a yes nor a no, until a person brings it back
    "room.hold.put_away": { cap: "tasks.snooze", input: (i) => ({ taskId: str(obj(i)["task"]), aside: true }), out: () => ({ ok: true }) },
    "room.hold.bring_back": { cap: "tasks.snooze", input: (i) => ({ taskId: str(obj(i)["task"]), until: null }), out: () => ({ ok: true }) },
    // a yes or no to a plan: the plan itself
    "room.look.mark": { cap: "agents.look.mark", input: (i) => ({ ideaId: str(obj(i)["idea"]), mark: str(obj(i)["mark"]) }), out: () => ({ ok: true }) },
    "room.offer.answer": { cap: "gate.allow.set", input: (i) => ({ act: str(obj(i)["act"]), target: str(obj(i)["target"]), agentId: str(obj(i)["agent"]), threadId: str(obj(i)["thread"]), recipient: true, ...(str(obj(i)["sender"]) ? { sender: str(obj(i)["sender"]) } : {}), ...(obj(i)["keep"] ? { keepAsking: true } : {}) }), out: () => ({ ok: true }) },
    "room.allow.set": { cap: "gate.allow.set", input: (i) => ({ act: str(obj(i)["act"]), target: str(obj(i)["target"]), agentId: str(obj(i)["agent"]), ...(str(obj(i)["sender"]) ? { sender: str(obj(i)["sender"]) } : {}), ...(obj(i)["here"] ? { threadId: str(obj(i)["thread"]) } : { recipient: true }) }), out: () => ({ ok: true }) },
    "room.ask-again": { cap: "gate.allow.remove", input: (i) => ({ id: str(obj(i)["rule"]) }), out: () => ({ ok: true }) },
    "room.post.take": { cap: "forum.take_back", input: (i) => ({ postId: str(obj(i)["post"]), on: obj(i)["on"] === true }), out: () => ({ ok: true }) },
    "room.plan.approve": { cap: "chat.approve_plan", input: (i) => ({ threadId: str(obj(i)["thread"]), planId: str(obj(i)["plan"]) }), out: () => ({ ok: true }) },
    "room.plan.reject": { cap: "chat.plan.reject", input: (i) => ({ threadId: str(obj(i)["thread"]), planId: str(obj(i)["plan"]), ...(str(obj(i)["note"]) ? { note: str(obj(i)["note"]) } : {}) }), out: () => ({ ok: true }) },
    ...needActs,
    ...commandActs,
    ...installActs,
    ...chromeActs,
    ...connectActs,
    ...accessActs,
    // the yes to "Turn on your agent's tools?": the task is done, and the server turns them on
    "room.turnon": { cap: "tasks.transition", input: (i) => ({ taskId: str(obj(i)["task"]), to: "done" }), out: () => ({ ok: true }) },
    // Allow or Deny on a held approval: the task the hold is. A no goes without a note: nobody wrote one
    // the words of a held mail as the person changed them in its card
    "room.hold.edit": { cap: "gate.holds.revise", input: (i) => { const { task, ...edit } = obj(i); return { ...edit, taskId: str(task) }; }, out: () => ({ ok: true }) },
    "room.answer": {
      cap: "tasks.act",
      input: (i) => ({ taskId: str(obj(i)["ask"]).replace(/^ask:/, ""), ...(obj(i)["answer"] === "yes" ? { action: "approve", ...(obj(i)["digest"] ? { digest: str(obj(i)["digest"]) } : {}) } : { action: "reject" }) }),
      out: (raw) => ({ ok: true, ...invitedOf(raw) }),
    },
  },
  stream: { ...signinMaps.stream },
};
