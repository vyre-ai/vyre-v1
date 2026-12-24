// Who changed a published page, which model wrote it, when, and what changed. Kept with the artifact itself, because the files it is served from are written by the server, not by the writer.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { modelName } from "../../../lib/model-names.ts";

export const HISTORY_MAX = 200;
export const NOTE_MAX = 200;

interface Kept {
  n: number;
  by: string;
  at: number;
  model?: string;
  note?: string;
}
export interface PageVersion extends Kept {
  byName?: string;
}

/** The model running the asking agent's turn, as the engine says it. Nothing when a person publishes, or it cannot be read: a version then says who, and no more. */
export async function writerModel(ctx: Ctx): Promise<string | undefined> {
  if (ctx.principal.kind !== "agent" || !ctx.thread) return undefined;
  try {
    const live = (await ctx.call("engine.live_turns", { threadId: ctx.thread })) as {
      turns?: { agentId?: string; model?: string }[];
    };
    return live.turns?.find((t) => t.agentId === ctx.principal.id)?.model;
  } catch {
    return undefined; // the publish is what matters; the version is kept without a model
  }
}

const listOf = (settings: Record<string, unknown>): Kept[] => (Array.isArray(settings["history"]) ? (settings["history"] as Kept[]) : []);

/** One more version in the artifact's settings. A note is the writer's own words: one line, cut short, and only ever shown as text. */
export function addVersion(settings: Record<string, unknown>, v: { by: string; at: number; model?: string | undefined; note?: string | undefined }): void {
  const before = listOf(settings);
  const note = v.note?.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  const next: Kept = { n: (before.at(-1)?.n ?? 0) + 1, by: v.by, at: v.at, ...(v.model ? { model: v.model } : {}), ...(note ? { note } : {}) };
  settings["history"] = [...before, next].slice(-HISTORY_MAX);
}

async function names(ctx: Ctx, ids: ReadonlySet<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  /** A name this person may not read stays unnamed: the version still shows. */
  const read = (task: () => Promise<void>): Promise<void> => task().catch(() => undefined); // standard-ok: an unnamed writer is a fine answer
  await Promise.all(
    [...ids]
      .filter((id) => id.startsWith("agt_"))
      .map((id) =>
        read(async () => {
          const got = (await ctx.call("agents.get", { agentId: id })) as { agent?: { name?: string } };
          if (got.agent?.name) out.set(id, got.agent.name);
        }),
      ),
  );
  if ([...ids].some((id) => id.startsWith("usr_")))
    await read(async () => {
      const got = (await ctx.call("members.list", { limit: 200 })) as { people?: { id: string; name: string }[] };
      for (const p of got.people ?? []) if (ids.has(p.id)) out.set(p.id, p.name);
    });
  return out;
}

/** Newest first, with each writer's name and the model's own name. */
export async function historyOf(ctx: Ctx, settings: Record<string, unknown>): Promise<PageVersion[]> {
  const list = [...listOf(settings)].reverse();
  const who = await names(ctx, new Set(list.map((v) => v.by)));
  return list.map((v) => ({
    ...v,
    ...(v.model ? { model: modelName(v.model) } : {}),
    ...(who.has(v.by) ? { byName: who.get(v.by) as string } : {}),
  }));
}
