// One streaming message as a store: deltas in, a snapshot of its blocks out, one change notification per frame. The pieces are the coalescer (many deltas, one append per frame) and the
// incremental markdown (only the open block is parsed again). React reads it with useSyncExternalStore (useStream), so a change is committed in the same task as the frame that carried it.
import { createCoalescer, frameScheduler } from "./coalesce.ts";
import type { CoalescerStats, FrameScheduler } from "./coalesce.ts";
import { createIncrementalMarkdown } from "./markdown.ts";
import { createToolFilter } from "./plain-tools.ts";
import type { Block, MarkdownStats } from "./markdown.ts";

export interface StreamSnapshot {
  /** Final blocks first, then the open ones. The final ones keep their identity from one snapshot to the next. */
  blocks: readonly Block[];
  /** The words so far as they were written, markup and all. */
  source: string;
  closedCount: number;
  /** The message is complete: no caret, nothing open. */
  done: boolean;
  /** Counts snapshots; changes once per notification. */
  version: number;
}

export interface StreamStats {
  deltas: number;
  /** Appends handed to the document: at most one per frame. */
  appends: number;
  /** Notifications sent to readers: equal to appends, plus one for end and one for reset. */
  notifications: number;
  coalescer: Readonly<CoalescerStats>;
  markdown: Readonly<MarkdownStats>;
}

export interface StreamStore {
  /** A delta of the message (any size). Shown on the next frame. */
  push(delta: string): void;
  /** The message is complete. What is waiting is shown now and the last block becomes final. */
  end(): void;
  /** Start a new message in the same store. */
  reset(): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): StreamSnapshot;
  stats(): StreamStats;
}

export function createStreamStore(scheduler: FrameScheduler = frameScheduler): StreamStore {
  const md = createIncrementalMarkdown();
  // a tool's own name (mcp__server__tool) reads in plain words as it is drawn, never flashing raw
  const tools = createToolFilter();
  const listeners = new Set<() => void>();
  let version = 0;
  let source = "";
  let done = false;
  let appends = 0;
  let notifications = 0;
  let snapshot: StreamSnapshot = { blocks: [], source: "", closedCount: 0, done: false, version: 0 };

  function publish(): void {
    const view = md.view();
    snapshot = { blocks: view.blocks, source, closedCount: view.closedCount, done, version: ++version };
    notifications++;
    for (const l of [...listeners]) l();
  }

  const coalescer = createCoalescer((text) => {
    appends++;
    md.append(text);
    source += text;
    publish();
  }, scheduler);

  return {
    push(delta) {
      if (done) return;
      const safe = tools.push(delta);
      if (safe !== "") coalescer.push(safe);
    },
    end() {
      if (done) return;
      const rest = tools.flush();
      if (rest !== "") coalescer.push(rest);
      coalescer.flush();
      md.finish();
      done = true;
      publish();
    },
    reset() {
      tools.flush();
      coalescer.cancel();
      md.reset();
      source = "";
      done = false;
      publish();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    stats: () => ({
      deltas: coalescer.stats.deltas,
      appends,
      notifications,
      coalescer: { ...coalescer.stats },
      markdown: { ...md.stats },
    }),
  };
}
