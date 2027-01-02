// A project's own folder says who can open what is in it, with the way to close it. Any other folder says nothing.
import { esc } from "../esc.ts";
import { FILES_LIMIT, filesSentence, type FilesOpen } from "../files-open.ts";
import type { SurfaceCtx } from "../surface.ts";
import { why } from "../why.ts";

export interface WhoOpens {
  html(folderId: string): string;
  /** The answer for this folder is in, also when it is "nothing to say". */
  known(folderId: string): boolean;
  /** Read it for the folder that was opened; it is drawn when it arrives. */
  read(folderId: string): void;
  limit(): Promise<void>;
}

export function createWhoOpens(o: { ctx(): SurfaceCtx; draw(): void; say(text: string): void }): WhoOpens {
  let at = "";
  let open: FilesOpen | null = null;
  let closing = false;
  let read = "";
  return {
    known: (id) => id === read,
    html: (id) => (id === at && open ? `<span class="fwho">${esc(filesSentence(open))}${open.mayLimit ? ` <button class="lk" data-a="limit"${closing ? " disabled" : ""}>${esc(FILES_LIMIT)}</button>` : ""}</span>` : ""),
    read(id) {
      if (id !== at) {
        open = null;
        read = "";
      }
      at = id;
      void o.ctx().data.get("files.place.open", { folderId: id }).then(
        (r) => {
          if (id !== at) return;
          open = (r as FilesOpen | null) ?? null;
          read = id;
          o.draw();
        },
        () => {
          // not known: the line says nothing false
          if (id !== at) return;
          read = id;
          o.draw();
        },
      );
    },
    async limit() {
      const was = open;
      if (!was?.mayLimit || closing) return;
      closing = true;
      o.draw();
      try {
        await o.ctx().data.act("files.place.limit", { recordId: was.recordId });
        if (open === was) open = { ...was, limited: true, mayLimit: false };
      } catch (e) {
        o.say(why(e));
      }
      closing = false;
      o.draw();
    },
  };
}
