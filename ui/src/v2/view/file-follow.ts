// Follows one thing asked about a file: watches for a version the agent saves and for what it says, and redraws in place so the reader keeps their spot.
import type { FileScope } from "./file-types.ts";
import { answerOf, changedBy, remember, type Answer, type Work } from "./file-work.ts";
import type { Version, ViewFile } from "./types.ts";

interface Page {
  draw(): void;
  gone(): boolean;
  /** the versions as told to the person looking */
  told(vers: Version[]): Version[];
  /** takes the newest text of the file in place of what is drawn */
  swap(file: ViewFile): void;
}

export interface Follower {
  begin(work: Work): void;
  /** the person has seen it (Keep, Close), or took it back */
  clear(): void;
  /** reads the file again, when its text changed under the page */
  reload(): Promise<void>;
  stop(): void;
}

export function follower(k: FileScope, io: Page): Follower {
  let offs: (() => void)[] = [];
  const stop = (): void => {
    offs.forEach((off) => off());
    offs = [];
  };
  const reload = async (): Promise<void> => {
    const { ctx, f, s } = k;
    if (!f || !s) return;
    const file = (await ctx.data.get("file.get", { id: f.id }).catch(() => null)) as ViewFile | null; // standard-ok: what is drawn stays when the read fails
    if (io.gone() || k.s !== s || !file) return;
    io.swap(file);
    io.draw();
  };
  const begin = (work: Work): void => {
    const { ctx, f, s } = k;
    if (!f || !s) return;
    stop();
    const S = s;
    S.work = { work, changed: null, said: {} };
    remember(f.id, work);
    const mine = (): boolean => !io.gone() && k.s === S && S.work?.work === work;
    offs.push(
      ctx.data.watch("file.versions", { id: f.id }, (got) => {
        const vers = got as Version[] | null;
        if (!mine() || !vers?.length) return;
        const hit = changedBy(work, vers);
        if (!hit || hit.n === S.work!.changed?.n) return;
        S.work!.changed = hit;
        S.vers = io.told(vers);
        S.reveal = ".chg .at"; // the page goes to where the agent worked
        void reload();
      }),
      ctx.data.watch("file.answer", { thread: work.thread, seq: work.seq }, (got) => {
        const said = (got ?? {}) as Answer;
        if (!mine() || (said.answer === S.work!.said.answer && said.failed === S.work!.said.failed)) return;
        S.work!.said = said;
        io.draw();
      }),
    );
    io.draw();
  };
  const clear = (): void => {
    const { f, s } = k;
    stop();
    if (!f || !s) return;
    remember(f.id, null);
    s.work = null;
    io.draw();
  };
  return { begin, clear, reload, stop };
}
