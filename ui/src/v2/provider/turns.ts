// The built-in stream session.turns: the agent turns being written in one chat, from the frames that already travel over the open sync socket (the app's TurnStreams). No new socket and no ticket.
// ctx.data.stream("session.turns", { thread }, { frame, state }) gives, per turn, in order:
//   { type: "start", turnId, agentId, began? }     began is when it started, on this device's clock
//   { type: "began", turnId, began }                it started earlier than this device first thought (a chat opened in the middle of it)
//   { type: "text",  turnId, text, delta }            text is everything written so far, markdown and all; delta is what is new (a word or a few), "" when the text was replaced
//   { type: "step",  turnId, steps: [{ id, name, state: "live" | "done" | "failed" | "stopped", detail?, say?, at?, ms?, more?, kind, cmd? }] }
//     say is the server's plain sentence for the step (lib/turn-steps.ts): a screen shows it as it is; cmd marks a running command that can move to the background
//   { type: "end",   turnId, messageId }              messageId is the saved chat message, or null when the turn made none
//   { type: "thinking", turnId, text, thoughts? }    thoughts is all of it, paragraph by paragraph: [{ at, text }]; text is what the AI is thinking, as far as it sends it (the newest part when it is long). The server sends it to the person whose turn
//     it is and to nobody else, and it is never saved: a reload brings it back only while the turn runs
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
  ): { get(): { steps: readonly StepLike[]; version: number; thinking?: string; thoughts?: readonly ThoughtLike[] }; subscribe(l: () => void): () => void } | undefined;
  subscribe(listener: () => void): () => void;
  /** Takes the turns being written with their words so far, and says when a piece came whose beginning this device never saw. */
  seed?(threadId: string, turns: readonly SoFar[]): void;
  onGap?(listener: (threadId: string) => void): () => void;
  /** Says when a turn was quiet for long (its chat) or the link is back (null). The listener answers true when it asks for the turns. */
  onQuiet?(listener: (threadId: string | null) => boolean): () => void;
}
/** A turn being written, with its words so far (engine.live_turns). */
export interface SoFar {
  turnId: string;
  agentId: string;
  text: string;
  elapsed?: number;
  steps?: readonly { id: string; name?: string; say: string; state: string; at?: number; ms?: number; more?: string; by?: { name: string }; cmd?: true }[];
  thoughts?: readonly ThoughtLike[];
}
export interface ThoughtLike {
  at: number;
  text: string;
}
export interface TurnLike {
  turnId: string;
  agentId: string;
  startedAt?: number;
  state: "writing" | "ended";
  messageId?: string | null;
  store: { getSnapshot(): { blocks: readonly unknown[]; source?: string; done: boolean }; subscribe(l: () => void): () => void };
}
export interface StepLike {
  id: string;
  name: string;
  state: "live" | "done" | "failed" | "waiting" | "stopped";
  by?: { name: string };
  detail?: string;
  say?: string;
  began?: number;
  ms?: number;
  more?: string;
  cmd?: true;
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

/** After this many answers without the missing words they are not asked for again: words only the asker may see are never in the answer. */
const ASKS_IN_VAIN = 3;

/** Asks for the words so far when a chat opens and whenever a piece came whose beginning is missing: after a reload, or a lost connection. Returns what to call to stop. */
function keepWhole(src: TurnsSource, thread: string, soFar: (thread: string) => Promise<readonly SoFar[]>): () => void {
  let stopped = false;
  let vain = 0;
  const ask = (counts: boolean): void => {
    void soFar(thread).then(
      (turns) => {
        if (stopped) return;
        if (turns.some((t) => t.text || t.thoughts?.length)) vain = 0;
        else if (counts) vain++;
        src.seed?.(thread, turns);
      },
      // not answered: the saved message brings the words when the turn ends
      () => void (counts && vain++),
    );
  };
  const off = src.onGap?.((th) => {
    if (th === thread && vain < ASKS_IN_VAIN) ask(true);
  });
  const offQuiet = src.onQuiet?.((th) => {
    if (th !== null && th !== thread) return false;
    ask(false);
    return true;
  });
  ask(true);
  return () => {
    stopped = true;
    off?.();
    offQuiet?.();
  };
}

export function openTurnsStream(src: TurnsSource | undefined, thread: string, on: StreamHandlers, soFar?: (thread: string) => Promise<readonly SoFar[]>): StreamHandle {
  if (!src) {
    on.state("unavailable");
    return { send() {}, close() {} };
  }
  interface Tracked {
    text: string;
    stepsVersion: number;
    thought: unknown;
    began: number | undefined;
    ended: boolean;
    off: (() => void)[];
  }
  const tracked = new Map<string, Tracked>();
  let closed = false;

  const text = (t: TurnLike, tr: Tracked): void => {
    if (tr.ended) return;
    const snap = t.store.getSnapshot();
    const now = snap.source ?? plainOf(snap.blocks);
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
    const thought = a.thoughts ?? a.thinking;
    if (a.thinking && thought !== tr.thought) {
      tr.thought = thought;
      on.frame({ type: "thinking", turnId: t.turnId, text: a.thinking, ...(a.thoughts ? { thoughts: a.thoughts } : {}) });
    }
    if (first && a.steps.length === 0) return;
    on.frame({
      type: "step",
      turnId: t.turnId,
      steps: a.steps.map((s) => ({
        id: s.id,
        name: s.name,
        state: s.state,
        ...(s.detail ? { detail: s.detail } : {}),
        kind: "tool",
        ...(s.say ? { say: s.say } : {}),
        ...(s.began !== undefined ? { at: s.began } : {}),
        ...(s.ms !== undefined ? { ms: s.ms } : {}),
        ...(s.more ? { more: s.more } : {}),
        ...(s.by ? { by: s.by } : {}),
        ...(s.cmd && s.state === "live" ? { cmd: true } : {}),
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
        const fresh: Tracked = { text: "", stepsVersion: -1, thought: "", began: t.startedAt, ended: false, off: [] };
        tr = fresh;
        tracked.set(t.turnId, fresh);
        on.frame({ type: "start", turnId: t.turnId, agentId: t.agentId, ...(t.startedAt !== undefined ? { began: t.startedAt } : {}) });
        fresh.off.push(t.store.subscribe(() => text(t, fresh)));
        const act = src.activityOf(`turn:${t.turnId}`);
        if (act) fresh.off.push(act.subscribe(() => steps(t, fresh)));
      }
      if (t.startedAt !== tr.began) {
        tr.began = t.startedAt;
        on.frame({ type: "began", turnId: t.turnId, began: t.startedAt });
      }
      text(t, tr);
      steps(t, tr);
      // the server says a turn ended before it says which message it saved: until it does, the turn is still told, or the words would go before the message is there (a turn whose message is never named is dropped by the registry)
      if (t.state === "ended" && t.messageId !== undefined) end(t.turnId, tr, t.messageId);
    }
    // a turn the registry dropped with no end (a lost link, a long silence) is over too; when it comes back it is told from its start
    for (const [id, tr] of tracked)
      if (!tr.ended && !here.some((t) => t.turnId === id)) {
        end(id, tr, null);
        tracked.delete(id);
      }
  };
  on.state("open");
  const off = src.subscribe(sync);
  sync();
  const letBe = soFar && src.seed && thread ? keepWhole(src, thread, soFar) : undefined;
  return {
    send() {},
    close() {
      if (closed) return;
      closed = true;
      off();
      letBe?.();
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
  frames.push({ type: "step", turnId, steps: [{ id: "s1", name: "mail_thread_get", say: "Reading an email conversation", state: "live" }] });
  let text = "";
  for (const w of words.split(" ")) {
    const delta = text ? ` ${w}` : w;
    text += delta;
    frames.push({ type: "text", turnId, text, delta });
  }
  frames.push({ type: "step", turnId, steps: [{ id: "s1", name: "mail_thread_get", say: "Read an email conversation", state: "done" }] });
  frames.push({ type: "end", turnId, messageId: "msg_sample" });
  return frames;
}
