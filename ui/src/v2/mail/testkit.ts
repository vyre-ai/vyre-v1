// Shared by the mail test files: the model on the sample provider, and the text of a drawing.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel, linksOf, mailFrameDoc, MAIL_FRAME_CSP, UNDO_MS } from "./model.ts";
import type { Model } from "./model.ts";
import { sampleData } from "./sample.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import type { Msg, SendResult } from "./queries.ts";

export const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,:;?])/g, "$1").trim();

export async function open(o: { view?: string; start?: string[]; send?: (a: never) => SendResult; data?: ReturnType<typeof sampleData> } = {}) {
  const data = o.data ?? sampleData(o.send ? { send: o.send as never } : {});
  const actions: SurfaceAction[] = [], opened: SurfaceTarget[] = [];
  const clock = { t: 1_000_000 };
  const m: Model = createModel(
    { data, onAction: (a) => actions.push(a), onOpen: (t) => opened.push(t), changed: () => undefined, now: () => clock.t, later: () => undefined },
    { view: o.view ?? "mail", start: o.start ?? [] },
  );
  await m.settle();
  const press = async (a: string, d: Record<string, string> = {}): Promise<string> => { await m.press(a, d); await m.settle(); return m.html(); };
  return { m, data, actions, opened, clock, press };
}

