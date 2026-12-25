// Shared by the huddle test files: the model on the sample provider, and the text of a drawing.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import { createModel } from "./model.ts";
import type { Model } from "./model.ts";
import { sampleData } from "./sample.ts";
import type { CallKind } from "./sample.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";

export const text = (h: string): string =>
  h
    .replace(/<[^>]*>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ([.,:;?])/g, "$1")
    .trim();

export async function open(
  view = "huddle",
  o: { start?: string[]; kind?: CallKind; still?: boolean; fail?: string } = {},
) {
  const data = sampleData();
  if (o.kind) data.kind(o.kind, o.still);
  else if (o.still) data.kind({ mode: "huddle" }, true);
  if (o.fail) {
    const real = data.act;
    data.act = (async (a: string, i?: unknown) => {
      if (a === o.fail) return { ok: false };
      return real(a, i);
    }) as typeof data.act;
  }
  const actions: SurfaceAction[] = [],
    opened: SurfaceTarget[] = [];
  const timers: (() => void)[] = [];
  const m: Model = createModel(
    {
      data,
      onAction: (a) => actions.push(a),
      onOpen: (t) => opened.push(t),
      changed: () => undefined,
      later: (fn) => timers.push(fn),
    },
    { view, start: o.start },
  );
  await m.settle();
  const press = async (a: string, d: Record<string, string> = {}): Promise<string> => {
    await m.press(a, d);
    await m.settle();
    return m.html();
  };
  return { m, data, actions, opened, press, timers };
}
