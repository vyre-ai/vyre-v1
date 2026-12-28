// Everything the server puts in front of a turn by itself, before the agent has asked for anything: the agent's own files, the name of what the chat is about, its tasks, the memory it is handed, the
// person's screen. No call was made for it, so where it comes from is noted here: words the agent writes afterwards may hold it, and are not offered to everyone when any of it is closed
// (host/src/seams/answer-reads.ts, restsOn). It holds back nothing else.
import { goalsNow, keepHanded, keepReads } from "../../host/src/seams/answer-kept.ts";
import { asGiven } from "../../host/src/seams/answer-names.ts";
import type { Read } from "../../host/src/seams/answer-names.ts";
import type { ScreenContext, SectionId, ContextSection } from "../../agent/src/turn-engine/context.ts";
import type { StoredMessage, TurnInput } from "../../agent/src/turn-engine/types.ts";
import type { ProfileContext } from "./context.ts";
import { AGENT_MD_DEFAULT } from "../../lib/agent-md.ts";

interface Turn {
  thread: string;
  agent: string;
  asker: string;
}
/**
 * Where a piece of the first words comes from. "vyre": Vyre's own words, and names every member can read. "here": this chat itself, which `talkGiven` notes. "noted": its reader noted it as it came.
 * "unknown": it may hold anything. Else the things it was read from.
 */
export type From = "vyre" | "here" | "noted" | "unknown" | readonly Read[];

const UNKNOWN: Read = { type: "*", id: null };
const note = (turn: Turn, from: readonly Read[]): void => {
  if (from.length > 0) keepReads(turn, from.map(asGiven), false);
};

/** The pieces of one turn. None can be added without saying where it comes from. */
export function firstWords(turn: Turn): { sections: ContextSection[]; add(id: SectionId, stable: boolean, from: From, text: string, once?: boolean): void } {
  const sections: ContextSection[] = [];
  const counted = goalsNow([turn.thread]);
  return {
    sections,
    add(id, stable, from, text, once) {
      if (text.trim() === "") return;
      counted();
      if (typeof from !== "string") note(turn, from);
      else if (from === "unknown") note(turn, [UNKNOWN]);
      sections.push({ id, stable, ...(once ? { once } : {}), text });
    },
  };
}

const POINTER = /^\[(?:Attached|Linked): (?:.*\()?([a-z_]+) ([^()\s]+)\)?\]$/;
/** The files and things a message carries, from the lines the bridge writes after its words (handlers/bridge.ts, pointers). */
const carried = (body: string): Read[] =>
  body.split("\n").flatMap((l) => {
    const m = POINTER.exec(l.trim());
    if (m) return [{ type: m[1]!, id: m[2]! }];
    return /^\[(?:Attached|Linked): /.test(l.trim()) ? [UNKNOWN] : [];
  });

/**
 * The conversation itself. What its one person wrote is theirs to give. With anybody else in it, or words of somebody else, it is as open as the chat is; and a file or a thing sent along is as open as
 * that thing. `others`: whether anybody else is in the chat; not known counts as yes.
 */
export function talkGiven(turn: Turn, input: Pick<TurnInput, "trigger" | "waiting" | "history">, others: boolean): void {
  const said = [input.trigger, ...(input.waiting ?? []), ...input.history].filter((m): m is StoredMessage => m !== null);
  const theirs = others || said.some((m) => m.author.id !== turn.asker && m.author.id !== turn.agent);
  note(turn, [...(theirs ? [{ type: "thread", id: turn.thread }] : []), ...said.flatMap((m) => carried(m.body))]);
}

/** A line of the profile starts with the id of its fact (modules/memory/handlers/profile.ts, lineOf). */
const FACT = /^\[(fct_[A-Za-z0-9]+)\] /;
/** The profile as it came, noted when it holds lines only its person may read. Each line is a fact the agent was handed. */
export function profileGiven(turn: Turn, p: ProfileContext | undefined): ProfileContext | undefined {
  const facts = (p?.people ?? []).flatMap((x) => [...x.public, ...x.private]).flatMap((line) => FACT.exec(line)?.[1] ?? []);
  if (facts.length > 0) keepHanded(turn, facts);
  if (p?.people.some((x) => x.private.length > 0)) note(turn, [UNKNOWN]);
  return p;
}

/** The role somebody wrote for the agent: as open as the agent is. The one the welcome gives every first agent (ui/src/v2/welcome/face.ts) says nothing. */
export const roleGiven = (agentId: string, role: string | undefined): Read[] => (role && role !== "Chief of Staff" ? [{ type: "agent", id: agentId }] : []);

/** The map is noted when it names something the agent knows; an empty one is only headings. */
export function mapGiven(turn: Turn, body: string | undefined): void {
  if (body !== undefined && /^\s*- /m.test(body)) note(turn, [{ type: "agent", id: turn.agent }]);
}

/** The screen as it came: the things on it are noted by name; lines of a list, filters and a title of its own do not say whose they are, so they are noted as not known. */
export function screenGiven(turn: Turn, s: ScreenContext | undefined): ScreenContext | undefined {
  const on: Read[] = [...(s?.open ?? []), ...(s?.selection ?? [])].map(({ type, id }) => ({ type, id }));
  const plain = (x: string): string => x.toLowerCase().replace(/[^a-z]/g, "");
  const ownTitle = s?.title !== undefined && on.length === 0 && plain(s.title) !== plain(s.place);
  if (s?.rows?.sample?.length || Object.keys(s?.filters ?? {}).length > 0 || ownTitle) on.push(UNKNOWN);
  note(turn, on);
  return s;
}

/**
 * Whether the AGENT.md an agent is shown is, word for word, the one Vyre writes for a new agent. A first version is not enough: an agent made with instructions, or as a copy, has somebody's words in it.
 * Only the title may be an older name, and only while nobody has saved the file. An agent that became somebody's Chief of Staff (agents.set_chief) keeps the text it was made with, so either text counts.
 */
export function isStarter(shown: string, agent: Readonly<Record<string, unknown>>, version: unknown, cut: (text: string) => string): boolean {
  const role = typeof agent["role"] === "string" ? agent["role"] : undefined;
  const names = [agent["name"], ...(version === 1 ? [/^# (.+)$/m.exec(shown)?.[1]] : [])];
  return names.some((n) => typeof n === "string" && (["agent", "assistant"] as const).some((kind) => cut(AGENT_MD_DEFAULT(n, role, kind)).trim() === shown.trim()));
}
