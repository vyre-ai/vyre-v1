// Goals that wait for this person and not for an agent: one nobody has started yet, and one that missed its date.
import { MISSED, readMissed } from "../missed.ts";
import { READY, readDrafts, startAllows, startAllowsShort } from "../start.ts";
import type { App } from "./app.ts";
import type { Ask } from "./types.ts";

export async function readStarts(app: App): Promise<Ask[]> {
  const { data } = app.ctx;
  const ids = app.S.raw.filter((p) => p.draft).map((p) => p.id);
  const late = app.S.raw.filter((p) => p.missed).map((p) => p.id);
  const [may, missed] = await Promise.all([readDrafts(data, "shell.pause", ids), readMissed(data, "shell.pause", late)]);
  return [
    ...ids.filter((id) => may[id]).map((id): Ask => ({ id: `start:${id}`, project: id, text: READY, action: "Start", start: id, ...(may[id] && may[id].length ? { detail: startAllows(may[id]), allows: startAllowsShort(may[id]) } : {}) })),
    ...missed.map((id): Ask => ({ id: `missed:${id}`, project: id, text: MISSED, action: "New date", missed: id })),
  ];
}
