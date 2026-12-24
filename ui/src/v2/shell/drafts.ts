// Goals nobody has started yet: those this person may start are questions that wait for them.
import { READY, readDrafts } from "../start.ts";
import type { App } from "./app.ts";
import type { Ask } from "./types.ts";

export async function readStarts(app: App): Promise<Ask[]> {
  const ids = app.S.raw.filter((p) => p.draft).map((p) => p.id);
  const may = await readDrafts(app.ctx.data, "shell.pause", ids);
  return ids.filter((id) => may[id]).map((id) => ({ id: `start:${id}`, project: id, text: READY, action: "Start", start: id }));
}
