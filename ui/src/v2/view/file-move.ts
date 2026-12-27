// "Move it somewhere else" on the file page: the folders Files offers, and the folders inside them, listed where it was pressed. A move says where the file went, with Undo.
import { esc } from "../esc.ts";
import { COMPANY_ID, isDatabase, loadFront, loadName } from "../files/place.ts";
import type { SurfaceCtx, SurfaceData } from "../surface.ts";
import type { FState } from "./file-types.ts";
import type { ViewFile } from "./types.ts";

export interface Folder {
  id: string;
  name: string;
  /** The name with the folders above it, as the list says it: "Website / Contracts". */
  label?: string;
}

/** The list under the file's head. `null` is still being read. */
export function moveChoices(list: readonly Folder[] | null): string {
  const rows = !list
    ? `<p class="grey">Looking for your folders.</p>`
    : list.map((f) => `<button class="co" data-a="moveto" data-id="${esc(f.id)}" data-name="${esc(f.name)}"><span class="cl">${esc(f.label ?? f.name)}</span></button>`).join("") || `<p class="grey">There is no other folder yet.</p>`;
  return `<div class="ch rise" aria-label="Move to"><p class="grey">Move to</p>${rows}</div>`;
}

const why = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work.");

// Far enough for a folder in a folder in a project; a list longer than this is not one anybody reads.
const DEEP = 3;
const READS = 80;

interface Inner {
  folders?: { folderId: string; name: string; folderCount: number }[];
}
interface Branch extends Folder {
  has: boolean;
  under: Branch[];
}

export async function foldersFor(ctx: SurfaceCtx, inside: string): Promise<Folder[]> {
  const front = await loadFront(ctx.data);
  const branch = (id: string, name: string, has: boolean, above?: string): Branch => ({ id, name, label: above ? `${above} / ${name}` : name, has, under: [] });
  const top = front.folders.filter((f) => f.kind === "folder" && f.id !== COMPANY_ID && !isDatabase(f.id) && !f.id.includes("|")).map((f) => branch(f.id, f.name, f.folders !== 0));
  let level = top;
  let left = READS;
  for (let depth = 0; depth < DEEP && level.length && left > 0; depth++) {
    const open = level.filter((n) => n.has).slice(0, left);
    left -= open.length;
    await Promise.all(
      open.map(async (n) => {
        try {
          const r = (await ctx.data.get("files.place.folder", { folderId: n.id })) as Inner;
          n.under = (r.folders ?? []).map((f) => branch(f.folderId, f.name, f.folderCount > 0, n.label));
        } catch { // standard-ok: the folder itself is still offered
        }
      }),
    );
    level = open.flatMap((n) => n.under);
  }
  const flat = (list: readonly Branch[]): Folder[] => list.flatMap((n) => [...(n.id === inside ? [] : [{ id: n.id, name: n.name, label: n.label as string }]), ...flat(n.under)]);
  return flat(top);
}

/** Press Move to list the folders, again (or Escape) to close the list, and a folder to move the file there. */
export function bindMove(
  root: HTMLElement,
  o: { ctx(): SurfaceCtx; file(): ViewFile | null; state(): FState | null; draw(): void; say(text: string, back?: () => Promise<string>): void },
  signal: AbortSignal,
): void {
  const draw = (): void => {
    o.draw();
    root.querySelector<HTMLElement>(".fa [data-a=moveask]")?.focus({ preventScroll: true });
  };
  const close = (s: FState): void => {
    s.popen = false;
    s.moveto = undefined;
    draw();
  };
  root.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      const a = b?.dataset["a"];
      const s = o.state();
      const file = o.file();
      if (!b || !s || !file) return;
      if (a === "moveask") {
        if (s.moveto !== undefined) return close(s);
        s.moveto = null;
        s.popen = true;
        s.naming = undefined;
        draw();
        void foldersFor(o.ctx(), file.pid ?? "")
          .catch(() => []) // standard-ok: the list then says there is no other folder
          .then((list) => {
            if (signal.aborted || o.state() !== s || s.moveto !== null) return;
            s.moveto = list;
            draw();
          });
      } else if (a === "moveto") {
        close(s);
        const to = { id: b.dataset["id"] ?? "", name: b.dataset["name"] ?? "that folder" };
        void moveFile({ ctx: o.ctx(), file, to, say: o.say, draw: () => { if (!signal.aborted) o.draw(); } });
      }
    },
    { signal },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      const s = o.state();
      if (e.key !== "Escape" || !s || s.moveto === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      close(s);
    },
    { signal },
  );
}

export async function moveFile(o: {
  ctx: SurfaceCtx;
  file: { id: string; name: string; pid?: string; place: string };
  to: Folder;
  say(text: string, back?: () => Promise<string>): void;
  draw(): void;
}): Promise<void> {
  const { ctx, file, to } = o;
  const from = { pid: file.pid, place: file.place };
  const go = async (pid: string, place: string): Promise<void> => {
    await ctx.data.act("file.move", { file: file.id, to: pid });
    file.pid = pid;
    file.place = place;
    o.draw();
  };
  try {
    await go(to.id, to.name);
  } catch (e) {
    return o.say(why(e));
  }
  const old = from.pid;
  o.say(
    `Moved ${file.name} to ${to.name}.`,
    old
      ? async () => {
          await go(old, from.place);
          return `${file.name} is back.`;
        }
      : undefined,
  );
}

/** A real file arrives with its folder's id only. Its page names that folder, and says "Files" when the folder cannot be read. */
export async function placed(data: SurfaceData, file: ViewFile): Promise<ViewFile> {
  if (!file.folder || !file.pid) return file;
  const name = await loadName(data, file.pid).catch(() => ""); // standard-ok: the page still opens, under the word it already has
  return name ? { ...file, place: name } : file;
}
