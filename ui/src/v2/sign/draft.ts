// What a person is about to send, and the send itself. It lives beside the sheet, not in it: closing the window keeps every word, and a send still on its way finishes.
import type { SurfaceCtx } from "../surface.ts";
import { spaceLinkOrigin } from "../../link-origin.ts";
import { blankSigner, isPlainHold, problemsOf, sendInput, sentOf } from "./model.ts";
import type { Envelope, SignerDraft, SignProblem } from "./model.ts";

export type Sent = NonNullable<ReturnType<typeof sentOf>>;
export const DAYS = 30;
const MAX_DAYS = 90;
const FAILED = "That did not go through. Try again.";

export interface Draft {
  rows: SignerDraft[];
  message: string;
  days: string;
  oneByOne: boolean;
  busy: boolean;
  problems: SignProblem[];
  daysProblem: string;
  error: string;
  /** The copy is missing its letterhead: the person chooses. */
  held: boolean;
  sent: Sent | null;
  /** The last try: the same words go again under the same key, changed words are a new request. */
  last: { words: string; key: string } | null;
}

export const freshDraft = (rows: SignerDraft[] = [blankSigner()]): Draft => ({
  rows, message: "", days: String(DAYS), oneByOne: true, busy: false, problems: [], daysProblem: "", error: "", held: false, sent: null, last: null,
});

/** Send again: the same people in the same order. */
export const draftFrom = (e: Envelope): Draft => {
  const people = [...e.signers].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.index - b.index);
  const d = freshDraft(people.length > 0 ? people.map((s) => blankSigner(s.name, s.email ?? "")) : undefined);
  d.oneByOne = people.length < 2 || new Set(people.map((s) => s.order)).size > 1;
  return d;
};

/** The sentence a failure carries, as the Space wrote it. */
export const sentenceOf = (e: unknown): string => {
  const s = (e as { sentence?: unknown } | null)?.sentence;
  return typeof s === "string" && s !== "" ? s : FAILED;
};

/** The address in front of a link the Space gave as a path only. The desktop app's own address opens nowhere else, so it is never used. */
export const linkOrigin = (): string => {
  const set = spaceLinkOrigin();
  if (set) return set;
  const l = globalThis.location;
  return l && /^https?:$/.test(l.protocol) && l.hostname !== "tauri.localhost" ? l.origin : "";
};

export async function sendDraft(ctx: SurfaceCtx, of: { fileId: string; recordId?: string }, d: Draft, plainOk: boolean, changed: () => void): Promise<void> {
  if (d.busy) return;
  const days = Number(d.days);
  d.problems = problemsOf(d.rows);
  d.daysProblem = d.days.trim() !== "" && Number.isInteger(days) && days >= 1 && days <= MAX_DAYS ? "" : `A link can last from 1 to ${MAX_DAYS} days.`;
  d.error = "";
  d.held = false;
  if (d.problems.length > 0 || d.daysProblem) return changed();
  const input = sendInput(of.fileId, of.recordId, d.rows, d.message, "", d.oneByOne, false, days);
  const words = JSON.stringify(input);
  if (d.last?.words !== words) d.last = { words, key: `sign-${crypto.randomUUID()}` };
  d.busy = true;
  changed();
  try {
    const out = await ctx.data.act("sign.send", sendInput(of.fileId, of.recordId, d.rows, d.message, d.last.key, d.oneByOne, plainOk, days));
    d.sent = sentOf(out, linkOrigin());
    if (!d.sent) d.error = FAILED;
  } catch (e) {
    d.error = sentenceOf(e);
    d.held = isPlainHold(d.error);
  }
  d.busy = false;
  changed();
}
