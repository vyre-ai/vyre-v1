// What a held new project, new task, new agent of a project or new member of one is, row by row, in the names the person who is asked may see. The rows stand in the place of the raw call on the card, so every field of the call has a row:
// one this file does not know is read out as it is, and a name that can not be read stays the id. When a row can not be worked out at all there are no rows, and the card shows the call itself.
import type { CardRow } from "../../../lib/hold-rows.ts";
import { readable } from "../../../lib/hold-fold.ts";
import { makesForAPerson, namesOtherAgent, rolesFrom, splitStarters, type Starter } from "../../../lib/project-starters.ts";
import { thingName } from "../../../lib/thing-name.ts";
import { visibleText, visibleWords } from "../../../lib/visible-text.ts";
import { clockIn, dateIn, validZone } from "../../../lib/zones.ts";
import type { GateCtx } from "../projections.ts";
import { agentRows } from "./hold-agent.ts";
import { zoneOf } from "./zone-of.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Somebody's words on one line, whole: a line break shows as its code, so a name can not draw a row of its own. */
const line = (v: unknown): string => visibleText(readable(v), Infinity);
const words = (v: unknown): string => visibleWords(readable(v));
const labelOf = (k: string): string => {
  const w = k.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return line(w.charAt(0).toUpperCase() + w.slice(1));
};

export interface Reader {
  kind: string;
  id: string;
}
export interface Asked {
  /** who answers the card: one person, or everybody who holds the role. A name is on it only when each of them, and the person it is asked for, may read it */
  approver: Reader;
  /** who else reads the card: the one it is passed on from, and its followers */
  readers?: readonly Reader[];
  /** who makes it: the person an agent works for, or whoever calls */
  maker: string;
  self: { kind: string; id: string };
}
/** How one field reads: its label and its words. */
type Field = readonly [label: string, say: (v: unknown) => string | Promise<string>];

interface Say {
  read(cap: string, input: Obj): Promise<Obj>;
  /** the same read as each of the readers, for a list that is not the same for everybody */
  each(cap: string, input: Obj): Promise<Obj[]>;
  person(id: unknown): Promise<string>;
  seat(v: unknown): Promise<string>;
  thing(type: string): (v: unknown) => Promise<string>;
  when(v: unknown): string;
}

const KIND_OF: Readonly<Record<string, string>> = { usr: "person", agt: "agent", grp: "group", rol: "role", aut: "automation" };

export const readAsOne = async (ctx: GateCtx, person: string, cap: string, input: Obj): Promise<Obj> => {
  try {
    return obj(await ctx.readAs?.({ principal: { kind: "person", id: person } }, cap, input));
  } catch {
    return {}; // not theirs to see, or gone
  }
};

/** Everybody who is active in the Space, as this person may read the list. */
async function peopleAs(ctx: GateCtx, person: string, read = readAsOne): Promise<Obj[]> {
  const out: Obj[] = [];
  let cursor: unknown;
  do {
    const page = await read(ctx, person, "access.principals.list", { kind: "person", status: "active", limit: 500, ...(cursor ? { cursor } : {}) });
    out.push(...list(page["principals"]).map(obj));
    cursor = page["next"];
  } while (typeof cursor === "string" && cursor !== "");
  return out;
}

type Seat = Parameters<NonNullable<GateCtx["inSeat"]>>[0];
/** An owner of the Space. A member may read who the people are, and not who a type is open to, so that is asked as the owner. */
const ownerFor = async (ctx: GateCtx, asker: string, read = readAsOne): Promise<string | undefined> => {
  const people = (await peopleAs(ctx, asker, read)).flatMap((p) => (typeof p["id"] === "string" ? [p["id"]] : []));
  return people.find((id) => ctx.inSeat?.({ kind: "role", id: "rol_owner" }, id) === true);
};

/** The ids of everybody active in the Space, asked as an owner: a guest is told only of the people they talk with. */
export async function allPeople(ctx: GateCtx, asker: string, read = readAsOne): Promise<string[]> {
  const owner = await ownerFor(ctx, asker, read);
  return (await peopleAs(ctx, owner ?? asker, read)).flatMap((p) => (typeof p["id"] === "string" ? [p["id"]] : []));
}

/** Everybody who can answer for a role now, by the rule the door itself uses (lib/seat.ts): the owner counts as an admin, and stands in for a role nobody has. */
async function answersFor(ctx: GateCtx, asker: string, seat: Seat): Promise<string[]> {
  const owner = await ownerFor(ctx, asker);
  const people = owner ? await peopleAs(ctx, owner) : [];
  return people.flatMap((p) => (typeof p["id"] === "string" && ctx.inSeat?.(seat, p["id"]) === true ? [p["id"]] : []));
}

async function sayer(ctx: GateCtx, viewers: readonly string[]): Promise<Say> {
  // what one of the readers may not see is told to none of them: the id stands in its place
  const read = async (cap: string, input: Obj): Promise<Obj> => {
    const seen = await Promise.all(viewers.map((v) => readAsOne(ctx, v, cap, input)));
    return seen.length > 0 && seen.every((s) => Object.keys(s).length > 0) ? seen[0]! : {};
  };
  const nameOf = async (kind: string, id: string): Promise<string> => {
    if (kind === "group") return line(obj((await read("access.groups.get", { groupId: id }))["group"])["name"]);
    if (kind === "role") return line(obj((await read("access.roles.get", { roleId: id }))["role"])["name"]);
    if (kind === "automation") return line(await thingName(read, { type: kind, id }));
    return line(obj((await read("access.principals.get", { principal: { kind, id } }))["principal"])["name"]);
  };
  const seat = async (v: unknown): Promise<string> => {
    const { kind, id } = obj(v);
    if (typeof kind !== "string" || typeof id !== "string") return line(v);
    const name = (await nameOf(kind, id)) || line(id);
    return kind === "person" ? name : `${name} (${line(kind)})`;
  };
  const zones = new Set(await Promise.all(viewers.map((v) => zoneOf(ctx, v))));
  const set = zones.size === 1 ? [...zones][0] : undefined;
  const zone = set && validZone(set) ? set : undefined;
  return {
    read,
    each: (cap, input) => Promise.all(viewers.map((v) => readAsOne(ctx, v, cap, input))),
    seat,
    person: (id) => (typeof id === "string" ? seat({ kind: KIND_OF[id.split("_")[0]!] ?? "person", id }) : Promise.resolve(line(id))),
    thing: (type) => async (v) =>
      (await Promise.all((Array.isArray(v) ? v : [v]).map(async (id) => (typeof id === "string" ? line(await thingName(read, { type, id })) : "") || line(id)))).join(", "),
    when(v) {
      const at = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
      if (Number.isNaN(new Date(at).getTime())) return line(v);
      const clock = clockIn(at, zone ?? "UTC");
      return `${dateIn(at, zone ?? "UTC", ctx.now())}${clock === "12:00 AM" ? "" : `, ${clock}`}${zone ? "" : " UTC"}`;
    },
  };
}

/** The fields in the order a person asks for them, then any other the call carries. `done` are the ones already told in another way. */
async function rowsFor(input: Obj, fields: Readonly<Record<string, Field>>, done: readonly string[]): Promise<CardRow[]> {
  const rest = Object.keys(input).filter((k) => !Object.hasOwn(fields, k));
  const rows = await Promise.all(
    [...Object.keys(fields), ...rest]
      .filter((k) => !done.includes(k) && readable(input[k]) !== "")
      .map(async (k) => {
        const field = Object.hasOwn(fields, k) ? fields[k] : undefined;
        return { label: field?.[0] ?? labelOf(k), text: field ? await field[1](input[k]) : words(input[k]) };
      }),
  );
  return rows.filter((r) => r.text !== "");
}

async function whoIsIn(ctx: GateCtx, say: Say, input: Obj, q: Asked): Promise<CardRow[]> {
  const askedLead = typeof input["lead"] === "string" ? input["lead"] : undefined;
  const asked = list(input["members"]).map(obj).map((m): Starter => ({ principal: String(m["principal"]), role: String(m["role"]) }));
  let split = { lead: askedLead, members: asked, missing: new Map<string, string>() };
  if (makesForAPerson(q.self.kind, q.maker)) {
    // asked as the person themself, and not caught: a card that is not sure who gets in does not say so
    const other = namesOtherAgent(q.self.id, askedLead, asked);
    if (other && !ctx.readAs) throw new Error("nobody to ask whose Assistant it is");
    const own = other
      ? obj(await ctx.readAs?.({ principal: { kind: "person", id: q.maker } }, "agents.assistant_of", { personId: q.maker }))["agentId"]
      : undefined;
    split = splitStarters({ maker: q.maker, self: q.self.id, own: typeof own === "string" ? own : undefined }, askedLead, asked);
  }
  const lead = split.lead ?? q.maker;
  const inIt = rolesFrom(q.maker, lead, split.members);
  inIt.delete(lead);
  const named = async (people: Map<string, string>): Promise<string> =>
    (await Promise.all([...people].map(async ([id, role]) => `${await say.person(id)}${role === "member" ? "" : ` as ${line(role)}`}`))).join(", ");
  const rows = [
    { label: "Lead", text: await say.person(lead) },
    { label: "Members", text: await named(inIt) },
  ];
  if (split.missing.size > 0) {
    const adds = q.approver.id === q.maker ? "You" : await say.person(q.maker);
    rows.push({ label: "Not added yet", text: `${await named(split.missing)}. ${adds} can add them once it is made.` });
  }
  return rows.filter((r) => r.text !== "");
}

/** Who a new page of this type is open to. A member may not read the shares of a type, so an owner's view answers, and only this one word of it is used. */
async function openTo(ctx: GateCtx, asker: string, type: string): Promise<unknown> {
  const of = { resource: { type: "record_type", id: type } };
  const own = (await readAsOne(ctx, asker, "access.shares_of", of))["audience"];
  if (own !== undefined) return own;
  const owner = await ownerFor(ctx, asker);
  return owner ? (await readAsOne(ctx, owner, "access.shares_of", of))["audience"] : undefined;
}

/** One stage to a line, so two stages never read as one with a comma in its name. A stage that says more than its name is read out whole. */
const stagesOf = (v: unknown): string => {
  const all = list(v).map(obj);
  const plain = all.length > 0 && all.every((s) => typeof s["title"] === "string" && Object.keys(s).every((k) => k === "title" || k === "key"));
  return plain ? all.map((s) => line(s["title"])).join("\n") : words(v);
};

async function projectRows(ctx: GateCtx, say: Say, input: Obj, q: Asked): Promise<CardRow[]> {
  const type = typeof input["type"] === "string" ? input["type"] : "project";
  const audience = await openTo(ctx, q.maker, type);
  const seen =
    audience === "space"
      ? "Everyone in the Space can open its page and files. Only members can read its chat."
      : typeof audience === "string"
        ? "Its members, and people who can already open pages like this."
        : "Vyre could not find out. Look at who has access once it is made.";
  const pageName = async (v: unknown): Promise<string> => {
    const found = list((await say.read("projects.overview_doc.templates.list", {}))["templates"]).map(obj).find((x) => x["templateId"] === v);
    return line(found?.["title"]) || line(v);
  };
  const first = await rowsFor({ title: input["title"], summary: input["summary"], goal: input["goal"] }, { title: ["Name", line], summary: ["Summary", words], goal: ["Goal", words] }, []);
  const rest = await rowsFor(
    input,
    {
      start: ["Start", say.when],
      due: ["Due", say.when],
      stages: ["Stages", stagesOf],
      template: ["Copies tasks and stages from", say.thing("project")],
      overviewTemplate: ["Starts with the page", pageName],
    },
    ["idempotencyKey", "title", "summary", "goal", "lead", "members", ...(type === "project" ? ["type"] : [])],
  );
  return [...first, ...(await whoIsIn(ctx, say, input, q)), { label: "Who can see it", text: seen }, ...rest];
}

const every = (v: unknown): string => {
  const { every: unit, n } = obj(v);
  if (typeof unit !== "string") return words(v);
  return typeof n === "number" && n > 1 ? `Every ${n} ${line(unit)}s` : `Every ${line(unit)}`;
};
const minutes = (v: unknown): string => (typeof v === "number" ? `${v} ${v === 1 ? "minute" : "minutes"}` : line(v));

const taskRows = (say: Say, input: Obj): Promise<CardRow[]> =>
  rowsFor(
    input,
    {
      title: ["Task", line],
      summary: ["Summary", words],
      why: ["Why", words],
      assigned: ["Assigned to", say.seat],
      reviewer: ["Reviewer", say.seat],
      approver: ["Approver", say.seat],
      start: ["Start", say.when],
      due: ["Due", say.when],
      remind: ["Reminder", (v) => (v === true ? "When it is due" : "")],
      recur: ["Repeats", every],
      priority: ["Priority", line],
      effort: ["Effort", minutes],
      labels: ["Labels", line],
      recordId: ["About", say.thing("record")],
      fileIds: ["Files", say.thing("file")],
      parentTaskId: ["Part of", say.thing("task")],
      dependsOn: ["Waits for", say.thing("task")],
      doneWhen: ["Done when", line],
      expiresAt: ["Ends", say.when],
      relevantUntil: ["Matters until", say.when],
    },
    ["idempotencyKey"],
  );

const mateRows = (say: Say, input: Obj): Promise<CardRow[]> =>
  rowsFor(input, { name: ["Name", line], projectId: ["Project", say.thing("project")], role: ["Role", (v) => labelOf(line(v))], brief: ["Use it for", words] }, ["idempotencyKey"]);

const addRows = (say: Say, input: Obj): Promise<CardRow[]> =>
  rowsFor(input, { principal: ["Who", say.person], projectId: ["Project", say.thing("project")], role: ["Role", (v) => labelOf(line(v))] }, ["idempotencyKey"]);

const ROWS: Readonly<Record<string, (ctx: GateCtx, say: Say, input: Obj, q: Asked) => Promise<CardRow[]>>> = {
  "projects.create": projectRows,
  "tasks.create": (_ctx, say, input) => taskRows(say, input),
  "projects.teammates.create": (_ctx, say, input) => mateRows(say, input),
  "projects.members.set": (_ctx, say, input) => addRows(say, input),
  "agents.update": (_ctx, say, input) => agentRows(say.read, say.each, input),
};

export const hasRows = (cap: string): boolean => Object.hasOwn(ROWS, cap);

/** Everybody this reader stands for. Who is in a group is not known here. */
const peopleOf = async (ctx: GateCtx, asker: string, r: Reader): Promise<string[]> =>
  r.kind === "person" ? [r.id] : r.kind === "role" ? await answersFor(ctx, asker, { kind: "role", id: r.id }) : [];

export async function holdRows(ctx: GateCtx, cap: string, input: unknown, q: Asked): Promise<CardRow[] | undefined> {
  const rows = hasRows(cap) ? ROWS[cap] : undefined;
  if (!rows) return undefined;
  try {
    const answer = await peopleOf(ctx, q.maker, q.approver);
    const others = (await Promise.all((q.readers ?? []).map((r) => peopleOf(ctx, q.maker, r)))).flat();
    // the person it is asked for reads the card as well, while somebody else answers it. With nobody known to answer there is no name at all
    const viewers = answer.length > 0 ? [...new Set([...answer, ...others, ...(q.maker.startsWith("usr_") ? [q.maker] : [])])] : [];
    return await rows(ctx, await sayer(ctx, viewers), obj(input), q);
  } catch {
    return undefined; // the card shows the call as it is, every field of it
  }
}
