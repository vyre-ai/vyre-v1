// The names behind a held change to who is in a chat, a channel, a group or a project, or who may open a thing. The place is read as the person who is asked, so a card never gives them the name of
// something they may not open. Anything that can not be named gives no names at all, and then nobody is asked.
import { PLACE_CAPS, type HoldPlace } from "../../../lib/hold-places.ts";
import { EVERYONE_GROUP } from "../../../lib/space-folder.ts";
import type { CardRow } from "../../../lib/hold-rows.ts";
import { thingName } from "../../../lib/thing-name.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { clockIn, dateIn, validZone } from "../../../lib/zones.ts";
import type { GateCtx } from "../projections.ts";
import { notePlace } from "./hold-note.ts";
import { zoneOf } from "./zone-of.ts";

type Obj = Record<string, unknown>;
type Member = { kind?: unknown; id?: unknown };
/** A chat somebody is taken out of or that is hidden from everybody: the card names it and everybody else in it. */
const OWN_CHAT: ReadonlySet<string> = new Set(["threads.delete", "threads.leave"]);
const short = (v: unknown): string => (typeof v === "string" ? visibleText(v.trim(), 40) : "");

const KINDS: Readonly<Record<string, string>> = { usr: "person", agt: "agent", grp: "group" };
const seatOfId = (id: string): Member => ({ kind: KINDS[id.split("_")[0]!], id });

const onlyGuest = (roles: unknown): boolean => Array.isArray(roles) && roles.length > 0 && roles.every((x) => x === "rol_guest");
/** The rows of the card for a chat somebody is deleting or leaving; none for any other change. */
export function placeRows(cap: string, place: HoldPlace): CardRow[] | undefined {
  if (!OWN_CHAT.has(cap) || !place.chat) return undefined;
  return [
    { label: "Chat", text: place.chat.name || "No name" },
    ...(place.chat.was === undefined ? [] : [{ label: "Name before an agent changed it", text: place.chat.was || "No name" }]),
    { label: "Others in it", text: place.who || "Nobody else" },
    ...(place.chat.started ? [{ label: "Started", text: place.chat.started }] : []),
  ];
}

/** "Ben, Tess and Zed", at most four names and then how many more there are */
const joined = (names: string[], total = names.length): string => {
  const shown = names.slice(0, 4);
  const more = total - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
};

export async function placeOf(ctx: GateCtx, cap: string, input: unknown, viewer: string | undefined): Promise<HoldPlace | null> {
  const at = PLACE_CAPS[cap];
  if (!at) return null;
  const i = (input ?? {}) as Obj;
  const read = async (name: string, of: Obj): Promise<Obj> => {
    if (!viewer || !ctx.readAs) return {};
    try {
      return ((await ctx.readAs({ principal: { kind: "person", id: viewer } }, name, of)) ?? {}) as Obj;
    } catch {
      return {}; // not theirs to see, or gone: it has no name here
    }
  };
  if (at.kind === "note") return notePlace(read, cap, i);
  let guest = false;
  const nameOfSeat = async (m: Member): Promise<string> => {
    if (at.kind === "thing") {
      if (m.kind === "link") return "anyone with the link";
      if (m.kind === "group" && m.id === EVERYONE_GROUP) return "everyone in the Space";
      if (m.kind === "role") {
        const role = short(((await read("access.roles.get", { roleId: m.id }))["role"] as Obj | undefined)?.["name"]);
        return role && `everyone with the role ${role}`;
      }
      if (m.kind === "group") {
        const group = short(((await read("access.groups.get", { groupId: m.id }))["group"] as Obj | undefined)?.["name"]);
        return group && `everyone in the group ${group}`;
      }
    }
    if (m.kind === "group") return short(((await read("access.groups.get", { groupId: m.id }))["group"] as Obj | undefined)?.["name"]);
    if ((m.kind !== "person" && m.kind !== "agent" && !(at.kind === "thing" && (m.kind === "actor" || m.kind === "service"))) || typeof m.id !== "string") return "";
    const r = await read("access.principals.get", { principal: { kind: m.kind, id: m.id } });
    const p = r["principal"] as Obj | undefined;
    if (at.kind === "thing" && m.kind === "person") guest = onlyGuest(p?.["roles"]);
    return short(p?.["name"]);
  };
  const all = async (seats: Member[]): Promise<string> => {
    const names = await Promise.all(seats.slice(0, 4).map(nameOfSeat));
    if (seats.length === 0 || names.some((n) => n === "")) return "";
    return joined(names, seats.length);
  };

  if (OWN_CHAT.has(cap)) {
    const t = (await read("threads.get", { threadId: i["threadId"] }))["thread"] as
      | { title?: unknown; renamedFrom?: unknown; createdAt?: unknown; members?: Member[]; agents?: { agentId?: unknown }[] }
      | undefined;
    if (!t) return null;
    const others: Member[] = [...(t.members ?? []).filter((m) => m.kind === "person" && m.id !== viewer), ...(t.agents ?? []).map((a) => ({ kind: "agent", id: a.agentId }))];
    const who = await all(others);
    // somebody who can not be named is never left off: then nobody is asked
    if (others.length > 0 && !who) return null;
    const name = short(t.title);
    const zone = viewer ? await zoneOf(ctx, viewer) : undefined;
    const set = zone && validZone(zone) ? zone : undefined;
    const started = typeof t.createdAt === "number" ? `${dateIn(t.createdAt, set ?? "UTC", ctx.now())}, ${clockIn(t.createdAt, set ?? "UTC")}${set ? "" : " UTC"}` : "";
    // an agent renamed it: the name it had says which chat this really is
    const was = typeof t.renamedFrom === "string" ? short(t.renamedFrom) : undefined;
    const renamed = was === undefined ? "" : was ? ` (an agent renamed it from “${was}”)` : " (an agent gave it that name)";
    const where = name ? `the chat “${name}”${renamed}` : started ? `the chat started ${started}` : "";
    return where ? { who, where, chat: { name, started, ...(was === undefined ? {} : { was }) } } : null;
  }

  // a new channel: everybody it seats but the person who is asked, guests first so a cut never hides one
  if (cap === "channels.create") {
    const name = short(i["name"]).replace(/^#/, "");
    const ids = [...new Set(Array.isArray(i["memberIds"]) ? (i["memberIds"] as unknown[]) : [])].filter((id) => id !== viewer);
    const people = await Promise.all(ids.map(async (id) => ((await read("access.principals.get", { principal: { kind: "person", id } }))["principal"] ?? {}) as Obj));
    const named = people.map((p) => ({ name: short(p["name"]), guest: onlyGuest(p["roles"]) }));
    if (!name || named.some((p) => p.name === "")) return null;
    const said = named.sort((a, b) => Number(b.guest) - Number(a.guest)).map((p) => (p.guest ? `${p.name} (guest)` : p.name));
    return { who: joined(said), where: `#${name}` };
  }

  const seats: Member[] = Array.isArray(i["personIds"])
    ? (i["personIds"] as unknown[]).map((id) => ({ kind: "person", id }))
    : typeof i["personId"] === "string"
      ? [{ kind: "person", id: i["personId"] }]
      : typeof i["agentId"] === "string"
        ? [{ kind: "agent", id: i["agentId"] }]
        : typeof i["principal"] === "string"
          ? [seatOfId(i["principal"])]
          : [(i[at.kind === "thing" ? "subject" : "member"] ?? {}) as Member];
  const who = cap === "threads.invite_guest" ? short(i["email"]) : await all(seats);
  // read before the place: naming a chat reads the people in it too
  const toGuest = guest;

  let where = "";
  const thing = (at.kind === "thing" ? (i["resource"] ?? { type: "file", id: i["fileId"] }) : {}) as { type?: unknown; id?: unknown };
  if (at.kind === "chat" || thing.type === "thread") {
    const t = (await read("threads.get", { threadId: thing.id ?? i["threadId"] }))["thread"] as { title?: unknown; members?: Member[]; agents?: { agentId?: unknown }[] } | undefined;
    if (short(t?.title)) where = `the chat “${short(t!.title)}”`;
    else if (t) {
      const inIt = await all([...(t.members ?? []).filter((m) => m.kind === "person"), ...(t.agents ?? []).map((a) => ({ kind: "agent", id: a.agentId }))]);
      if (inIt) where = `the chat with ${inIt}`;
    }
  } else if (at.kind === "channel" || thing.type === "channel") {
    const name = short(((await read("channels.get", { channelId: thing.id ?? i["channelId"] }))["channel"] as Obj | undefined)?.["name"]);
    if (name) where = `#${name.replace(/^#/, "")}`;
  } else if (at.kind === "group") {
    const name = short(((await read("access.groups.get", { groupId: i["groupId"] }))["group"] as Obj | undefined)?.["name"]);
    if (name) where = `the group ${name}`;
  } else if (thing.type === "space") {
    where = "the whole Space";
  } else if (at.kind === "thing") {
    const { type, id } = thing;
    const name = typeof type === "string" && typeof id === "string" ? short(await thingName(read, { type, id })) : "";
    if (name) where = `the ${type === "site" ? "page" : type} ${name}`;
  } else {
    const p = (await read("projects.get", { projectId: i["projectId"] }))["project"] as Obj | undefined;
    const name = short(p?.["title"]) || short(p?.["name"]);
    if (name) where = `the project ${name}`;
  }
  return who && where ? { who, where, ...(toGuest ? { guest: true } : {}) } : null;
}
