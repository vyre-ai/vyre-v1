// The words and small rules of the Team page on a real company: what a role allows, what removing somebody does to what they own, and the link an invited person is sent.
import { reachedLink } from "../../invite-link.ts";

export const ROLE_MEANS: Record<string, string> = {
  Owner: "Everything, including billing and removing people.",
  Admin: "Manages members, servers and integrations.",
  Developer: "Sets up agents, automations and connections. Cannot invite or remove people.",
  Member: "Works with agents and everything they share.",
  Guest: "Sees only what is shared with them.",
};

/** The link a person is sent: it lands on 2.0, with the scheme this page was reached by (the host and port stay the Space's own). A relay link (/join#...) is read by the relay, so it stays as the server made it. */
export function inviteLink(link: string, page?: string): string {
  const u = new URL(reachedLink(link, page));
  if (u.pathname.startsWith("/join/")) u.pathname = "/v2" + u.pathname;
  return u.toString();
}

export interface RemovalItem { kind: string; count: number; defaultAction: string }
export interface Removal { items: RemovalItem[]; exportUntil: number; pausesPrivateAgents?: number }

/** The server's own plan: its default for each kind of thing, with what moves going to one person. */
export const removalPlan = (r: Removal, to: string): { kind: string; action: string; to?: string }[] =>
  r.items.map((i) => ({ kind: i.kind, action: i.defaultAction, ...(i.defaultAction === "reassign" ? { to } : {}) }));

const THING: Record<string, [string, string]> = {
  routines: ["routine", "routines"], automations: ["automation", "automations"], agents: ["agent", "agents"], records: ["record", "records"], files: ["file", "files"],
  channels: ["channel", "channels"], projects: ["project", "projects"], mailbox_connections: ["connected mailbox", "connected mailboxes"], vault_mine: ["private key or password", "private keys and passwords"],
  private_chats: ["private chat", "private chats"], memory_from_you: ["thing Vyre remembers from them", "things Vyre remembers from them"],
};
const DOES: Record<string, [string, string]> = {
  pause: ["pauses", "pause"], revoke: ["is cut off", "are cut off"], export: ["stays closed to everybody else", "stay closed to everybody else"],
  retain: ["is kept", "are kept"], keep: ["stays", "stay"], delete: ["is deleted", "are deleted"],
};

/** One line for each kind of thing they own: how many, and what happens to it. `name` is who the moved ones go to, "you" for the person reading. */
export function removalLines(r: Removal, name: string): string[] {
  const lines = r.items.filter((i) => i.count > 0).map((i) => {
    const n = i.count === 1 ? 0 : 1;
    const thing = THING[i.kind]?.[n] ?? i.kind.replaceAll("_", " ");
    const does = i.defaultAction === "reassign" ? `${n ? "go" : "goes"} to ${name}` : (DOES[i.defaultAction]?.[n] ?? i.defaultAction);
    return `${i.count} ${thing} ${does}.`;
  });
  const hidden = r.pausesPrivateAgents ?? 0;
  if (hidden) lines.push(`${hidden} private ${hidden === 1 ? "agent" : "agents"} of theirs ${hidden === 1 ? "pauses" : "pause"}.`);
  return lines.length ? lines : ["They own nothing that has to move."];
}
