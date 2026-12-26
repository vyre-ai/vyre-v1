// A move opens what moves to whoever opens the place it goes to, and lets them change it if they may change what is there. So the question about one says who that is and what is in the folder, and the mark covers both:
// a file put into the folder, or somebody let into the place, while the question waits makes the yes stale (host/src/daemon/move-look.ts reads it).
import type { MoveLook } from "../../packages/contracts/src/ctx.ts";
import { visibleText } from "../../lib/visible-text.ts";
import type { GateCtx } from "./projections.ts";

type Asker = Parameters<NonNullable<GateCtx["readAs"]>>[0];
const MOVES: ReadonlySet<string> = new Set(["files.move", "files.copy", "files.restore", "files.folder.move", "folders.move"]);
/** So many names of what is in the folder are read out, the newest change first; the rest are counted. */
const NAMES = 30;

async function lookOf(ctx: GateCtx, capName: string, input: unknown, who: Asker | undefined): Promise<MoveLook | null> {
  if (!ctx.moveLook || !who) return null;
  return ctx.moveLook(who.actingFor ?? who.principal.id, who.principal.id, capName, input);
}

/** `ctx` reads as whoever asked. Null: it could not be told, so nothing may go out on it. Undefined: not a move. */
export async function moving(ctx: GateCtx, capName: string, input: unknown, who: Asker | undefined): Promise<{ lines: string[]; facts: unknown } | null | undefined> {
  if (!MOVES.has(capName)) return undefined;
  try {
    const look = await lookOf(ctx, capName, input, who);
    if (!look) return null;
    const nameOf = async (w: { kind: string; id: string }): Promise<string> => {
      if (w.id === "grp_everyone") return "everyone in the Space";
      if (w.kind === "link") return "anyone with the link";
      const got = (await ctx.call?.("access.principals.get", { principal: { kind: w.kind, id: w.id } }).catch(() => null)) as { principal?: { name?: unknown } } | null | undefined;
      const name = got?.principal?.name;
      return typeof name === "string" && name.trim() !== "" ? visibleText(name.trim(), 60) : w.kind === "person" ? "somebody you can not see" : "an agent or service you can not see";
    };
    const lines: string[] = [];
    // every one of them: a list cut short would hide the one that matters
    for (const [says, list] of [
      ["Can open and change it there", look.opensAndChanges],
      ["Can open it there", look.opens],
      ["Can only open it now, and change it there", look.changes],
      ["Can open it there on a page", look.onPages],
      ["Also shared there with", look.named],
    ] as const)
      if (list.length > 0) lines.push(`${says}: ${(await Promise.all(list.map(nameOf))).join(", ")}`);
    if (look.pages.some((p) => p.access === "public" || p.access === "password")) lines.push("It would be on a page on the web there");
    if (look.inside.length > 0) {
      const named = look.inside.flatMap((x) => (x.name === null ? [] : [visibleText(x.name, 80)]));
      const hidden = look.inside.length - named.length;
      const more = named.length - NAMES;
      lines.push(`In the folder (${look.inside.length}): ${[...named.slice(0, NAMES), ...(more > 0 ? [`${more} more`] : []), ...(hidden > 0 ? [`${hidden} you can not open here`] : [])].join(", ")}`);
    }
    const byId = <T extends { id: string }>(l: readonly T[]): T[] => [...l].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return {
      lines,
      facts: [look.opens, look.opensAndChanges, look.changes, look.onPages, look.pages, look.named].map((l) => byId<{ id: string }>(l)).concat([byId(look.inside).map((x) => ({ id: x.id, mark: x.mark }))]),
    };
  } catch {
    return null;
  }
}

/** Is a move only about who may change it, because nobody new opens it? */
export async function onlyChanges(ctx: GateCtx, capName: string, input: unknown, who: Asker): Promise<boolean> {
  const look = await lookOf(ctx, capName, input, who).catch(() => null);
  return look !== null && look.opens.length + look.opensAndChanges.length === 0 && look.changes.length > 0;
}
