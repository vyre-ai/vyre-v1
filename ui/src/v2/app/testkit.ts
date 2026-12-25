// Shared by the app test files: the model on the sample provider, and the text of a drawing.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import type { Model } from "./model.ts";
import { findLogs, sampleData } from "./sample.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import type { Site } from "./queries.ts";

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
  view: string,
  o: { start?: string[]; id?: string; failed?: boolean; data?: ReturnType<typeof sampleData> } = {},
) {
  const data = o.data ?? sampleData();
  if (o.failed) data.fail();
  const actions: SurfaceAction[] = [],
    opened: SurfaceTarget[] = [];
  const m: Model = createModel(
    { data, onAction: (a) => actions.push(a), onOpen: (t) => opened.push(t), changed: () => undefined },
    { view, ...(o.id ? { id: o.id } : {}), start: o.start },
  );
  await m.settle();
  const press = async (a: string, d: Record<string, string> = {}): Promise<string> => {
    await m.press(a, d);
    await m.settle();
    return m.html();
  };
  return { m, data, actions, opened, press };
}
