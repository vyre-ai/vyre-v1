// A held act on its way to somebody else: the Gate chooses the names on its card again, for the new reader, before they can open it.
import type { Assignee, Task, TasksCtx } from "../projections.ts";

type Data = Record<string, unknown>;

/** Called right before the task changes hands and saved with it. A Gate that can not answer stops the handing over: the card stays where it is. */
export async function namesFor(ctx: TasksCtx, t: Task, to: Assignee | null | undefined): Promise<void> {
  const data = t.blocks?.[0]?.data as Data | undefined;
  if (t.source?.kind !== "gate" || !to || !data) return;
  // the name of what a held delete is about was read for the one it leaves: the new reader's card says that it is not known
  if ("gone" in data) {
    const { gone: _gone, ...rest } = data;
    t.blocks = t.blocks!.map((b, i) => (i === 0 ? { ...b, data: rest } : b));
  }
  if (!Array.isArray(data["rows"])) return;
  if (!ctx.call) throw new Error("the Gate can not be asked for the names on this card");
  const readers = t.followers.filter((f) => f.startsWith("usr_")).map((id) => ({ kind: "person", id }));
  const { rows } = (await ctx.call("host.hook.call.gate.card_for", { input: { taskId: t.id, to, readers } })) as { rows?: unknown[] | null };
  if (rows === undefined) return;
  const { rows: _rows, wants, ...rest } = t.blocks![0]!.data as Data;
  t.blocks = t.blocks!.map((b, i) => (i === 0 ? { ...b, data: rows === null ? rest : { ...rest, wants, rows } } : b));
}
