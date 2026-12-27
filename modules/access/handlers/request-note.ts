// The reason on an ask for access reaches people who may not open what an agent took it from. So what the agent had read is kept with the ask, and each reader is checked again every time it is shown.
import { peekShown, readPlace } from "../../../host/src/seams/answer-reads.ts";
import type { HeldRead } from "../../../host/src/seams/answer-reads.ts";
import { besidesItself } from "../../../lib/answer-closed.ts";
import { anyClosed } from "../../../lib/closed-words.ts";
import type { ClosedCtx } from "../../../lib/closed-words.ts";
import { pastOwnChat } from "../../../lib/own-project.ts";

export interface NoteCtx extends ClosedCtx {
  principal: { kind: string; id: string };
  /** The chat of the call, and where an agent from outside keeps what it reads (host/src/seams/answer-reads.ts). */
  thread?: string;
  readIn?: string;
  /** What an agent had read for the step of an automation that makes this call, for each person it was read for. */
  stepRead?: readonly { person: string; reads: readonly { type: string; id: string | null; fields?: readonly string[]; unseen?: Readonly<Record<string, readonly string[]>> }[] }[];
}
/** What was read for one person. `home`: the chat the agent worked in. */
interface NoteFrom {
  person: string;
  home?: string;
  reads: HeldRead[];
}
const UNKNOWN: HeldRead[] = [{ type: "*", id: null }];

/** What the reason was made from, to keep with the ask. Null: a person wrote it themselves. */
export function noteFrom(ctx: NoteCtx, person: string): string | null {
  const steps: NoteFrom[] = (ctx.stepRead ?? []).map((s) => ({ person: s.person, reads: [...s.reads] }));
  if (ctx.principal.kind === "person") return steps.length > 0 ? JSON.stringify(steps) : null;
  const home = readPlace(ctx);
  const own: NoteFrom =
    home === undefined
      ? { person, reads: UNKNOWN }
      : { person, home, reads: besidesItself(peekShown(home, ctx.principal.id, person), ctx.principal.id) };
  return JSON.stringify([own, ...steps]);
}

/** May this person read the reason? Only when they may open, now, everything it was made from. An agent never reads one that an agent wrote. */
export async function mayReadNote(ctx: NoteCtx, kept: string | null | undefined, reader: string): Promise<boolean> {
  if (kept === null || kept === undefined) return true;
  if (ctx.principal.kind !== "person") return false;
  for (const { person, home, reads } of JSON.parse(kept) as NoteFrom[])
    if (await anyClosed(ctx, pastOwnChat(ctx, { home, asker: person }, [reader], reads), [reader], person)) return false;
  return true;
}
