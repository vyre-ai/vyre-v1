// The words for a held change to who is in a chat, a channel, a group or a project: who, and where. A card that could say neither is never made (modules/gate/handlers/hold-places.ts).
export interface HoldPlace {
  /** the person or agent the change is about, or the email a guest is asked at; empty for a new channel with nobody else in it */
  who: string;
  /** "the chat “Lunch”", "#kitchen", "the group Sales" */
  where: string;
  /** a guest: somebody from outside the Space, said beside the name */
  guest?: boolean;
  /** a chat somebody is deleting or leaving: its own name and when it began, for the card's rows */
  chat?: { name: string; started: string; was?: string };
}

interface PlaceCap {
  kind: "chat" | "channel" | "group" | "project" | "thing" | "note";
  words: (who: string, where: string, input: Record<string, unknown>) => string;
}

const add = (who: string, where: string): string => `add ${who} to ${where}`;
const take = (who: string, where: string): string => `take ${who} out of ${where}`;

const withOthers = (who: string, where: string): string => (who ? `${where} with ${who}` : where);

const SEES: Readonly<Record<string, string>> = { view: "open", use: "use", edit: "edit", manage: "manage" };
/** "let Tess (guest) open the project Clinic move". What they may do comes before the names, so a cut never hides it. */
const letIn = (who: string, where: string, i: Record<string, unknown>): string => {
  const can = [SEES[String(i["level"])] ?? "use", ...(i["export"] === true ? ["export"] : []), ...(i["reshare"] === true ? ["share on"] : [])];
  return `let ${who} ${can.length > 1 ? `${can.slice(0, -1).join(", ")} and ${can.at(-1)}` : can[0]} ${where}`;
};

export const PLACE_CAPS: Readonly<Record<string, PlaceCap>> = {
  "threads.delete": { kind: "chat", words: (who, where) => `delete ${withOthers(who, where)}, which you can bring back` },
  "threads.leave": { kind: "chat", words: (who, where) => `take you out of ${withOthers(who, where)}` },
  "threads.members.add": { kind: "chat", words: add },
  "threads.members.remove": { kind: "chat", words: take },
  "threads.add_agent": { kind: "chat", words: add },
  "threads.remove_agent": { kind: "chat", words: take },
  "threads.invite_guest": { kind: "chat", words: (who, where) => `invite ${who} to ${where} as a guest` },
  "channels.create": {
    kind: "channel",
    words: (who, where, i) => `make the channel ${where}${i["visibility"] === "public" ? " for everyone in the Space" : ""}${who ? ` and add ${who}` : ""}`,
  },
  "channels.members.add": { kind: "channel", words: add },
  "channels.members.remove": { kind: "channel", words: take },
  "channels.agents.add": { kind: "channel", words: add },
  "channels.agents.remove": { kind: "channel", words: take },
  "access.groups.add_member": { kind: "group", words: add },
  "access.groups.remove_member": { kind: "group", words: take },
  "projects.members.set": {
    kind: "project",
    words: (who, where, i) => `${add(who, where)}${typeof i["role"] === "string" && /^[a-z]{2,20}$/.test(i["role"]) ? ` as a ${i["role"]}` : ""}`,
  },
  "projects.members.remove": { kind: "project", words: take },
  "access.share": { kind: "thing", words: letIn },
  "files.share": { kind: "thing", words: letIn },
  "notes.share": { kind: "note", words: (who, where) => `share ${where}: ${who}` },
  "notes.set_owner": { kind: "note", words: (who, where) => `make ${who} the owner of ${where}` },
  // who: set when the note is somebody else's, and then only the copy among their own notes goes
  "notes.delete": { kind: "note", words: (who, where) => (who ? `take ${where} off your notes` : `delete ${where}`) },
};

/** "add Noah Berg to the chat “Lunch”"; null for any other call. */
export function placeShort(cap: string, input: unknown, place: HoldPlace): string | null {
  return PLACE_CAPS[cap]?.words(place.guest ? `${place.who} (guest)` : place.who, place.where, (input ?? {}) as Record<string, unknown>) ?? null;
}
