// Which facts the replies of a chat saved, and one taken back. The computer's chat and the phone's both read them here; each draws its own mark.
import type { SurfaceData } from "../surface.ts";
import type { KeptFact } from "./queries.ts";

export interface Span { from: number; to: number }
/** What each message saved, by its id. */
export type Kept = Record<string, KeptFact[]>;
/** A reply that saved something while it was written, or Vyre's line about one fact in a chat other people share. */
interface Row { id?: string; saved?: Span; noted?: KeptFact }

const SAVES = /(^|[._])memory[._]remember$/;
/** Memory writes the fact inside the step; the clocks of the step and the fact are read a moment apart. */
const SLACK = 2000;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** When the reply's steps saved something: from the first such step to the end of the reply. */
export function savedDuring(row: { createdAt: number; blocks?: readonly { type: string; data?: unknown }[] }): Span | null {
  const calls = (row.blocks ?? []).filter((b) => b.type === "tool_call").map((b) => obj(b.data));
  const at = calls.filter((c) => SAVES.test(String(c["name"]))).map((c) => c["at"]).filter((x): x is number => typeof x === "number");
  return at.length ? { from: Math.min(...at) - SLACK, to: row.createdAt + SLACK } : null;
}

/** The fact a line of Vyre's own names, in a chat other people share. An open question is not one: it waits for an answer. */
export function notedIn(row: { createdAt: number; blocks?: readonly { type: string; data?: unknown }[] }): KeptFact | null {
  const card = (row.blocks ?? []).filter((b) => b.type === "link_card").map((b) => obj(b.data)).find((d) => d["style"] === "noted" && obj(d["target"])["type"] === "fact");
  const id = str(obj(card?.["target"])["id"]);
  return id ? { id, text: str(card?.["title"]), at: row.createdAt } : null;
}

/** The facts of one reply. A fact that names another chat was saved there, however close in time. */
export const factsIn = (span: Span, thread: string, facts: readonly KeptFact[]): KeptFact[] =>
  facts.filter((f) => f.at >= span.from && f.at <= span.to && (!f.thread || f.thread === thread));

/** Fills in what the messages saved, once each, and says whether there is something new to draw. A line brings its fact along; a reply's are read, and only the person's own come back, so nobody else sees that mark. A fact with a line of its own is not marked a second time. A failed read is tried again with the next one. */
export async function fillKept(data: SurfaceData, kept: Kept, thread: string, messages: readonly unknown[]): Promise<boolean> {
  const rows = messages as readonly Row[];
  for (const m of rows) if (m.id && m.noted) kept[m.id] ??= [{ ...m.noted }];
  const fresh = rows.flatMap((m) => (m.id && m.saved && !kept[m.id] ? [{ id: m.id, saved: m.saved }] : []));
  if (!fresh.length) return false;
  for (const m of fresh) kept[m.id] = [];
  try {
    const facts = (await data.get("room.kept", {})) as KeptFact[];
    const lined = new Set(rows.flatMap((m) => (m.noted ? [m.noted.id] : [])));
    for (const m of fresh) kept[m.id] = factsIn(m.saved, thread, facts).filter((f) => !lined.has(f.id));
    return fresh.some((m) => kept[m.id]!.length > 0);
  } catch {
    for (const m of fresh) delete kept[m.id];
    return false;
  }
}

/** Takes one fact back out of memory; it stays in the opened list as removed, so the press is seen. Answers what went wrong in a sentence, or nothing. */
export async function takeBack(data: SurfaceData, kept: Kept, id: string): Promise<string> {
  const fact = Object.values(kept).flat().find((f) => f.id === id);
  if (!fact || fact.gone) return "";
  fact.gone = true;
  try {
    await data.act("room.unkeep", { id });
    return "";
  } catch (e) {
    delete fact.gone;
    return str((e as { code?: unknown } | null)?.code).startsWith("permission.") ? "Only the person who said this can take it out of memory." : "That could not be taken out of memory. Try again.";
  }
}
