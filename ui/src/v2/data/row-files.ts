// The files that belong to a row, on its page: those in the row's own folder and those a signature request was sent about. Under each PDF stands the line about signing it.
import { DataError } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { canSignFile } from "../sign/model.ts";
import type { SignRow } from "../sign/calls.ts";
import { mountStrip } from "../sign/strip.ts";
import type { SignStrip } from "../sign/strip.ts";
import { closestEl } from "../view/dom.ts";
import type { RowFile } from "./queries.ts";

export interface RowFiles {
  /** The part itself. The page puts it back after it draws. */
  node: HTMLElement;
  unmount(): void;
}

const FIRST = 5;
const MORE = 20;
const HIDDEN = /^(permission\.|authz\.|validation\.not_found)/;
const hidden = (e: unknown): boolean => e instanceof DataError && HIDDEN.test(e.code ?? "");
const make = (tag: string, cls: string, text = ""): HTMLElement => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const button = (cls: string, a: string, text: string): HTMLElement => {
  const b = make("button", cls, text);
  b.setAttribute("type", "button");
  b.dataset["f"] = a;
  return b;
};

export function mountFiles(host: HTMLElement, getCtx: () => SurfaceCtx, row: { type: string; recordId: string }): RowFiles {
  const node = make("section", "rw-files");
  const strips = new Map<string, SignStrip>();
  let folder: RowFile[] = [];
  let asked: SignRow[] = [];
  let limit = FIRST;
  let more = false;
  let gone = false;
  let stops: (() => void)[] = [];

  /** The folder's files, newest first, then files kept elsewhere that a request was sent about. */
  const all = (): RowFile[] => {
    const seen = new Set(folder.map((f) => f.id));
    const other = asked.flatMap((r): RowFile[] => {
      const id = typeof r["fileId"] === "string" ? r["fileId"] : "";
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [{ id, name: String(r["title"] ?? "Document") }];
    });
    return [...folder, ...other];
  };
  const drop = (id: string): void => {
    strips.get(id)?.unmount();
    strips.delete(id);
  };
  const draw = (): void => {
    if (gone) return;
    const at = document.activeElement;
    const list = all();
    const shown = list.slice(0, limit);
    // a signed copy is finished: it is opened, not sent again
    const finished = new Set(asked.map((r) => r["signedFileId"]));
    const signable = shown.filter((f) => canSignFile(f.name) && !finished.has(f.id));
    for (const id of [...strips.keys()]) if (!signable.some((f) => f.id === id)) drop(id);
    const items = shown.map((f) => {
      const li = make("li", "rw-file");
      const open = button("rw-link", "open", f.name);
      open.dataset["id"] = f.id;
      li.append(open);
      if (signable.includes(f)) {
        const strip = strips.get(f.id) ?? mountStrip(host, getCtx, { fileId: f.id, name: f.name, recordId: row.recordId });
        strips.set(f.id, strip);
        li.append(strip.node);
      }
      return li;
    });
    const ul = make("ul", "rw-filelist");
    ul.append(...items);
    node.replaceChildren(make("h4", "", "Files"), list.length ? ul : make("p", "rw-empty", "No files yet."));
    if (list.length > shown.length) node.append(button("rw-link", "more", "Show more"));
    else if (more) node.append(make("p", "rw-empty", "Only the newest are shown here."));
    if (at instanceof HTMLElement && at !== document.activeElement && node.contains(at)) at.focus({ preventScroll: true });
  };
  const failed = (): void => {
    if (gone) return;
    const p = make("p", "rw-empty", "The files could not be read. ");
    p.append(button("rw-link", "retry", "Try again"));
    node.replaceChildren(make("h4", "", "Files"), p);
  };

  const load = async (): Promise<void> => {
    const { data } = getCtx();
    stops.forEach((s) => s());
    stops = [];
    /** A part this person may not read is left out; any other trouble is said. */
    const part = async <T>(q: string, input: unknown): Promise<T | null> => {
      try {
        return (await data.get(q, input)) as T | null;
      } catch (e) {
        if (hidden(e)) return null;
        throw e;
      }
    };
    try {
      const requests = { recordId: row.recordId };
      const [found, list] = await Promise.all([part<{ id: string | null }>("data.row.folder", row), part<SignRow[]>("sign.list", requests)]);
      const inFolder = found?.id ? await part<{ files: RowFile[]; more: boolean }>("data.row.files", { folder: found.id }) : null;
      if (gone) return;
      if (!found && !list?.length) return node.replaceChildren();
      const takeFiles = (v: unknown): void => {
        const got = v as { files: RowFile[]; more: boolean } | null;
        folder = got?.files ?? [];
        more = got?.more ?? false;
      };
      takeFiles(inFolder);
      asked = list ?? [];
      draw();
      if (found?.id && inFolder) stops.push(data.watch("data.row.files", { folder: found.id }, (v) => (takeFiles(v), draw())));
      if (list) stops.push(data.watch("sign.list", requests, (v) => ((asked = (v as SignRow[] | null) ?? []), draw())));
    } catch {
      failed(); // standard-ok: every other trouble has the same words and a way to try again
    }
  };

  node.addEventListener("click", (e) => {
    const b = closestEl(e.target, "[data-f]");
    const a = b?.dataset["f"];
    if (a === "open") getCtx().onOpen({ kind: "file", id: b?.dataset["id"] ?? "" });
    if (a === "retry") void load();
    if (a === "more") {
      const from = limit;
      limit += MORE;
      draw();
      node.querySelectorAll<HTMLElement>('[data-f="open"]')[from]?.focus();
    }
  });
  void load();

  return {
    node,
    unmount(): void {
      gone = true;
      stops.forEach((s) => s());
      for (const id of [...strips.keys()]) drop(id);
      node.remove();
    },
  };
}
