// New folder, rename, move and delete on the Files screen: the plus, the right click menu, the keys, and the name typed in place. Each can be taken back.
import { heldPress } from "./press.ts";
import type { SurfaceCtx } from "../surface.ts";
import { COMPANY_ID, isDatabase } from "./place.ts";
import { openShare } from "../share/index.ts";
import { menuHtml } from "./menu.ts";
import { movable } from "./view.ts";
import type { MenuState } from "./menu.ts";
import type { Note } from "./note.ts";
import { PLUS, SHARE } from "./view.ts";
import type { Node } from "./queries.ts";
import type { Folder } from "./adding.ts";
import { why } from "../why.ts";

export interface Acting {
  /** The plus, for the bar above a listing. */
  bar(): string;
  /** "New folder", for the plus menu; empty where nothing can be made. */
  make(): string;
  /** The thing whose name is being typed. */
  renaming(): string | undefined;
  /** Around a redraw: the field and the open menu are put back. */
  before(): void;
  after(): void;
  forget(): void;
}

export function createActing(o: {
  el: HTMLElement;
  signal: AbortSignal;
  ctx(): SurfaceCtx;
  note: Note;
  /** What is listed now. */
  nodes(): readonly Node[];
  /** Where a new folder goes from here; null where none can be made. */
  target(): Folder | null;
  /** The folders opened to get here. */
  path(): readonly Folder[];
  /** The folders of the front, for Move to. */
  places(): Promise<readonly Node[]>;
  finding(): boolean;
  open(kind: string, id: string, name: string): void;
  draw(): void;
  refresh(): Promise<void>;
}): Acting {
  let menu: MenuState | null = null;
  /** `sel` is what is highlighted in the field, kept so a redraw does not move the caret. */
  let typing: { node: Node; typed: string; sel: [number, number]; made: boolean; fresh: boolean } | null = null;
  let drawing = false;
  let sharing: { close(): void } | null = null;
  const { el, signal } = o;
  const act = <T>(name: string, input: unknown): Promise<T> => o.ctx().data.act(name, input) as Promise<T>;
  const tileOf = (id: string): HTMLElement | undefined => Array.from(el.querySelectorAll<HTMLElement>("[data-a=open]")).find((x) => x.dataset["id"] === id);

  const rename = (n: Node, name: string): Promise<unknown> =>
    n.kind === "folder" ? act("files.place.renameFolder", { folderId: n.id, name }) : act("files.place.rename", { fileId: n.id, name });
  const remove = (n: Node): Promise<unknown> => (n.kind === "folder" ? act("files.place.removeFolder", { folderId: n.id }) : act("files.place.remove", { fileId: n.id }));
  const restore = (n: Node): Promise<unknown> => (n.kind === "folder" ? act("files.place.restoreFolder", { folderId: n.id }) : act("files.place.restore", { fileId: n.id }));
  const move = (n: Node, to: string): Promise<unknown> =>
    n.kind === "folder" ? act("files.place.moveFolder", { folderId: n.id, toParentId: to }) : act("files.place.move", { fileId: n.id, toFolderId: to });

  /** Do it, then say what happened; a refusal is said in the product's words. */
  async function doing(run: () => Promise<unknown>, said: string, back?: () => Promise<string>): Promise<void> {
    try {
      await run();
      o.note.say(said, back);
    } catch (e) {
      o.note.say(why(e));
    }
    await o.refresh();
  }

  function startRename(node: Node, made = false): void {
    typing = { node, typed: node.name, sel: [0, node.name.length], made, fresh: true };
    o.draw();
  }

  async function finish(keep: boolean, backToTile: boolean): Promise<void> {
    const t = typing;
    if (!t) return;
    typing = null;
    const { node, made } = t;
    const was = node.name;
    const name = keep ? t.typed.trim() || was : was;
    const unmade = async (): Promise<string> => {
      await remove(node);
      return "Removed again.";
    };
    if (name === was) {
      if (made) o.note.say(`Made the folder ${was}.`, unmade);
      else o.draw();
    } else {
      node.name = name;
      o.draw();
      try {
        await rename(node, name);
        if (made) o.note.say(`Made the folder ${name}.`, unmade);
        else
          o.note.say(`${was} is now ${name}.`, async () => {
            await rename(node, was);
            return `It is ${was} again.`;
          });
      } catch (e) {
        node.name = was;
        /* after Enter the field comes back with their words; after a press elsewhere it must not pull them back */
        if (backToTile) typing = { node, typed: name, sel: [0, name.length], made, fresh: true };
        o.note.say(backToTile ? why(e) : `${why(e)} It is still called ${was}.`);
      }
      await o.refresh();
    }
    if (backToTile && !typing) tileOf(node.id)?.focus();
  }

  async function newFolder(): Promise<void> {
    const to = o.target();
    if (!to) return;
    // asked for on the front: it is made in the person's own folder, which opens at once so they can name it
    if (!o.path().length) {
      o.open("folder", to.id, to.name);
      await o.refresh();
    }
    // names already on the screen are passed over, so a press is one call; the server still refuses a name taken meanwhile
    const taken = new Set(o.nodes().map((x) => x.name));
    let made: { folder: { folderId: string; name: string } } | null = null;
    for (let n = 1, tries = 0; !made; n++) {
      const name = n === 1 ? "New folder" : `New folder ${n}`;
      if (taken.has(name)) continue;
      try {
        made = await act<{ folder: { folderId: string; name: string } }>("files.place.newFolder", { parentId: to.id, name });
      } catch (e) {
        if ((e as { code?: string }).code !== "validation.duplicate" || ++tries >= 20) return o.note.say(why(e));
      }
    }
    await o.refresh();
    const id = made.folder.folderId;
    const node = o.nodes().find((x) => x.id === id);
    if (node) startRename(node, true);
    else o.note.say(`Made the folder ${made.folder.name}.`);
  }

  // the menu
  const show = (): void => {
    el.querySelector(".mn7")?.remove();
    if (!menu) return;
    el.insertAdjacentHTML("beforeend", menuHtml(menu, o.finding())); // standard-ok: menuHtml escapes every value
    const box = el.querySelector<HTMLElement>(".mn7")!;
    const right = el.clientWidth - 8 - box.offsetWidth;
    const low = el.scrollTop + el.clientHeight - 8 - box.offsetHeight;
    box.style.left = `${Math.max(8, Math.min(menu.x, right))}px`;
    box.style.top = `${Math.max(el.scrollTop + 8, Math.min(menu.y, low))}px`;
    box.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };
  const close = (backToTile: boolean): void => {
    const id = menu?.node.id;
    menu = null;
    show();
    if (backToTile && id) tileOf(id)?.focus({ preventScroll: true });
  };
  function openMenu(tile: HTMLElement, mode: MenuState["mode"], at?: { x: number; y: number }): void {
    const node = o.nodes().find((n) => n.id === tile.dataset["id"]);
    if (!node) return;
    const box = el.getBoundingClientRect();
    const t = tile.getBoundingClientRect();
    const x = at ? at.x - box.left : t.left - box.left + 12;
    const y = (at ? at.y - box.top : t.top - box.top + t.height / 2) + el.scrollTop;
    menu = { node, x, y, mode };
    show();
  }

  /** The folder a thing is in now. A file found by name says where only when asked. */
  async function parentOf(n: Node): Promise<string | undefined> {
    if (n.parent) return n.parent;
    if (n.kind !== "file") return undefined;
    return o.ctx().data.get("files.place.file", { fileId: n.id }).then(
      (r) => (r as { file?: { folderId?: string } } | null)?.file?.folderId,
      () => undefined, // standard-ok: then the move has no Undo
    );
  }

  async function destinations(m: MenuState): Promise<void> {
    const [parent, places] = await Promise.all([parentOf(m.node), o.places().catch(() => [])]); // standard-ok: the folders on screen are still listed
    const all = [...o.path(), ...o.nodes().filter((n) => n.kind === "folder"), ...places.filter((n) => n.kind === "folder")];
    const seen = new Set([m.node.id, parent ?? "", COMPANY_ID]);
    m.to = all.filter((d) => !isDatabase(d.id) && !d.id.includes("|") && !seen.has(d.id) && seen.add(d.id)).map((d) => ({ id: d.id, name: d.name }));
    if (parent) m.node.parent = parent;
    if (menu === m) show();
  }

  function share(n: Node): void {
    const type = n.kind === "folder" ? "folder" : "file";
    sharing = openShare({
      host: el.parentElement ?? el, // beside the screen, so a redraw does not take it away
      ctx: o.ctx,
      what: { resource: { type, id: n.id }, name: n.name, link: type === "file" ? `${location.origin}/v2/w/file/${encodeURIComponent(n.id)}` : undefined },
      said: (text, back) => o.note.say(text, back),
      closed: () => {
        sharing = null;
        (tileOf(n.id) ?? el.querySelector<HTMLElement>("[data-a=share]"))?.focus({ preventScroll: true });
      },
    });
  }

  /** The folder that is open, where it is one a person can share: not Company, a database or a place made up of several. */
  function here(): { id: string; name: string } | undefined {
    const f = o.finding() ? undefined : o.path().at(-1);
    return f && f.id !== COMPANY_ID && !isDatabase(f.id) && !f.id.includes("|") ? f : undefined;
  }

  function press(a: string, b: HTMLElement): void {
    const m = menu;
    if (!m) return;
    const n = m.node;
    if (a === "m-move" || a === "m-delete") {
      m.mode = a === "m-move" ? "move" : "sure";
      show();
      if (a === "m-move") void destinations(m);
      return;
    }
    close(a === "m-no");
    if (a === "m-open") o.open(n.kind, n.id, n.name);
    else if (a === "m-rename") startRename(n);
    else if (a === "m-share") share(n);
    else if (a === "m-yes")
      void doing(() => remove(n), `Deleted ${n.name}. Kept for 30 days.`, async () => {
        await restore(n);
        return `${n.name} is back.`;
      });
    else if (a === "m-to") {
      const to = b.dataset["id"] ?? "";
      const from = n.parent;
      const back = from
        ? async (): Promise<string> => {
            await move(n, from);
            return `${n.name} is back.`;
          }
        : undefined;
      void doing(() => move(n, to), `Moved ${n.name} to ${b.dataset["name"] ?? "that folder"}.`, back);
    } else if (a === "m-show") void parentOf(n).then((p) => (p ? o.open("folder", p, "") : undefined));
  }

  heldPress({ el, signal, selector: "[data-a=open]", later: (ms, fn) => o.ctx().later(ms, fn), fire: (tile, at) => openMenu(tile, "main", at) });
  el.addEventListener(
    "contextmenu",
    (e) => {
      const tile = (e.target as HTMLElement).closest<HTMLElement>("[data-a=open]");
      if (!tile) return;
      e.preventDefault();
      e.stopPropagation();
      openMenu(tile, "main", e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined);
    },
    { signal },
  );
  el.addEventListener(
    "pointerdown",
    (e) => {
      if (menu && !(e.target as HTMLElement).closest(".mn7")) close(false);
    },
    { signal },
  );
  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      const a = b?.dataset["a"] ?? "";
      const inside = here();
      if (a === "new-folder") void newFolder();
      else if (a === "share" && inside) share({ kind: "folder", id: inside.id, name: inside.name });
      else if (b && a.startsWith("m-")) press(a, b);
      else if (b && a === "dots") {
        const tile = b.parentElement?.querySelector<HTMLElement>("[data-a=open]");
        const r = b.getBoundingClientRect();
        if (tile) openMenu(tile, "main", { x: r.left, y: r.bottom + 4 });
      }
    },
    { signal },
  );
  el.addEventListener(
    "input",
    (e) => {
      const t = e.target as HTMLInputElement;
      if (typing && t.classList.contains("rn")) typing.typed = t.value;
    },
    { signal },
  );
  el.addEventListener(
    "focusout",
    (e) => {
      // a redraw takes the field out of the page for a moment; that is not the person leaving it
      if (!drawing && (e.target as HTMLElement).classList.contains("rn")) void finish(true, false);
    },
    { signal },
  );
  el.addEventListener(
    "keydown",
    (e) => {
      const t = e.target as HTMLElement;
      const mine = (): void => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (t.classList.contains("rn")) {
        if (e.key === "Enter" || e.key === "Escape") {
          mine();
          void finish(e.key === "Enter", true);
        } else e.stopImmediatePropagation();
        return;
      }
      if (t.closest(".mn7")) {
        const items = Array.from(el.querySelectorAll<HTMLElement>(".mn7 button"));
        if (e.key === "Escape") {
          mine();
          close(true);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          mine();
          items[(items.indexOf(t) + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
        return;
      }
      const tile = t.closest<HTMLElement>("[data-a=open]");
      const node = tile ? o.nodes().find((n) => n.id === tile.dataset["id"]) : undefined;
      if (!tile || !node || !movable(node)) return;
      if (e.key === "F2") {
        mine();
        startRename(node);
      } else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) {
        mine();
        openMenu(tile, "sure");
      }
    },
    { signal },
  );

  return {
    bar: () =>
      (here() ? `<button class="ib" data-a="share" title="Share this folder" aria-label="Share this folder">${SHARE}</button>` : ""),
    make: () => (o.target() ? `<button data-a="new-folder" aria-label="New folder">${PLUS}<span>New folder</span></button>` : ""),
    renaming: () => typing?.node.id,
    before() {
      drawing = true;
      const field = el.querySelector<HTMLInputElement>("input.rn");
      if (field && typing) typing.sel = [field.selectionStart ?? 0, field.selectionEnd ?? 0];
    },
    after() {
      drawing = false;
      if (menu) show();
      const field = typing ? el.querySelector<HTMLInputElement>("input.rn") : null;
      if (!field || !typing) return;
      field.value = typing.typed;
      field.focus({ preventScroll: !typing.fresh });
      field.setSelectionRange(...typing.sel);
      typing.fresh = false;
    },
    forget() {
      menu = null;
      typing = null;
      sharing?.close();
    },
  };
}
