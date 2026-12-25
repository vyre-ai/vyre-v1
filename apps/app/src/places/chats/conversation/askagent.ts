// Ask an agent about a message that was sent without naming one (owner ruling, 3 Nov 2026). In a channel agents listen until named, so a message with no @mention gets no reply; the person
// can still get one without retyping it: "Ask an agent…" on any message (theirs or someone else's), the quiet "No agent will reply. @mention one" line under their own just-sent message, or
// an edit that adds an @mention. Each one posts one short reply from the person who pressed it, threaded to that exact message and naming the agent, so the agent answers as if it had been
// mentioned. The turn runs on the presser's account and the usual audience checks of chat.post apply. A fixed message id per (message, agent, presser) makes it happen once, never twice.
// Pure and free of the conversation's views (model.ts draws in blocks), so the server's tests can read it too.
import { mentionsIn } from "../../../../../../lib/ask-agent.ts";
import { answeredAgent, route } from "../../../../../../lib/route.ts";
import { namesItsPerson } from "../../../../../../lib/words/agent-name.ts";
import type { Candidate, Message, Thread } from "./model.ts";

export { askClientId, askPost, mentionsIn } from "../../../../../../lib/ask-agent.ts";

export const ASK_AGENT_LABEL = "Ask an Agent…";

/** What the picker needs to know about an agent: agents.list rows, as far as the label goes. */
export interface AgentMeta {
  agentId: string;
  name: string;
  ownerId?: string;
  kind?: string;
}

export interface PickerAgent {
  id: string;
  label: string;
  mine: boolean;
  assistant?: boolean;
}

/**
 * The channel's agents for the picker, your own Assistant first, named "Assistant" (owner ruling 3 Nov: never "<Person> (Agent)"). Another person's Assistant and an outside agent (credited as
 * "<Person> (Agent)") are not offered. An agent not in this chat is not offered either: only an agent in the room can answer in it.
 */
export function pickerAgents(
  thread: Pick<Thread, "agents">,
  meta: readonly AgentMeta[],
  meId: string,
  nameOf: (id: string) => string,
): PickerAgent[] {
  const byId = new Map(meta.map((a) => [a.agentId, a]));
  const out: PickerAgent[] = [];
  for (const a of thread.agents) {
    const m = byId.get(a.agentId);
    const assistant = m?.kind === "assistant";
    const mine = m?.ownerId === meId;
    const name = m?.name ?? nameOf(a.agentId);
    // someone else's Assistant or outside agent: named as its person's ("Maya’s Assistant", "Maya Lin (Agent)"), never offered
    if ((assistant && !mine) || (!assistant && namesItsPerson(name))) continue;
    out.push({ id: a.agentId, label: assistant ? "Assistant" : name, mine, assistant });
  }
  return [
    ...out.filter((a) => a.assistant),
    ...out.filter((a) => !a.assistant && a.mine),
    ...out.filter((a) => !a.assistant && !a.mine),
  ];
}

/** The agents an edit newly names: in the edited words, not in the old ones, and in this chat. */
export function addedAgentMentions(
  before: string,
  after: string,
  directory: readonly Candidate[],
  inChat: readonly string[],
): string[] {
  const had = new Set(
    mentionsIn(before, directory)
      .filter((m) => m.kind === "agent")
      .map((m) => m.id),
  );
  const here = new Set(inChat);
  return [
    ...new Set(
      mentionsIn(after, directory)
        .filter((m) => m.kind === "agent" && !had.has(m.id) && here.has(m.id))
        .map((m) => m.id),
    ),
  ];
}

/** A project chat with no lead: nobody answers a message that names nobody, unless the writer has an Assistant (the server brings it in). */
export const nobodyLeads = (t: Pick<Thread, "projectId" | "agents">): boolean =>
  t.projectId !== undefined && !t.agents.some((a) => a.mode === "lead");

/**
 * The message the quiet line hangs under: your own newest message in a channel with agents or in a project nobody leads, when no agent will answer it (nobody named, no lead) and no agent has written since. Null
 * otherwise.
 */
export function unansweredOwn(
  thread: Thread,
  rows: readonly Message[],
  meId: string,
  directory: readonly Candidate[],
  hasThread: (messageId: string) => boolean = () => false,
): Message | null {
  if (!nobodyLeads(thread) && (thread.kind !== "channel" || thread.agents.length === 0)) return null;
  const last = rows[rows.length - 1];
  if (
    !last ||
    last.author.kind !== "person" ||
    last.author.id !== meId ||
    last.kind !== "text" ||
    last.messageId.startsWith("pending:")
  )
    return null;
  // a copy from a thread ("Also post to the chat") is for reading, and wakes no agent: nobody is waiting on it
  if (last.blocks.some((b) => b.type === "from_thread")) return null;
  // an agent already answers under it (agents reply in threads): the footer under the message says so, and this line would say the opposite
  if (hasThread(last.messageId)) return null;
  const mentions = mentionsIn(last.body, directory);
  if (mentions.some((m) => m.kind === "person")) return null; // spoken to a person: nobody expects an agent
  const answers = last.replyTo === undefined ? undefined : rows.find((r) => r.messageId === last.replyTo)?.author.id;
  if (answeredAgent(thread.agents.map((a) => ({ ...a, id: a.agentId })), { text: last.body, mentions, answers }) !== undefined) return null;
  const woken = route(
    { agents: thread.agents.map((a) => ({ id: a.agentId, mode: a.mode })), kind: thread.kind },
    { author: { kind: "person", id: meId }, mentions, text: last.body },
  ).responders;
  return woken.length === 0 ? last : null;
}
