// "Move it somewhere else" on the file page: the folders Files offers, listed where it was pressed. A move says where the file went, with Undo.
import { esc } from "../esc.ts";
import { COMPANY_ID, isDatabase, loadFront, loadName } from "../files/place.ts";
import type { SurfaceCtx, SurfaceData } from "../surface.ts";
import type { ViewFile } from "./types.ts";

export interface Folder {
  id: string;
  name: string;
}

/** The list under the file's head. `null` is still being read. */
export function moveChoices(list: readonly Folder[] | null): string {
  const rows = !list
    ? `<p class="grey">Looking for your folders.</p>`
    : list.map((f) => `<button class="co" data-a="moveto" data-id="${esc(f.id)}" data-name="${esc(f.name)}"><span class="cl">${esc(f.name)}</span></button>`).join("") || `<p class="grey">There is no other folder yet.</p>`;
  return `<div class="ch rise" aria-label="Move to"><p class="grey">Move to</p>${rows}</div>`;
}

const why = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work.");

export async function foldersFor(ctx: SurfaceCtx, inside: string): Promise<Folder[]> {
  const front = await loadFront(ctx.data);
  return front.folders
    .filter((f) => f.kind === "folder" && f.id !== inside && f.id !== COMPANY_ID && !isDatabase(f.id) && !f.id.includes("|"))
    .map((f) => ({ id: f.id, name: f.name }));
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
