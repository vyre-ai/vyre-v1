// The room's queries and actions mapped to what the product answers today (threads.*, chat.*, engine.*), for the shared live provider (ui/src/v2/provider).
// In 1.0 a thread is a chat and a project is the scope those chats carry. A name with no mapping is "not available yet" (GAPS.md): the provider answers null or refuses, and the room says so.
// Times stay as milliseconds here; the room writes "Today" and "9:41 AM" from them with the host's clock and the Space's time zone, so nothing here reads a clock.
import { called, ownAssistant } from "./called.ts";
import { pauseOf } from "../pause.ts";
import { plainAnswer, questionMessage, questionTasks } from "./question.ts";
import { planMessage, planTasks } from "./plan.ts";
import { withReplies } from "./replies.ts";
import { uploadAttachments } from "../chat-upload.ts";
import { size } from "../forum/files.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveClient, LiveMap, LiveMaps } from "../provider/types.ts";
import { brain, brainSet } from "./brain-maps.ts";
import { afterOf, messageMaps } from "./msg-maps.ts";
import { chatMenuMaps } from "../chatmenu/live.ts";
import { askPost } from "../../../../lib/ask-agent.ts";
import { statusView, wordsFor } from "../../../../apps/app/src/places/chats/conversation/status.ts";
import type { Block, Message, Thread, ThreadView } from "./queries.ts";

type Row = CapMap["chat.messages.list"]["out"]["messages"][number];
type ThreadRow = CapMap["threads.list"]["out"]["threads"][number];

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const key = (): string => globalThis.crypto.randomUUID();

export function messageOf(r: Row): Message {
  const base = { id: r.messageId, day: "", at: "", ts: r.createdAt };
  if (r.kind === "text" || r.kind === "agent") {
    // the product's block types are not mapped yet (GAPS.md), so a message shows its words
    const taken = (r.mentions ?? []).length > 0 || (r.blocks ?? []).some((b) => b.type === "from_thread");
    const goal = (r.blocks ?? []).map((b) => (b.type === "goal" ? obj(b.data) : {})).find((d) => d["kind"] === "draft");
    const calls = (r.mentions ?? []).filter((m) => m.kind === "agent").map((m) => m.id);
    return {
      k: "m",
      ...base,
      by: r.author.id,
      text: r.body,
      ...afterOf(r),
      ...(calls.length ? { calls } : {}),
      ...(goal ? { goal: str(goal["goalId"]) } : {}),
      ...(taken ? { taken } : {}),
    };
  }
  // a line about a thread opens it; someone who may not read that thread gets the words alone (the server says which, in the card's reach)
  const about = (r.blocks ?? [])
    .map((b) => (b.type === "link_card" ? obj(b.data) : {}))
    .find((d) => obj(d["target"])["type"] === "thread");
  if (about)
    return {
      k: "line",
      ...base,
      text: r.body,
      ...(about["reach"] === "none" ? {} : { thread: str(obj(about["target"])["id"]) }),
    };
  // system and quiet lines become Notes. What they used and what allowed them is not on the message (GAPS.md), and is said so rather than invented.
  const none = "Not recorded on this line yet";
  return {
    k: "note",
    ...base,
    ...(r.author.kind === "agent" ? { by: r.author.id } : {}),
    text: r.body,
    facts: { why: none, used: none, allowedBy: none, checked: none },
  };
}

/** A failure the agent has since answered after is history: it keeps its words and loses Try again, so the same work is not asked for twice. */
function seen(r: Row, i: number, all: Row[]): Message[] {
  const answered = (): boolean =>
    all
      .slice(i + 1)
      .some((x) => x.kind === "agent" && x.body.trim() !== "" && (r.kind === "system" || x.author.id === r.author.id));
  return messagesOf(r).map((m) => {
    if (m.k !== "fail" || !m.turn || !answered()) return m;
    const { turn: _over, ...rest } = m;
    return rest;
  });
}

/** A message, and what its blocks add: an approval the turn is parked on (an open ask, answered with tasks.act) and a quiet status line. The agent's words may be empty when it only parked. */
export function messagesOf(r: Row): Message[] {
  // Vyre's own line about a turn it could not answer (no license): its words once, and who can do something about it
  const stopped =
    r.kind === "system"
      ? (r.blocks ?? []).map((b) => (b.type === "turn_status" ? obj(b.data) : {})).find((d) => d["state"] === "failed")
      : undefined;
  if (stopped)
    return [
      {
        k: "fail",
        id: r.messageId,
        day: "",
        at: "",
        ts: r.createdAt,
        text: r.body,
        ...(str(stopped["fix"]) ? { fix: str(stopped["fix"]) } : {}),
        ...(str(stopped["ask"]) ? { ask: str(stopped["ask"]), askName: str(stopped["askName"]) } : {}),
        ...(str(stopped["turnId"]) ? { turn: str(stopped["turnId"]) } : {}),
      },
    ];
  // a message of files alone has no words and is still a message
  const out: Message[] =
    r.body.trim() === "" && !r.attachments?.length && (r.kind === "text" || r.kind === "agent") ? [] : [messageOf(r)];
  for (const b of r.blocks ?? []) {
    if (b.type === "plan") out.push(planMessage(b, { id: r.messageId, day: "", at: "", ts: r.createdAt }, r.author.id));
    if (b.type === "question")
      out.push(questionMessage(b, { id: r.messageId, day: "", at: "", ts: r.createdAt }, r.author.id));
    if (b.type !== "turn_status") continue;
    const base = { id: r.messageId + ":" + b.id, day: "", at: "", ts: r.createdAt };
    // the 1.0 reading of how a turn ended (status.ts): a failure is its plain sentence and reason, a stop or a wait is a quiet line, a hold is an approval
    const v = statusView(b as unknown as Parameters<typeof statusView>[0]);
    if (v.kind === "approval")
      out.push({
        k: "ask",
        ...base,
        id: "ask:" + v.taskId,
        by: r.author.id,
        question: "Waiting for your OK",
        what: "",
        yes: "Allow",
        no: "Deny",
        task: v.taskId,
      });
    // the question that turns an agent tools on has its button in the app chat (turn-on-card.tsx); this room has no press for it, and Needs you holds it
    else if (v.kind === "turnon") continue;
    else if (v.kind === "note" || v.kind === "wait") out.push({ k: "line", ...base, text: v.text });
    else {
      const d = obj(v.block.data);
      // a failure the AI account can mend (the 1.0 words say which) leads there, and can be tried again afterwards
      const ai = wordsFor(str(d["code"])).next?.some((n) => n.key === "connect_ai") === true;
      out.push({
        k: "fail",
        ...base,
        text: str(d["message"]) || "That reply did not finish.",
        ...(str(d["cause"]) ? { why: str(d["cause"]) } : {}),
        ...(ai ? { ai: true as const } : {}),
        ...((ai || d["retryable"] === true) && str(d["turnId"]) ? { turn: str(d["turnId"]) } : {}),
      });
    }
  }
  return out;
}

export function threadOf(t: ThreadRow): Thread {
  const done = t.closedAt !== undefined;
  const last = t.lastMessageAt ?? t.createdAt;
  return {
    id: t.threadId,
    // never the starter (that is a person's id): a chat with no title is named by the room from its agent
    name: t.title ?? "",
    status: done ? "done" : "active",
    state: done ? "Done" : (t.preview ?? "Open"),
    faces: t.agents.map((a) => a.agentId),
    ...(t.agents.length === 0 && t.members
      ? { people: t.members.filter((m) => m.kind === "person").map((m) => m.id) }
      : {}),
    moved: "",
    movedTs: last,
    startedTs: t.createdAt,
    ...(t.unread ? { unread: t.unread } : {}),
    ...(done ? { closedTs: t.closedAt as number } : {}),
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
/** A message's files by name. A name is read once for each client; a file this person may not open is just "File". */
const fileCards = new WeakMap<LiveClient, Map<string, Block>>();
async function withFiles(client: LiveClient, rows: Row[], messages: Message[]): Promise<Message[]> {
  const known = fileCards.get(client) ?? new Map<string, Block>();
  fileCards.set(client, known);
  const card = async (fileId: string): Promise<Block> => {
    const have = known.get(fileId);
    if (have) return have;
    try {
      const f = ((await client.call("files.get", { fileId })) as CapMap["files.get"]["out"]).file;
      const made: Block = { kind: "file", name: f.name, meta: size(f.size), id: fileId };
      known.set(fileId, made);
      return made;
    } catch {
      return { kind: "file", name: "File", meta: "" };
    }
  };
  const files = new Map(
    await Promise.all(
      rows
        .filter((r) => r.attachments?.length)
        .map(async (r) => [r.messageId, await Promise.all(r.attachments.map(card))] as const),
    ),
  );
  return messages.map((m) =>
    m.k === "m" && files.has(m.id) ? { ...m, blocks: [...(m.blocks ?? []), ...(files.get(m.id) ?? [])] } : m,
  );
}

const thread: LiveMap = {
  cap: "chat.messages.list",
  input: (i) => ({ threadId: str(obj(i)["thread"]), limit: 80 }),
  out: (raw, i, _also, call, client) => {
    const out = raw as CapMap["chat.messages.list"]["out"];
    const rows = [...out.messages].sort((a, b) => a.threadSeq - b.threadSeq);
    // a waiting question or plan is its own card: the turn parked on it is not also an Allow or Deny
    const asked = new Set([...questionTasks(rows), ...planTasks(rows)]);
    const messages = rows
      .flatMap(seen)
      .filter((m) => !(m.k === "ask" && m.task && asked.has(m.task)))
      .map((m) => (m.k === "m" ? { ...m, text: plainAnswer(m.text, rows) } : m));
    // the thread's own row (name, faces) is filled in by the room from the thread list
    const view: ThreadView = {
      thread: { id: str(obj(i)["thread"]), name: "", status: "active", state: "", faces: [], moved: "" },
      messages,
    };
    const filed = client && rows.some((r) => r.attachments?.length) ? withFiles(client, rows, messages) : null;
    if (!call) return filed ? filed.then((m) => ({ ...view, messages: m })) : view;
    return Promise.resolve(filed ?? messages)
      .then((m) => withReplies(call, view.thread.id, m))
      .then((m) => ({ ...view, messages: m }));
  },
};

/** A project's threads with the one line of state code writes for each (threads.list_with_state). */
export function projectThreadOf(t: CapMap["threads.list_with_state"]["out"]["threads"][number]): Thread {
  const base = threadOf(t as unknown as ThreadRow);
  // the only agent in a chat answers there whatever its mode says (lib/route.ts)
  const lead = (
    t.agents.find((a) => a.mode === "lead") ?? (t.kind === "chat" && t.agents.length === 1 ? t.agents[0] : undefined)
  )?.agentId;
  const needs = t.closedAt === undefined && t.lineKind === "asked";
  return {
    ...base,
    status: t.closedAt !== undefined ? "done" : needs ? "needs" : "active",
    state: t.line ?? base.state,
    ...(needs && t.line ? { question: t.line } : {}),
    ...(t.lineAt !== undefined ? { movedTs: t.lineAt } : {}),
    ...(lead ? { lead } : {}),
    ...(t.working ? { working: true } : {}),
    ...(t.parentThreadId && t.parentMessageId
      ? { from: { thread: t.parentThreadId, message: t.parentMessageId } }
      : {}),
  };
}

const projectThreads: LiveMap = {
  cap: "threads.list_with_state",
  input: (i) => ({
    projectId: str(obj(i)["projectId"]),
    state: "all",
    tzOffsetMin: Number(obj(i)["tzOffsetMin"]) || 0,
    limit: 100,
  }),
  out: (raw) => (raw as CapMap["threads.list_with_state"]["out"]).threads.map(projectThreadOf),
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
    return {
      name: p.title,
      channelId: p.channelId,
      folderId: p.folderId,
      ...(p.lead?.startsWith("agt_") ? { lead: p.lead } : {}),
    };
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
  out: (raw) =>
    (raw as CapMap["projects.members.list"]["out"]).members.filter((m) => m.kind === "agent").map((m) => m.principal),
};

const fileCount: LiveMap = {
  cap: "files.list",
  input: (i) => ({ folder: str(obj(i)["folderId"]), limit: 1 }),
  out: (raw) => (raw as { total?: number }).total ?? null,
};

/** The turns an agent is writing in a thread now (engine.live_turns). The room reads it again whenever the Space changes. A piece-by-piece stream needs a socket the provider can open per thread; the turn frames travel on the sync socket today (GAPS.md). */
const live: LiveMap = {
  cap: "engine.live_turns",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw) => (raw as CapMap["engine.live_turns"]["out"]).turns.map((t) => ({ by: t.agentId, text: t.step ?? "" })),
};

/** A held approval, from its task (the same task the 1.0 approval card reads): the title, the summary and the blocks the Gate wrote. The room turns them into words (hold.ts). */
const hold: LiveMap = {
  cap: "tasks.get",
  input: (i) => ({ taskId: str(obj(i)["task"]) }),
  out: (raw) => {
    const t = (raw as CapMap["tasks.get"]["out"]).task;
    return {
      title: t.title,
      ...(t.state === "done" || t.state === "canceled" ? { closed: true } : {}),
      ...(t.summary ? { summary: t.summary } : {}),
      ...((t as { digest?: unknown }).digest ? { digest: String((t as { digest?: unknown }).digest) } : {}),
      blocks: t.blocks.map((b) => ({ type: b.type, data: b.data })),
    };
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

/** Which agents are in a chat, your own Assistant counted in; in a channel, which one. */
const here: LiveMap = {
  cap: "threads.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]) }),
  out: (raw, _i, _also, _call, client) => {
    const t = (raw as { thread: ThreadRow & { channelId?: string } }).thread;
    const own = ownAssistant(client);
    return {
      agents: [...t.agents.map((a) => a.agentId), ...(own ? [own] : [])],
      ...(t.channelId ? { channel: t.channelId } : {}),
    };
  },
};

/** A channel's agents are added by those who manage it. */
const mayAdd: LiveMap = {
  cap: "channels.get",
  input: (i) => ({ channelId: str(obj(i)["channel"]) }),
  out: (raw) => obj(obj(raw)["channel"])["mayManage"] === true,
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

export const maps: LiveMaps = {
  get: {
    ...chatMenuMaps.get,
    ...messageMaps.get,
    "room.pause": pause,
    "room.brain": brain,
    "room.brief": brief,
    "room.level": level,
    "room.row": own,
    "room.here": here,
    "room.may_add": mayAdd,
    "room.goal": goal,
    "room.record": record,
    "room.channel": channel,
    "room.team": team,
    "room.filecount": fileCount,
    "room.project.threads": projectThreads,
    "room.threads": threads,
    "room.thread": thread,
    "room.live": live,
    "room.hold": hold,
    "room.hold.text": holdText,
    "room.hold.key": holdKey,
    "room.hold.bind": holdBind,
  },
  act: {
    ...chatMenuMaps.act,
    ...messageMaps.act,
    "room.brain.set": brainSet,
    "room.goal.start": {
      cap: "goals.confirm",
      input: (i) => ({ goalId: str(obj(i)["id"]) }),
      out: () => ({ ok: true }),
    },
    "room.pause": { cap: "goals.pause", input: (i) => ({ goalId: str(obj(i)["project"]) }), out: () => ({ ok: true }) },
    "room.resume": {
      cap: "goals.resume",
      input: (i) => ({ goalId: str(obj(i)["project"]) }),
      out: () => ({ ok: true }),
    },
    "room.send": {
      cap: "chat.post",
      input: async (i, _call, client) => {
        const post = {
          threadId: str(obj(i)["thread"]),
          body: str(obj(i)["text"]),
          idempotencyKey: str(obj(i)["key"]) || key(),
          ...(str(obj(i)["replyTo"]) ? { replyTo: str(obj(i)["replyTo"]) } : {}),
          ...called(str(obj(i)["text"]), client),
        };
        const files = (obj(i)["files"] ?? []) as File[];
        if (!files.length || !client) return post;
        // stored first, under keys made from the send's own, so trying again stores nothing twice
        const attachments = await uploadAttachments(
          client,
          files.map((f) => ({ name: f.name, mime: f.type, file: f })),
          `chat-attach:${post.idempotencyKey}`,
        );
        return { ...post, attachments };
      },
      out: (raw) => ({ ok: !!(raw as CapMap["chat.post"]["out"]).message }),
    },
    "room.retry": {
      cap: "engine.turn.retry",
      input: (i) => ({ turnId: str(obj(i)["turn"]) }),
      out: () => ({ ok: true }),
    },
    "room.stop": { cap: "engine.stop", input: (i) => ({ threadId: str(obj(i)["thread"]) }), out: () => ({ ok: true }) },
    "room.thread.new": {
      // threads.start and not chat.start: chat.start does not know projectId, and the chat would land outside the project
      cap: "threads.start",
      input: (i) => {
        const lead = str(obj(i)["lead"]);
        const project = str(obj(i)["project"]);
        return {
          kind: "chat",
          agentIds: lead ? [lead] : [],
          ...(obj(i)["real"] ? { projectId: project } : { scopeType: "project", scopeId: project }),
          idempotencyKey: key(),
        };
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
    "room.agent.add": {
      cap: "threads.add_agent",
      input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), mode: "listen" }),
      out: () => ({ ok: true }),
    },
    "room.channel.agent.add": {
      cap: "channels.agents.add",
      input: (i) => ({ channelId: str(obj(i)["channel"]), agentId: str(obj(i)["agent"]) }),
      out: () => ({ ok: true }),
    },
    "room.lead": {
      cap: "threads.add_agent",
      input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]), mode: "lead" }),
      out: () => ({ ok: true }),
    },
    "room.project.lead": {
      cap: "projects.members.set",
      input: (i) => ({
        projectId: str(obj(i)["project"]),
        principal: str(obj(i)["agent"]),
        role: "lead",
        idempotencyKey: key(),
      }),
      out: () => ({ ok: true }),
    },
    "room.ask": {
      cap: "chat.post",
      input: (i) =>
        askPost(
          str(obj(i)["thread"]),
          str(obj(i)["message"]),
          { id: str(obj(i)["agent"]), name: str(obj(i)["name"]) },
          str(obj(i)["me"]),
          key(),
        ),
      out: () => ({ ok: true }),
    },
    "room.ask_person": {
      cap: "chat.start",
      input: (i) => ({ kind: "chat", agentIds: [], personId: str(obj(i)["person"]), idempotencyKey: key() }),
      out: (raw) => ({ thread: (raw as CapMap["chat.start"]["out"]).thread.threadId }),
    },
    // reading a thread marks it read: the next visit draws "Since you were here" from what was unread
    "room.seen": {
      cap: "threads.mark_read",
      input: (i) => ({ threadId: str(obj(i)["thread"]) }),
      out: () => ({ ok: true }),
    },
    // a pick or words for an agent's question: the block itself, so it is answered also when no task was made for it
    "room.answer.question": {
      cap: "chat.answer_block",
      input: (i) => ({
        threadId: str(obj(i)["thread"]),
        blockId: str(obj(i)["block"]),
        answer: {
          keys: (obj(i)["keys"] ?? []) as string[],
          ...(str(obj(i)["text"]) ? { text: str(obj(i)["text"]) } : {}),
        },
      }),
      out: () => ({ ok: true }),
    },
    // a yes or no to a plan: the plan itself
    "room.plan.approve": {
      cap: "chat.approve_plan",
      input: (i) => ({ threadId: str(obj(i)["thread"]), planId: str(obj(i)["plan"]) }),
      out: () => ({ ok: true }),
    },
    "room.plan.reject": {
      cap: "chat.plan.reject",
      input: (i) => ({ threadId: str(obj(i)["thread"]), planId: str(obj(i)["plan"]) }),
      out: () => ({ ok: true }),
    },
    // Allow or Deny on a held approval: the task the hold is. A no needs a reason, so it says what the main screen says
    "room.answer": {
      cap: "tasks.act",
      input: (i) => ({
        taskId: str(obj(i)["ask"]).replace(/^ask:/, ""),
        ...(obj(i)["answer"] === "yes"
          ? { action: "approve", ...(obj(i)["digest"] ? { digest: str(obj(i)["digest"]) } : {}) }
          : { action: "reject", note: "Not now" }),
      }),
      out: () => ({ ok: true }),
    },
  },
};
