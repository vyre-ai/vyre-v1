// Goals that got into one folder before each had its own (migrations/0012 and 0013): each owner is asked once, and one press gives their goals a folder of their own.
// DECISION: the files from before stay where they are, because nobody can tell afterwards which goal a file belongs to. The card says who can still open them.
// Every step is saved and can be done again: a server that stops halfway goes on at the next look, and nobody keeps access that the goal gave on the old folder.
import { allGoals, emit, getGoal, note, saveGoal, threadsOf } from "../projections.ts";
import type { Goal, GoalsCtx } from "../projections.ts";
import { asPerson } from "../host.ts";
import { FOLDER_ASK } from "../../../lib/agent-home.ts";
import { itemOnce } from "../../../lib/item-once.ts";
import { together } from "../../../lib/together.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { ensureFolder, noteOnce, shareFolder } from "./life.ts";

type Obj = Record<string, unknown>;
interface Move {
  goalId: string;
  folderId: string;
  took: boolean;
  toId?: string;
  cleared: boolean;
}
interface Ask {
  folderId: string;
  owner: string;
  state: "ask" | "move" | "keep";
  askId: string;
  taskId?: string;
  shown: string;
}
interface Shown {
  movers: string[];
  title: string;
  text: string;
}
interface Grant {
  subject: { kind: string; id: string };
  source?: string;
}
const MOST_NAMES = 10;
const newAsk = (): string => `${FOLDER_ASK}${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
const call = async <T>(ctx: GoalsCtx, cap: string, input: unknown): Promise<T> => {
  if (!ctx.call) throw new Error(`${cap} cannot be reached from here`);
  return (await ctx.call(cap, input)) as T;
};
const codeOf = (e: unknown): string => {
  const o = e as { code?: unknown; error?: { code?: unknown } } | null;
  return String(o?.error?.code ?? o?.code ?? "");
};

const movesOf = (ctx: GoalsCtx): Move[] =>
  (ctx.db.all("SELECT goal_id, folder_id, took, to_id, cleared FROM goals_folder_move ORDER BY goal_id") as Obj[]).map((r) => ({
    goalId: String(r["goal_id"]),
    folderId: String(r["folder_id"]),
    took: r["took"] === 1,
    ...(typeof r["to_id"] === "string" ? { toId: r["to_id"] } : {}),
    cleared: r["cleared"] === 1,
  }));
const asksOf = (ctx: GoalsCtx): Ask[] =>
  (ctx.db.all("SELECT folder_id, owner, state, ask_id, task_id, shown FROM goals_folder_ask ORDER BY folder_id, owner") as Obj[]).map((r) => ({
    folderId: String(r["folder_id"]),
    owner: String(r["owner"]),
    state: String(r["state"]) as Ask["state"],
    askId: String(r["ask_id"]),
    ...(typeof r["task_id"] === "string" ? { taskId: r["task_id"] } : {}),
    shown: String(r["shown"]),
  }));
const askFor = (ctx: GoalsCtx, folderId: string, owner: string): Ask | undefined =>
  asksOf(ctx).find((a) => a.folderId === folderId && a.owner === owner);

/** The goals of this owner that get a folder of their own, and the goals of others that are in it too. The last owner in a folder keeps the goal that made it there. */
function inFolder(ctx: GoalsCtx, folderId: string, owner: string): { movers: Goal[]; others: Goal[] } {
  const took = new Map(movesOf(ctx).filter((m) => m.folderId === folderId && m.toId === undefined).map((m) => [m.goalId, m.took]));
  const here = allGoals(ctx.db, "folder_id = ?", folderId).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const others = here.filter((g) => g.owner !== owner);
  const movers = here.filter((g) => g.owner === owner && (others.length > 0 ? took.has(g.id) : took.get(g.id) === true));
  return { movers, others };
}

// ---- the card ----

/** What this owner is told when they ask for it themselves, or nothing when it is closed to them. Asked by the server it would be more than they may know. */
async function toldTo<T>(ctx: GoalsCtx, owner: string, cap: string, input: unknown): Promise<T | undefined> {
  try {
    return await call<T>(asPerson(ctx, owner), cap, input);
  } catch (e) {
    const code = codeOf(e);
    if (code.startsWith("permission.") || code === "validation.not_found") return undefined;
    throw e;
  }
}
/** The title of somebody else's goal, only when this owner may read it. */
async function titleFor(ctx: GoalsCtx, owner: string, g: Goal): Promise<string> {
  const title = (await toldTo<{ goal?: { title?: string } }>(ctx, owner, "goals.get", { goalId: g.id }))?.goal?.title;
  return title ? `"${visibleText(title, 80)}"` : "another goal";
}
async function grantsOn(ctx: GoalsCtx, folderId: string): Promise<Grant[]> {
  const all: Grant[] = [];
  let cursor: string | undefined;
  do {
    const got = await call<{ grants: Grant[]; next?: string }>(ctx, "access.grants.list", {
      resource: { type: "folder", id: folderId },
      limit: 500,
      ...(cursor === undefined ? {} : { cursor }),
    });
    all.push(...got.grants);
    cursor = got.next;
  } while (cursor !== undefined);
  return all;
}
const sourcesOf = (goalId: string): string[] => [`goal:${goalId}`, `goal:${goalId}:mention`];
/** Who can open the old folder once these goals are out of it, by the names this owner knows them by. */
async function stillIn(ctx: GoalsCtx, folderId: string, movers: readonly Goal[], owner: string): Promise<string[]> {
  const going = new Set(movers.flatMap((g) => sourcesOf(g.id)));
  const names = new Set<string>();
  // who the folder belongs to has no share on it that the list below would show
  const { people } = await call<{ people: string[] }>(ctx, "access.deciders", { resource: { type: "folder", id: folderId } });
  const holders: Array<Pick<Grant, "subject" | "source">> = people.map((id) => ({ subject: { kind: "person", id } }));
  for (const g of [...holders, ...(await grantsOn(ctx, folderId))]) {
    const { kind, id } = g.subject;
    if ((g.source !== undefined && going.has(g.source)) || id === owner) continue;
    if (kind === "group") names.add("a group");
    else if (kind === "role") names.add("everybody with a certain role");
    else if (kind === "link") names.add("anybody with a link to it");
    else {
      const got = await toldTo<{ principal?: { name?: string } }>(ctx, owner, "access.principals.get", { principal: { kind, id } });
      names.add(visibleText(got?.principal?.name ?? "somebody else", 80));
    }
  }
  return [...names].sort();
}
const listed = (all: readonly string[]): string => {
  const more = all.length - MOST_NAMES;
  const shown = more > 0 ? [...all.slice(0, MOST_NAMES), `${more} more`] : [...all];
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};

async function cardFor(ctx: GoalsCtx, folderId: string, owner: string, movers: readonly Goal[], others: readonly Goal[]): Promise<Shown> {
  const mine = movers.map((g) => `"${visibleText(g.title, 80)}"`);
  const stay = allGoals(ctx.db, "folder_id = ? AND owner = ?", folderId, owner).filter((g) => !movers.some((m) => m.id === g.id));
  const rest = [...new Set([...stay.map((g) => `"${visibleText(g.title, 80)}"`), ...(await Promise.all(others.map((g) => titleFor(ctx, owner, g))))])];
  const one = movers.length === 1;
  const names = await stillIn(ctx, folderId, movers, owner);
  const lines = [
    rest.length > 0
      ? `${listed(mine)} ${one ? "shares" : "share"} a folder in Files with ${listed(rest)}. People who help with one goal can open the files of the other.`
      : one
        ? `${mine[0]} uses a folder in Files that it did not make. People who help with the goal can open everything in it.`
        : `${listed(mine)} share one folder in Files. People who help with one goal can open the files of the other.`,
    one ? "If you separate it, it gets a folder of its own for new files." : "If you separate them, each gets a folder of its own for new files.",
    "Files from before stay in the old folder.",
    names.length > 0 ? `These can still open the old folder: ${listed(names)}.` : "",
    movers.some((g) => g.projectId !== undefined) ? "Everybody in the project can open both folders." : "",
    others.length > 0 ? "You may no longer be able to open the old folder yourself, so copy what you need first." : "",
  ];
  return {
    movers: movers.map((g) => g.id),
    title: one ? `Give ${mine[0]} a folder of its own?` : `Give ${movers.length} goals a folder of their own?`,
    text: lines.filter((l) => l !== "").join("\n"),
  };
}

/** Withdraws a card that no longer says what is true. One that is closed already is left as it is. */
const withdraw = async (ctx: GoalsCtx, taskId: string | undefined): Promise<void> => {
  if (taskId !== undefined) await call(ctx, "tasks.withdraw", { taskId, note: "This changed, so it is no longer asked this way." });
};
const askAnew = (ctx: GoalsCtx, taskId: string): void => {
  ctx.db.run("UPDATE goals_folder_ask SET ask_id = ?, task_id = NULL WHERE task_id = ? AND state = 'ask'", newAsk(), taskId);
};

async function ask(ctx: GoalsCtx, folderId: string, owner: string, movers: readonly Goal[], others: readonly Goal[]): Promise<void> {
  const card = await cardFor(ctx, folderId, owner, movers, others);
  const shown = JSON.stringify(card);
  let row = askFor(ctx, folderId, owner);
  if (row && row.state !== "ask") return;
  if (row?.taskId !== undefined && row.shown === shown) return;
  if (row && row.shown !== shown) {
    // also for a card made just before the server stopped, whose number was not saved: from here nobody waits for it, so a press on it does nothing
    await withdraw(ctx, row.taskId);
    const done = ctx.db.run(
      "UPDATE goals_folder_ask SET ask_id = ?, task_id = NULL, shown = ? WHERE folder_id = ? AND owner = ? AND ask_id = ? AND state = 'ask'",
      newAsk(),
      shown,
      folderId,
      owner,
      row.askId,
    );
    if (done.changes === 0) return;
  }
  if (!row) ctx.db.run("INSERT INTO goals_folder_ask (folder_id, owner, state, ask_id, shown) VALUES (?, ?, 'ask', ?, ?)", folderId, owner, newAsk(), shown);
  row = askFor(ctx, folderId, owner)!;
  const { askId } = row;
  const taskId = await itemOnce(ctx, owner, askId, `goal-folder-ask:${askId}`, {
    kind: "unblock",
    title: card.title,
    summary: card.text,
    actions: [
      { key: "resolved", label: movers.length === 1 ? "Separate it" : "Separate them", note: "optional" },
      { key: "cannot", label: "Keep sharing", note: "optional" },
    ],
  }, allGoals(ctx.db, "folder_id = ?", folderId).map((g) => g.id));
  ctx.db.run("UPDATE goals_folder_ask SET task_id = ? WHERE ask_id = ? AND state = 'ask'", taskId, askId);
  // closed before its number was saved: nobody can say any more who closed it, so it is asked again
  const state = (await call<{ task?: { state?: string } }>(ctx, "tasks.get", { taskId })).task?.state;
  if (state === "done" || state === "canceled") askAnew(ctx, taskId);
}

// ---- the press ----

/** A card of this file moved. Only the owner's own press counts: no agent, nobody else who may close a task. Answers whether the task was one of these. */
export async function folderPress(ctx: GoalsCtx, name: string, taskId: string, payload: Obj): Promise<boolean> {
  const row = asksOf(ctx).find((a) => a.taskId === taskId);
  if (!row) return false;
  const closed: Record<string, string> = { "task.completed": "done", "task.withdrawn": "gone", "task.deleted": "gone" };
  const to = name === "task.transitioned" ? payload["to"] : closed[name];
  const by = payload["movedBy"] as Obj | undefined;
  const own = by?.["kind"] === "person" && by["id"] === row.owner && by["actingFor"] === undefined && by["approvedBy"] === undefined;
  if (to === "todo") ctx.db.run("UPDATE goals_folder_ask SET state = 'ask' WHERE task_id = ? AND state = 'keep'", taskId);
  else if (own && (to === "done" || to === "canceled"))
    ctx.db.run("UPDATE goals_folder_ask SET state = ? WHERE task_id = ? AND state = 'ask'", to === "done" ? "move" : "keep", taskId);
  else if (to === "done" || to === "canceled" || to === "gone") askAnew(ctx, taskId);
  else return true;
  await separateFolders(ctx);
  return true;
}

// ---- the move ----

/** An agent at work on the goal has the old folder in its hands: the goal waits for it. No answer means wait too. */
async function atWork(ctx: GoalsCtx, goalId: string): Promise<boolean> {
  const { turns } = await call<{ turns: Array<{ threadId: string }> }>(ctx, "engine.turns.running", {});
  const own = new Set(threadsOf(ctx.db, goalId));
  return turns.some((t) => own.has(t.threadId));
}

async function make(ctx: GoalsCtx, m: Move): Promise<void> {
  const g = getGoal(ctx.db, m.goalId);
  if (!g || g.folderId !== m.folderId || (await atWork(ctx, g.id))) return;
  const { folderId: _old, ...rest } = g;
  const to = await ensureFolder(ctx, rest, undefined, m.folderId);
  if (to === undefined) throw new Error("no folder was made");
  if (to === m.folderId || allGoals(ctx.db, "folder_id = ?", to).length > 0) throw new Error("the folder is in use");
  ctx.db.run("UPDATE goals_folder_move SET to_id = ? WHERE goal_id = ? AND to_id IS NULL", to, m.goalId);
}

/** The folder is made: the goal goes to it, its people get in, and what it gave on the old one is taken back. Also for a goal that was saved with its old folder by work that had begun before the move. */
async function finish(ctx: GoalsCtx, m: Move & { toId: string }): Promise<void> {
  if (getGoal(ctx.db, m.goalId)?.folderId === m.folderId) {
    if (await atWork(ctx, m.goalId)) return;
    // read again: nothing may wait between this and the save
    const g = getGoal(ctx.db, m.goalId);
    if (g?.folderId !== m.folderId) return;
    together(ctx, () => {
      g.folderId = m.toId;
      saveGoal(ctx, g);
      ctx.db.run("UPDATE goals_folder_move SET cleared = 0 WHERE goal_id = ?", g.id);
      if (!m.cleared) note(ctx, g.id, "files", "The goal has a folder of its own now. Files from before stay in the old folder.", m.toId);
      emit(ctx, g, "goal.updated", { fields: ["folder"], by: ctx.principal.id });
    });
  } else if (m.cleared) return;
  const g = getGoal(ctx.db, m.goalId);
  if (g?.folderId !== m.toId) return;
  await shareFolder(ctx, g);
  const people = [g.owner, g.leadAgentId, ...g.helpers.map((h) => h.id)];
  const there = new Set((await grantsOn(ctx, m.toId)).filter((x) => x.source === `goal:${g.id}`).map((x) => x.subject.id));
  if (people.some((id) => !there.has(id))) throw new Error("not everybody on the goal is in the new folder yet");
  // a share marked as a mention is not copied: anybody who may share the old folder can put that mark on one, for whoever they like
  for (const source of sourcesOf(g.id)) await call(ctx, "access.unshare", { resource: { type: "folder", id: m.folderId }, source });
  ctx.db.run("UPDATE goals_folder_move SET cleared = 1 WHERE goal_id = ?", g.id);
}

// ---- one look at all of it ----

async function tried(ctx: GoalsCtx, goalId: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    noteOnce(ctx, goalId, "error", "Vyre could not finish the goal's move to a folder of its own yet. It tries again within a minute.");
    ctx.log?.warn("goals: a move to its own folder did not finish", { goalId, code: codeOf(e) });
  }
}
/** One owner and one folder. Answers whether goals moved out, because then the others in it are asked something else. */
async function settle(ctx: GoalsCtx, folderId: string, owner: string): Promise<boolean> {
  let moved = false;
  const row = askFor(ctx, folderId, owner);
  if (row?.state === "move") {
    const { movers: agreed } = JSON.parse(row.shown) as Shown;
    for (const id of agreed) {
      // looked up each time: when another owner moved out meanwhile, the goal that made the folder keeps it
      if (!inFolder(ctx, folderId, owner).movers.some((g) => g.id === id)) continue;
      const of = (): Move => movesOf(ctx).find((x) => x.goalId === id)!;
      await tried(ctx, id, () => make(ctx, of()));
      const made = of();
      const { toId } = made;
      if (toId !== undefined) await tried(ctx, id, () => finish(ctx, { ...made, toId }));
    }
    if (inFolder(ctx, folderId, owner).movers.some((g) => agreed.includes(g.id))) return false;
    ctx.db.run("DELETE FROM goals_folder_ask WHERE folder_id = ? AND owner = ? AND state = 'move'", folderId, owner);
    moved = true;
  }
  const { movers, others } = inFolder(ctx, folderId, owner);
  if (movers.length > 0) {
    await ask(ctx, folderId, owner, movers, others);
    return moved;
  }
  const left = askFor(ctx, folderId, owner);
  if (!left) return moved;
  if (left.state === "ask") await withdraw(ctx, left.taskId);
  ctx.db.run("DELETE FROM goals_folder_ask WHERE ask_id = ? AND state <> 'move'", left.askId);
  return moved;
}
async function look(ctx: GoalsCtx): Promise<boolean> {
  let moved = false;
  for (const m of movesOf(ctx)) {
    const { toId } = m;
    if (toId !== undefined) await tried(ctx, m.goalId, () => finish(ctx, { ...m, toId }));
  }
  const pairs = new Map<string, [string, string]>();
  const add = (folderId: string, owner: string): unknown => pairs.set(`${folderId} ${owner}`, [folderId, owner]);
  for (const a of asksOf(ctx)) add(a.folderId, a.owner);
  for (const m of movesOf(ctx)) {
    const g = m.toId === undefined ? getGoal(ctx.db, m.goalId) : undefined;
    if (g?.folderId === m.folderId) add(m.folderId, g.owner);
  }
  for (const [folderId, owner] of pairs.values()) {
    try {
      if (await settle(ctx, folderId, owner)) moved = true;
    } catch (e) {
      ctx.log?.warn("goals: the question about a shared folder waits for the next look", { folderId, code: codeOf(e) });
    }
  }
  return moved;
}

/** One look at a time in each company: a press during one is seen by the next, which follows at once. */
const looking = new Map<string, { again: boolean; done: Promise<void> }>();
export function separateFolders(ctx: GoalsCtx): Promise<void> {
  const now = looking.get(ctx.space);
  if (now) {
    now.again = true;
    return now.done;
  }
  const mine = { again: false, done: Promise.resolve() };
  looking.set(ctx.space, mine);
  mine.done = (async () => {
    try {
      do {
        mine.again = false;
        if (await look(ctx)) mine.again = true;
      } while (mine.again);
    } finally {
      looking.delete(ctx.space);
    }
  })();
  return mine.done;
}
