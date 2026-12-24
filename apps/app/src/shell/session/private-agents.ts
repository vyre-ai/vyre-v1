// Private agents in the shell's directory, the one place every screen turns an id into a name and a face. A person's assistant and an outside agent they connected through /mcp are theirs
// alone: agents.list answers each person with only the agents they may use, so any other agent principal with an owner is someone else's private one. Owner ruling (3 Nov): to everyone else,
// whatever it did is credited to its person, "Ilian Ibarra (Agent)", with the person's face; its own name never shows. It is never offered: not to @mention, not in Cmd-K, not as a chat.
// The person themselves sees their agents by name. Logs (Console audit) add which agent it was in a details line, from `agentName`.
import type { Principal } from "./runtime-data.ts";
import { agentForPerson, agentOfName, creditedName, namesItsPerson } from "../../../../../lib/words/agent-name.ts";
export { agentForPerson };

export interface PrincipalIn {
  id: string;
  name: string;
  kind: string;
  owner?: string;
  private?: boolean;
  assistant?: boolean;
  agentName?: string;
  roles?: readonly string[];
  status?: string;
}

/** How someone else's private agent is named: "Maya’s Assistant" for their Assistant, "Maya Lin (Agent)" for an outside agent. The server already answers it so (access.principals.list); this is the same function. */
export const asAgentOf = (personName: string, assistant = false): string =>
  agentOfName(personName, assistant ? "assistant" : "outside");

/** Is this someone else's agent, named as its person's (never offered to @mention or ask)? */
export const creditedToPerson = (p: { kind: string; name: string; private?: boolean }): boolean =>
  p.kind === "agent" && (p.private === true || / \(Agent\)$/.test(p.name));

/**
 * The shell's directory from access.principals.list and the set agents.list answered (`usable`, null while it loads). The server names someone else's private agent as its person and marks it
 * `private`, with its own name (`agentName`) for owners and admins only. An agent that is not the person's and not in agents.list is not offered either.
 * `own` is this person's assistant, named as the shell names it.
 */
export function directoryOf(
  rows: readonly PrincipalIn[],
  own: { id: string; name: string },
  meId: string,
  usable: ReadonlySet<string> | null,
): Principal[] {
  const people = new Map<string, string>();
  for (const x of rows) if (x.kind === "person") people.set(x.id, x.name);
  return rows.map((x) => {
    const kind = x.kind === "person" ? "person" : "agent";
    const out: Principal = { id: x.id, name: x.id === own.id ? own.name : x.name, kind };
    // a guest works inside what was shared with them: the one built-in role they hold is Guest
    if (kind === "person" && x.roles && x.roles.length > 0 && x.roles.every((r) => r === "rol_guest")) out.guest = true;
    // invited, suspended or removed: still named where they wrote, never offered (the people picker offers active people only)
    if (kind === "person" && x.status !== undefined && x.status !== "active") out.inactive = true;
    // the person's own assistant is marked, so a screen finds it also after a rename
    if (kind === "agent" && x.id === own.id) out.assistant = true;
    if (kind !== "agent" || x.owner === undefined) return out;
    out.owner = x.owner;
    if (x.private === true) {
      out.private = true;
      // an older server names it by its own name: never show that to someone else
      if (!namesItsPerson(x.name)) out.name = asAgentOf(people.get(x.owner) ?? "Someone", x.assistant === true);
      if (x.assistant === true) out.assistant = true;
      if (x.agentName !== undefined) out.agentName = x.agentName;
    } else if (x.owner !== meId && x.id.startsWith("agt_") && usable !== null && !usable.has(x.id)) out.hidden = true;
    return out;
  });
}

/** May this person be offered this principal (a mention, a Cmd-K hit, a chat to start)? */
export const offered = (p: object): boolean =>
  (p as { private?: boolean }).private !== true && (p as { hidden?: boolean }).hidden !== true;

/** Agent id to person id, for the faces of private agents (ui/Avatar setStandIns). */
export function standInsOf(list: readonly Principal[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of list) if (p.private === true && p.owner !== undefined) out.set(p.id, p.owner);
  return out;
}

/**
 * Who did something, in the one way every "Set by", "Created by" and "Made by" line says it (owner ruling 3 Nov). `by` is who acted; `for` is the person an agent acted for (absent: the agent's
 * own person from the directory). A person: "You" or their name. An agent for a person: "You, through Assistant" to that person, "Ilian Ibarra (Agent)" to everyone else. An agent for nobody:
 * its name. Nothing known: a plain word, never an id.
 */
export function creditLine(
  by: { kind: string; id: string },
  o: { me: string; nameOf(id: string): string; ownerOf?(id: string): string | undefined; for?: string | undefined },
): string {
  if (by.kind !== "agent") return by.id === o.me ? "You" : o.nameOf(by.id);
  const person = o.for ?? o.ownerOf?.(by.id);
  if (person === undefined || !person.startsWith("usr_")) return o.nameOf(by.id);
  if (person === o.me) return `You, through ${o.nameOf(by.id)}`;
  // someone else's private agent: the directory already names it by its person ("Maya’s Assistant", "Maya Lin (Agent)"), the one name (lib/words/agent-name); any other agent of theirs is
  // credited to its person, "Maya Lin (Agent)"
  const shown = o.nameOf(by.id);
  return creditedName(shown) ? shown : asAgentOf(o.nameOf(person));
}
