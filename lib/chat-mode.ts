// How much the agents of a chat may do alone, read from the chat and everything above it. One place, asked by the chat module (what a person sees) and by the door (what an act may do).

/** The Space's switch "Agents may work without asking" (manifests/gate.ts). Off, no chat stands on Never ask. */
export const WORK_WITHOUT_ASKING = "gate.work_without_asking";

export type ChatMode = "ask" | "auto" | "plan" | "never";
/** Plan mode changes nothing. These go on without a question in the other modes, so the door refuses them by name in Plan. */
export const NOT_IN_PLAN: ReadonlySet<string> = new Set([
  "records.comments.add",
  "memory.remember",
  "memory.propose_fact",
  "memory.forget",
  "memory.facts.remove",
  "memory.hearts.learn",
  "memory.undo",
  "memory.restore",
  "memory.restore_version",
  "memory.profile.add",
  "memory.profile.move",
  "memory.profile.suggest",
  "memory.fact.accept",
  "memory.fact.correct",
  "memory.fact.reject",
  "memory.page.put",
  "memory.page.delete",
  "memory.page.restore_version",
  "memory.page.set_visibility",
  "memory.place.archive",
  "memory.erase",
  "memory.notes.erase",
  "memory.promote",
  "memory.promotion.approve",
  "memory.promotion.reject",
  "memory.promotion.undo",
  "memory.question.resolve",
  "memory.chat_learning.set",
  "memory.corrections.record",
  "memory.key.set",
  "memory.layout.save",
  "memory.graph_export",
]);
/** What a chat row keeps: the code of its mode, and for Never ask the person whose own press turned it on. */
export interface ModeRow {
  modePlan?: unknown;
  neverBy?: unknown;
}

/** 0 or null is ask, 1 is plan (an older client reads the column as a checkbox and still sees plan mode), 2 is auto, 3 is never. */
export const modeOfCode = (v: unknown): ChatMode => {
  const n = Number(v);
  return n === 1 ? "plan" : n === 2 ? "auto" : n === 3 ? "never" : "ask";
};
export const codeOfMode = (m: ChatMode): number => (m === "plan" ? 1 : m === "auto" ? 2 : m === "never" ? 3 : 0);

/**
 * The mode of a chat, from its own row and the rows above it: never looser than any of them. Never ask stands only when the whole chain has it from one and the same person, and, when `person` is
 * given, only for that person: nobody gives away somebody else's yes. Where it does not stand it reads as Auto. A row that could not be found (undefined) also ends it.
 */
export function chainMode(chain: ReadonlyArray<ModeRow | undefined>, person?: string): { mode: ChatMode; neverBy?: string } {
  const rows = chain.filter((r) => r !== undefined);
  const modes = rows.map((r) => modeOfCode(r.modePlan));
  if (modes.includes("plan")) return { mode: "plan" };
  if (modes.length === 0 || modes.includes("ask")) return { mode: "ask" };
  const by = rows[0]!.neverBy;
  const stands =
    rows.length === chain.length &&
    modes.every((m) => m === "never") &&
    typeof by === "string" &&
    by.startsWith("usr_") &&
    rows.every((r) => r.neverBy === by) &&
    (person === undefined || person === by);
  return stands ? { mode: "never", neverBy: by } : { mode: "auto" };
}

/** A chat's own row and the chats its level also depends on: the one above it, and the one its work was made in. */
export interface LevelRow extends ModeRow {
  above: ReadonlyArray<string | null | undefined>;
}
/** Work is handed on from chat to chat, so the line can be long. A line longer than this was not read to its end, and that ends Never ask. */
const MOST = 64;

/** Every chat the level of this one depends on, itself first, for chainMode. A chat that is not there is undefined. */
export function levelChain<R extends LevelRow>(id: string, read: (id: string) => R | undefined): Array<R | undefined> {
  const ids = [id];
  const rows: Array<R | undefined> = [];
  for (let i = 0; i < ids.length; i++) {
    if (i === MOST) return [...rows, undefined];
    const row = read(ids[i]!);
    rows.push(row);
    for (const up of row?.above ?? []) if (up && !ids.includes(up)) ids.push(up);
  }
  return rows;
}
