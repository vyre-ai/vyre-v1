// The built-in stream session.turns: the agent turns being written in one chat, from the frames that already travel over the open sync socket (the app's TurnStreams). No new socket and no ticket.
// ctx.data.stream("session.turns", { thread }, { frame, state }) gives, per turn, in order:
//   { type: "start", turnId, agentId }
//   { type: "text",  turnId, text, delta }            text is everything written so far in plain words; delta is what is new (a word or a few), "" when the text was replaced
//   { type: "step",  turnId, steps: [{ id, name, state: "live" | "done" | "failed", detail? }] }
//   { type: "end",   turnId, messageId }              messageId is the saved chat message, or null when the turn made none
// What the model is thinking is never passed on.
import type { StreamHandle, StreamHandlers } from "../surface.ts";

interface BlockLike {
  kind: string;
  inline?: InlineLike[];
  items?: InlineLike[][];
  text?: string;
}
type InlineLike = { t: string; v?: string; c?: InlineLike[] };

/** What the live provider needs of the app's turn registry (TurnStreams has all of it). */
export interface TurnsSource {
  turnsOf(threadId: string): readonly TurnLike[];
  activityOf(
    rowId: string,
  ): { get(): { steps: readonly StepLike[]; version: number }; subscribe(l: () => void): () => void } | undefined;
  subscribe(listener: () => void): () => void;
}
export interface TurnLike {
  turnId: string;
  agentId: string;
  state: "writing" | "ended";
  messageId?: string | null;
  store: { getSnapshot(): { blocks: readonly unknown[]; done: boolean }; subscribe(l: () => void): () => void };
}
export interface StepLike {
  id: string;
  name: string;
  state: "live" | "done" | "failed";
  detail?: string;
}

const inlineText = (xs: readonly InlineLike[] | undefined): string =>
  (xs ?? []).map((x) => (x.t === "br" ? "\n" : (x.v ?? inlineText(x.c)))).join("");

/** The words of a streamed message, without markup. */
export function plainOf(blocks: readonly unknown[]): string {
  const out: string[] = [];
  for (const b of blocks as BlockLike[]) {
    if (b.items) out.push(b.items.map((i) => `- ${inlineText(i)}`).join("\n"));
    else if (b.inline) out.push(inlineText(b.inline));
    else if (b.kind === "code" && b.text !== undefined) out.push(b.text);
  }
  return out.join("\n\n");
}

export function openTurnsStream(src: TurnsSource | undefined, thread: string, on: StreamHandlers): StreamHandle {
  if (!src) {
    on.state("unavailable");
    return { send() {}, close() {} };
  }
  interface Tracked {
    text: string;
    stepsVersion: number;
    ended: boolean;
    off: (() => void)[];
  }
  const tracked = new Map<string, Tracked>();
  let closed = false;

  const text = (t: TurnLike, tr: Tracked): void => {
    if (tr.ended) return;
    const now = plainOf(t.store.getSnapshot().blocks);
    if (now === tr.text) return;
    const delta = now.startsWith(tr.text) ? now.slice(tr.text.length) : "";
    tr.text = now;
    on.frame({ type: "text", turnId: t.turnId, text: now, delta });
  };
  const steps = (t: TurnLike, tr: Tracked): void => {
    const a = src.activityOf(`turn:${t.turnId}`)?.get();
    if (!a || a.version === tr.stepsVersion) return;
    const first = tr.stepsVersion === -1;
    tr.stepsVersion = a.version;
    if (first && a.steps.length === 0) return;
    on.frame({
      type: "step",
      turnId: t.turnId,
      steps: a.steps.map((s) => ({
        id: s.id,
        name: s.name,
        state: s.state,
        ...(s.detail ? { detail: s.detail } : {}),
      })),
    });
  };
  const end = (turnId: string, tr: Tracked, messageId: string | null): void => {
    tr.ended = true;
    on.frame({ type: "end", turnId, messageId });
    for (const o of tr.off.splice(0)) o();
  };
  const sync = (): void => {
    if (closed) return;
    const here = src.turnsOf(thread);
    for (const t of here) {
      let tr = tracked.get(t.turnId);
      // once ended, nothing more of it is told: a word still being typed out would look like a new answer that never ends
      if (tr?.ended) continue;
      if (!tr) {
        const fresh: Tracked = { text: "", stepsVersion: -1, ended: false, off: [] };
        tr = fresh;
        tracked.set(t.turnId, fresh);
        on.frame({ type: "start", turnId: t.turnId, agentId: t.agentId });
        fresh.off.push(t.store.subscribe(() => text(t, fresh)));
        const act = src.activityOf(`turn:${t.turnId}`);
        if (act) fresh.off.push(act.subscribe(() => steps(t, fresh)));
      }
      text(t, tr);
      steps(t, tr);
      if (t.state === "ended") end(t.turnId, tr, t.messageId ?? null);
    }
    // a turn the registry dropped with no end (a lost link, a long silence) is over too
    for (const [id, tr] of tracked) if (!tr.ended && !here.some((t) => t.turnId === id)) end(id, tr, null);
  };
  on.state("open");
  const off = src.subscribe(sync);
  sync();
  return {
    send() {},
    close() {
      if (closed) return;
      closed = true;
      off();
      for (const tr of tracked.values()) for (const o of tr.off.splice(0)) o();
      on.state("closed");
    },
  };
}

/** A recorded turn for the sample provider: the same frames a live turn gives, a few words at a time. */
export function recordedTurn(
  agentId = "mira",
  words = "Version 3 is ready. A first send of something new needs your OK.",
): unknown[] {
  const turnId = "turn_sample";
  const frames: unknown[] = [{ type: "start", turnId, agentId }];
  frames.push({ type: "step", turnId, steps: [{ id: "s1", name: "Reading the test emails", state: "live" }] });
  let text = "";
  for (const w of words.split(" ")) {
    const delta = text ? ` ${w}` : w;
    text += delta;
    frames.push({ type: "text", turnId, text, delta });
  }
  frames.push({ type: "step", turnId, steps: [{ id: "s1", name: "Reading the test emails", state: "done" }] });
  frames.push({ type: "end", turnId, messageId: "msg_sample" });
  return frames;
}
