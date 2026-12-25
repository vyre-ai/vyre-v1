// The one line on Home about a file an agent was asked about: the newest only, and nothing when there is none. It says what the server says, never more.
import { newestAsked } from "../view/file-work.ts";
import type { App } from "./app.ts";
import type { FileLine, FileState } from "./types.ts";

/** What Home needs from whoever draws it: the computer's shell and the phone both give this. */
export interface FileLineHost {
  ctx: Pick<App["ctx"], "now" | "data">;
  renderWall(): void;
}

export function fileLines(app: FileLineHost): { read(): FileLine | null; stop(): void } {
  let following = "";
  let line: FileLine | null = null;
  let off: (() => void) | null = null;
  const stop = (): void => {
    off?.();
    off = null;
    following = "";
    line = null;
  };
  const read = (): FileLine | null => {
    const top = newestAsked(app.ctx.now());
    const want = top ? `${top.file} ${top.work.seq}` : "";
    if (want === following) return line;
    stop();
    if (!top) return null;
    following = want;
    const { file, work } = top;
    off = app.ctx.data.watch("shell.file_work", { file, n: work.n, agentId: work.agentId, thread: work.thread, seq: work.seq }, (got) => {
      const state = (got as { state?: FileState } | null)?.state;
      if (following !== want || !state) return;
      line = { file, name: work.title, agent: work.name, state };
      app.renderWall();
    });
    return line;
  };
  return { read, stop };
}
