// An agent that was shared only with people by name, whose person left, and that nobody of those people could change. It pauses. The Space's owner reads its name and chooses: one of those people, or
// delete it. They never see what is in it, and can give it to nobody else, or one press would open everything the person who left kept there. Who they choose is asked first: nothing opens before their yes.
// The table says what is wanted; followLeft makes it so and is safe to repeat. Every press is checked against who is here and who was named at that moment, never against the words on the item.
import { itemOnce } from "../../lib/item-once.ts";
import { LEFT_ASK } from "../../lib/agent-home.ts";
import { visibleText } from "../../lib/visible-text.ts";
import { retire } from "./handlers/crud.ts";
import { agentBy, ensure, mintId, tolerant } from "./projections.ts";
import type { AgentRec, AgentsCtx } from "./projections.ts";
import { personName } from "./routine-handed.ts";
import { together } from "./routine-wake.ts";

type State = "ask" | "sure" | "offer" | "rest" | "move" | "delete";
interface Left {
  agentId: string;
  fromId: string;
  state: State;
  askId: string;
  askedId: string | null;
  toId: string | null;
  shownJson: string | null;
  taskId: string | null;
  saidNo: string | null;
}
const DELETE = "delete";

const newAsk = (ctx: AgentsCtx): string => mintId(LEFT_ASK.slice(0, -1), ctx.now());
const homeOf = (a: AgentRec): { agentId: string; madeFor?: string } => {
  const madeFor = a.projectId ?? a.threadId;
  return { agentId: a.id, ...(madeFor === undefined ? {} : { madeFor }) };
};
const named = (ctx: AgentsCtx, a: AgentRec, gone: string): string[] => ctx.left?.named(gone, homeOf(a)) ?? [];
const forget = (ctx: AgentsCtx, agentId: string): void =>
  void ctx.db.run("DELETE FROM agents_left_behind WHERE agentId = ?", agentId);

/** Its person left and it is still theirs. Only an agent shared by name is asked about: one that was theirs alone stays closed, and nobody hears its name. */
export function leaveBehind(ctx: AgentsCtx, a: AgentRec): void {
  if (ctx.left?.named(a.ownerId, homeOf(a)) === undefined) return;
  ctx.db.run(
    "INSERT OR IGNORE INTO agents_left_behind (agentId, fromId, state, askId) VALUES (?, ?, 'ask', ?)",
    a.id,
    a.ownerId,
    newAsk(ctx),
  );
}

/** What changes for this person once it is theirs. Somebody who reads its files already is not told that as something new. */
const gains = (who: string, reads: boolean): string =>
  reads
    ? `${who} can already use it and read its files. ${who} will then also be able to change them, and see everything else stored in it.`
    : `${who} will then be able to see and change everything stored in this agent.`;
async function readersOf(ctx: AgentsCtx, a: AgentRec, people: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of people) if (await ctx.left!.readsFiles(id, String(a.folderId))) out.push(id);
  return out;
}

/** The next question, in place of the one that is open. */
async function turnTo(ctx: AgentsCtx, r: Left, state: State, over: { toId?: string; saidNo?: string } = {}): Promise<Left> {
  await takeBack(ctx, r);
  ctx.db.run(
    "UPDATE agents_left_behind SET state = ?, askId = ?, askedId = NULL, toId = ?, shownJson = NULL, taskId = NULL, saidNo = ? WHERE agentId = ?",
    state,
    newAsk(ctx),
    over.toId ?? null,
    over.saidNo ?? null,
    r.agentId,
  );
  return ctx.db.all("SELECT * FROM agents_left_behind WHERE agentId = ?", r.agentId)[0] as Left;
}
async function takeBack(ctx: AgentsCtx, r: Left): Promise<void> {
  if (r.taskId) await ctx.call!("tasks.withdraw", { taskId: r.taskId, note: "This is no longer needed." });
}

/** The names of these people as a choice; two with the same name are told apart by their sign-in name or id. */
async function namesOf(ctx: AgentsCtx, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const id of ids) names.set(id, await personName(ctx, id));
  const all = [...names.values()];
  return new Map([...names].map(([id, n]) => [id, all.filter((x) => x === n).length > 1 ? `${n} (${id.slice(-4)})` : n]));
}

async function askOwner(ctx: AgentsCtx, r: Left, a: AgentRec, owner: string, people: string[], readers: string[]): Promise<void> {
  const agent = visibleText(a.name, 80);
  const gone = await personName(ctx, r.fromId);
  const names = await namesOf(ctx, people);
  const [only, ...more] = people;
  const who = only === undefined ? "" : more.length > 0 ? "The person you choose" : only === owner ? "You" : names.get(only)!;
  const lines = [
    ...(r.saidNo ? [`${await personName(ctx, r.saidNo)} said no.`] : []),
    `${gone} left, and ${agent} is paused.`,
    who === ""
      ? `Nobody ${gone} shared it with can take it over.`
      : `It can go to somebody ${gone} shared it with. ${gains(who, people.every((id) => readers.includes(id)))}`,
    "If you delete it, nobody can get it back.",
  ];
  const options = [
    ...people.map((id) => ({ key: id, label: id === owner ? "Take it over yourself" : `Give it to ${names.get(id)!}` })),
    { key: DELETE, label: "Delete it" },
  ];
  await make(ctx, r, owner, [people, readers], {
    kind: "answer",
    title: `Who takes over ${agent}?`,
    summary: lines.join("\n"),
    blocks: [{ type: "question", v: 1, data: { question: `Who takes over ${agent}?`, options, allowOther: false } }],
    actions: [{ key: "answer", label: "Answer", note: "optional" }],
  });
}

/** Deleting is for good here, so it takes a second press, with the agent's name in it. */
async function askSure(ctx: AgentsCtx, r: Left, a: AgentRec, owner: string): Promise<void> {
  const agent = visibleText(a.name, 80);
  await make(ctx, r, owner, [], {
    kind: "unblock",
    title: `Delete ${agent} for good?`,
    summary: `${agent} and everything stored in it will be deleted. Nobody can get it back.`,
    actions: [
      { key: "resolved", label: `Delete ${agent}`, note: "optional" },
      { key: "cannot", label: "Keep it", note: "optional" },
    ],
  });
}

async function askTaker(ctx: AgentsCtx, r: Left, a: AgentRec, to: string): Promise<void> {
  const agent = visibleText(a.name, 80);
  const owner = await personName(ctx, ctx.left?.spaceOwner() ?? undefined);
  await make(ctx, r, to, [], {
    kind: "unblock",
    title: `Take over ${agent}?`,
    summary: [
      `${await personName(ctx, r.fromId)} left, and ${agent} is paused. ${owner} chose you to take it over.`,
      `Once you do, it works again. ${gains("You", (await readersOf(ctx, a, [to])).length > 0)}`,
    ].join("\n"),
    actions: [
      { key: "resolved", label: "Take it over", note: "optional" },
      { key: "cannot", label: "No, thanks", note: "optional" },
    ],
  });
}

async function make(ctx: AgentsCtx, r: Left, person: string, shown: unknown[], item: Record<string, unknown>): Promise<void> {
  const taskId = await itemOnce(ctx, person, r.askId, `left-behind:${r.askId}`, item, [r.agentId]);
  ctx.db.run(
    "UPDATE agents_left_behind SET askedId = ?, shownJson = ?, taskId = ? WHERE agentId = ? AND askId = ?",
    person,
    JSON.stringify(shown),
    taskId,
    r.agentId,
    r.askId,
  );
}

/** Its own row first: a closed folder is given back to whoever that row names each time access is refreshed (host/src/gateway/agent-homes.ts). It works again last, and until then the next pass finishes what stopped halfway. */
async function handOver(ctx: AgentsCtx, r: Left, a: AgentRec, to: string): Promise<void> {
  const now = ctx.now();
  ctx.db.run("UPDATE agents_agent SET ownerId = ?, madeBy = NULL, updatedAt = ? WHERE id = ?", to, now, a.id);
  await ctx.left!.move({ agentId: a.id, folderId: String(a.folderId) }, r.fromId, to);
  if (ctx.left!.stands(to) !== "active") return; // they left while it moved: the next pass asks again (follow)
  // all or nothing: taken off the list but still paused, nothing would ever start it again
  together(ctx.db, () => {
    forget(ctx, a.id);
    ctx.emit("agent.owner_changed", a.id, { agentId: a.id, from: r.fromId, to, by: to });
    if (!a.paused) return;
    ctx.db.run(
      "UPDATE agents_agent SET paused = 0, pausedReason = NULL, pausedBy = NULL, pausedAt = NULL, lastActiveAt = ? WHERE id = ?",
      now,
      a.id,
    );
    ctx.emit("agent.resumed", a.id, { agentId: a.id, by: to });
  });
}

async function follow(ctx: AgentsCtx, was: Left): Promise<void> {
  let r = was;
  const a = agentBy(ctx.db, r.agentId);
  const halfway = r.state === "move" && a?.ownerId === r.toId;
  if (!a || (a.ownerId !== r.fromId && !halfway)) {
    await takeBack(ctx, r);
    return forget(ctx, r.agentId);
  }
  if (r.state === "rest") return;
  if (r.state === "delete") {
    await retire(ctx, a, r.askedId ?? r.fromId);
    return forget(ctx, a.id);
  }
  ctx.authorize?.({ perm: null, level: "view" }, { type: "agent", id: a.id }); // throws while access is being re-checked: then nobody is not an answer
  if (r.state === "move") {
    // the yes may be old: the server stopped halfway, and since then the person can have left
    if (halfway ? ctx.left!.stands(r.toId!) === "active" : named(ctx, a, r.fromId).includes(r.toId!)) return handOver(ctx, r, a, r.toId!);
    if (halfway) {
      if (ctx.left!.stands(r.toId!) !== "removed") return; // suspended: it is theirs, and waits for them
      // it was theirs already, so now it is they who left: access is brought to them first, or the next move would start from the wrong person
      await ctx.left!.move({ agentId: a.id, folderId: String(a.folderId) }, r.fromId, r.toId!);
      ctx.db.run("UPDATE agents_left_behind SET fromId = toId WHERE agentId = ? AND state = 'move'", a.id);
    }
    r = await turnTo(ctx, r, "ask");
  }
  const people = named(ctx, a, r.fromId);
  if (r.state === "offer" && !people.includes(r.toId!)) r = await turnTo(ctx, r, "ask");
  if (r.state === "offer") {
    if (!r.taskId) await askTaker(ctx, r, a, r.toId!);
    return;
  }
  const owner = ctx.left?.spaceOwner();
  if (!owner) return;
  if (r.state === "sure") {
    if (r.taskId && r.askedId !== owner) r = await turnTo(ctx, r, "ask");
    else if (r.taskId) return;
    else return askSure(ctx, r, a, owner);
  }
  const readers = await readersOf(ctx, a, people);
  if (r.taskId && (r.askedId !== owner || r.shownJson !== JSON.stringify([people, readers])))
    r = await turnTo(ctx, r, "ask", r.saidNo ? { saidNo: r.saidNo } : {});
  if (!r.taskId) await askOwner(ctx, r, a, owner, people, readers);
}

/** Every agent that waits for somebody, one step on. */
export async function followLeft(ctx: AgentsCtx): Promise<void> {
  if (!ctx.call || !ctx.left) return;
  ensure(ctx.db);
  for (const r of ctx.db.all("SELECT * FROM agents_left_behind ORDER BY askId") as Left[])
    try {
      await follow(ctx, r);
    } catch (e) {
      ctx.log.warn("an agent whose person left could not go one step on; tried again in a minute", {
        agentId: r.agentId,
        state: r.state,
        error: e instanceof Error ? e.message : String(e),
      });
    }
}

/** What the owner chose, from the answer the item keeps (only answering writes it, modules/tasks/handlers/state.ts). */
async function chosen(ctx: AgentsCtx, taskId: string): Promise<string | undefined> {
  const got = await ctx.call!("tasks.get", { taskId }) as { task?: { workingNotes?: Record<string, string> } };
  const raw = got.task?.workingNotes?.["answer"];
  if (raw === undefined) return undefined;
  const keys = (JSON.parse(raw) as { keys?: unknown } | null)?.keys;
  return Array.isArray(keys) && keys.length === 1 && typeof keys[0] === "string" ? keys[0] : undefined;
}

export async function onLeftPressed(
  ctx: AgentsCtx,
  event: { name: string; payload: Record<string, unknown> },
): Promise<string[]> {
  ensure(ctx.db);
  const p = event.payload;
  const r = ctx.db.all("SELECT * FROM agents_left_behind WHERE taskId = ?", String(p["taskId"] ?? ""))[0] as Left | undefined;
  const to = event.name === "task.completed" ? "done" : p["to"];
  if (!r || (to !== "done" && to !== "canceled")) return [];
  const by = (p["movedBy"] ?? {}) as { id?: unknown; kind?: unknown; actingFor?: unknown };
  if (by.kind !== "person" || by.actingFor !== undefined || by.id !== r.askedId) return [];
  const a = agentBy(ctx.db, r.agentId);
  if (!a || a.ownerId !== r.fromId) return [];
  const people = named(ctx, a, r.fromId);
  if (r.state === "offer") {
    if (to === "canceled") await turnTo(ctx, r, "ask", { saidNo: r.toId! });
    else if (people.includes(r.toId!)) await turnTo(ctx, r, "move", { toId: r.toId! });
  } else if (r.state === "sure") {
    if (to === "done" && by.id === ctx.left?.spaceOwner())
      ctx.db.run("UPDATE agents_left_behind SET state = 'delete' WHERE agentId = ?", r.agentId);
    else await turnTo(ctx, r, "ask");
  } else if (r.state === "ask" || r.state === "rest") {
    const pick = to === "done" && by.id === ctx.left?.spaceOwner() ? await chosen(ctx, r.taskId!) : undefined;
    if (to === "canceled") ctx.db.run("UPDATE agents_left_behind SET state = 'rest' WHERE agentId = ?", r.agentId);
    else if (pick === DELETE) await turnTo(ctx, r, "sure");
    else if (pick !== undefined && people.includes(pick)) await turnTo(ctx, r, pick === by.id ? "move" : "offer", { toId: pick });
    else await turnTo(ctx, r, "ask"); // not one of the choices, or no longer: asked again
  } else return [];
  await followLeft(ctx);
  return [r.agentId];
}
