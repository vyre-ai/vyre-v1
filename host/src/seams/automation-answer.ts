// A finished automation brings its answer to its owner (2.0, part 18). The words are read as the owner, so nobody is shown more than they may open. What they were made from is noted in the chat before they
// stand there: the agent has read it from then on, and a stranger who could start the job stays a stranger (modules/chat/handlers/answer-line.ts says where it goes).
import { automationMark, isOutsideTrigger } from "../../../lib/automation-content.ts";
import type { ConsumerDef } from "../daemon/consumers.ts";
import { givenTo, keptReads, perAsker, readersIn, shutNow } from "./answer-kept.ts";
import type { Unseen } from "./answer-kept.ts";
import { noteReads, peekReads } from "./answer-reads.ts";

export interface Answered {
  automationId: string;
  runId: string;
  step: string;
  ownerId: string;
  shared: boolean;
  trigger: string;
  agentId?: string;
  madeIn?: string;
}
export interface AnswerDeps {
  /** a host call, as the host */
  call(name: string, input: unknown): Promise<unknown>;
  /** a capability, as this person; a refusal throws */
  asPerson(cap: string, input: unknown, person: string): Promise<unknown>;
  /** the chat and those above it */
  chain(threadId: string): string[];
  mark(threads: string[], source: string): Promise<void>;
}
type Read = { type: string; id: string | null; fields?: string[]; unseen?: Unseen };
type ReadFor = Parameters<typeof givenTo>[1];

const LONGEST = 90_000;
// Of the owner's own job these were read for the owner, and access has no yes of its own for them.
const FOR_THE_OWNER: ReadonlySet<string> = new Set(["*", "skill", "browser_profile", "agent_skill"]);
const codeOf = (e: unknown): string => {
  const x = e as { error?: { code?: unknown }; code?: unknown } | null;
  return String(x?.error?.code ?? x?.code ?? "");
};

/** Null: closed to them. Undefined: the run is gone. Anything else that goes wrong is tried again. */
async function outputOf(d: AnswerDeps, a: Answered): Promise<{ output?: unknown } | null | undefined> {
  try {
    return (await d.asPerson("runs.step_io", { runId: a.runId, step: a.step }, a.ownerId)) as { output?: unknown };
  } catch (e) {
    if (codeOf(e).startsWith("permission.")) return null;
    if (codeOf(e) === "validation.not_found") return undefined;
    throw e;
  }
}

type TaskSeen = { threadId?: string; source?: { kind?: string } };

/** The tasks an agent worked on for this job, and their chats: the one its last step was, and every one an earlier step handed on. One it only looked at, in a list, was not made for it. Null: one of them is closed to the owner. */
async function tasksOf(d: AnswerDeps, a: Answered, output: unknown, reads: readonly Read[]): Promise<{ taskIds: string[]; chats: string[] } | null> {
  const last = (output as { taskId?: unknown } | null)?.taskId;
  const ids = new Set(reads.flatMap((r) => (r.type === "task" && r.id !== null ? [r.id] : [])));
  if (typeof last === "string") ids.add(last);
  const taskIds: string[] = [];
  const chats: string[] = [];
  for (const taskId of ids)
    try {
      const { task } = (await d.asPerson("tasks.get", { taskId }, a.ownerId)) as { task?: TaskSeen };
      if (taskId !== last && task?.source?.kind !== "run") continue;
      taskIds.push(taskId);
      if (task?.threadId) chats.push(task.threadId);
    } catch (e) {
      if (codeOf(e).startsWith("permission.") || codeOf(e) === "validation.not_found") return null;
      throw e;
    }
  return { taskIds, chats };
}

function shutTo(a: Answered, reads: readonly Read[], chats: readonly string[]): boolean {
  const asked = reads.filter((r) => a.shared || !FOR_THE_OWNER.has(r.type)).map((r) => ({ type: r.type === "agent_skill" ? "agent" : r.type, id: r.id, opened: true, ...(r.unseen ? { unseen: r.unseen } : {}) }));
  return shutNow(a.ownerId, asked) || chats.some((chat) => readersIn(chat).some((agent) => shutNow(a.ownerId, peekReads(chat, agent, a.ownerId))));
}

function wordsOf(name: string, output: unknown): string {
  if (typeof output !== "object" || output === null) return `I finished ${name}. The answer is too long for a chat: open the run to read it.`;
  const { text, data } = output as { text?: unknown; data?: unknown };
  const said = data !== undefined && data !== null ? `\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`` : typeof text === "string" ? text.trim() : "";
  if (said === "") return `I finished ${name}. There was nothing to say.`;
  return said.length > LONGEST ? wordsOf(name, null) : `I finished ${name}:\n\n${said}`;
}

// the name is only text: nothing in it can end its quotes, call an agent or make a link
async function nameOf(d: AnswerDeps, a: Answered): Promise<string> {
  const got = (await d.asPerson("automations.get", { automationId: a.automationId }, a.ownerId).catch(() => null)) as { automation?: { name?: string } } | null;
  const plain = (got?.automation?.name ?? "").replace(/[^\p{L}\p{N} .,:&+()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return plain === "" ? "your automation" : `\u201c${plain}\u201d`;
}

export async function bringAnswer(d: AnswerDeps, a: Answered): Promise<void> {
  const home = (await d.call("chat.answer_home", a)) as { threadId: string; agentId: string } | null;
  if (!home) return;
  const got = await outputOf(d, a);
  if (got === undefined) return;
  const say = (body: string): Promise<unknown> => d.call("chat.answer_post", { ...home, runId: a.runId, ownerId: a.ownerId, body });
  const closed = async (): Promise<unknown> => say(`I finished ${await nameOf(d, a)}, but the answer comes from something you cannot open, so I cannot show it here.`);
  if (got === null) return void (await closed());
  const reads = (await d.call("runs.what_it_read", { runId: a.runId })) as Read[];
  const tasks = await tasksOf(d, a, got.output, reads);
  if (tasks === null) return void (await closed());
  const { taskIds, chats } = tasks;
  // an agent may have passed a part on to another one: what that one read is kept with its task, not in these chats
  const passedOn = taskIds.length === 0 ? [] : ((await d.call("tasks.words_from", { taskIds })) as ReadFor[]).map((r) => givenTo(a.ownerId, r));
  if (shutTo(a, [...reads, ...passedOn], chats)) return void (await closed());
  const body = wordsOf(await nameOf(d, a), got.output);
  await d.mark(d.chain(home.threadId), isOutsideTrigger(a.trigger) ? automationMark(a.automationId, a.trigger, a.ownerId) : "runs.step_io");
  const into = { thread: home.threadId, agent: home.agentId, asker: a.ownerId };
  noteReads(into, reads.map((r) => ({ type: r.type, id: r.id })));
  noteReads(into, passedOn);
  for (const chat of chats) noteReads(into, readersIn(chat).flatMap((agent) => keptReads(chat, agent)).flatMap(perAsker).map((r) => givenTo(a.ownerId, r)));
  await say(body);
}

export const automationAnswer = (d: AnswerDeps): ConsumerDef => ({
  name: "chat.automation_answer",
  module: "chat",
  on: ["automation.answered"],
  run: (_ctx, event) => bringAnswer(d, event.payload as unknown as Answered),
});
