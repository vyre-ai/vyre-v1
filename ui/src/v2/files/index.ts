// Files: what changed lately, the folders, the connected places; open a folder; find by name. Ported from prototypes/next-things.
// All state is inside mount(). The screen reads through ctx.data and opens things through ctx.onOpen.
import { esc } from "../esc.ts";
import { fromSaved } from "../saved.ts";
import { shape } from "../shape.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { Peek } from "./preview.ts";
import { COMPANY_NAME, COMPANY_ID, isDatabase, addPage, loadFind, loadFront, loadInside, loadName, readAgain } from "./place.ts";
import { keptTable } from "./db-table.ts";
import { loadPeople, loadPeeks, loadInsidePictures } from "./extras.ts";
import type { Front, Inside, Node } from "./queries.ts";
import { PLUS, drives, headRow, noneChanged, row, sorted, tile, views } from "./view.ts";
import { createAdding } from "./adding.ts";
import { createActing } from "./acting.ts";
import { keys } from "./keys.ts";
import { createGuideRepair } from "./guide-repair.ts";
import { createNote } from "./note.ts";
import { createWhoOpens } from "./who-opens.ts";
import { chatsIn, createFolderChats } from "./folder-chats.ts";
import { folderBody } from "./folder-body.ts";
import type { Folder } from "./adding.ts";
import type { Look, Person, SortKey } from "./view.ts";
import { waySayer } from "../shell/path-say.ts";

const PAGE = 60;
const MANY = 24;
interface Step {
  id: string;
  name: string;
  scroll: number;
}

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface & { say(t: string): boolean; hint(): string } {
  /** The folder whose files are all shown, when it has chats. */
  let allFiles = "";
  let ctx = ctx0;
  let gone = false;
  let gen = 0;
  const ac = new AbortController();
  const path: Step[] = [];
  const peeks = new Map<string, Peek>();
  const inside = new Map<string, Node[]>();
  let changed = false; // something was changed since the folders' pictures were read
  let who = new Map<string, Person>();
  let front: Front | null = null;
  let folder: Inside | null = null;
  let found: Node[] | null = null;
  let find = "";
  let failed = false;
  let moreFailed = false;
  let more = 0;
  let sortKey: SortKey = "name";
  let sortDir: 1 | -1 = 1;
  const asRows = new Map<string, boolean>();
  let frontScroll = 0;
  let off: () => void = () => undefined;
  const grid = keptTable();

  el.classList.add("v2", "v2-files");
  // a list's way back opens Files inside Company; a folder found by search opens inside that folder, its name read with it
  if (ctx.id) path.push({ id: ctx.id, name: ctx.id === COMPANY_ID ? COMPANY_NAME : "", scroll: 0 });
  const here = (): string => (find ? "find" : (path[path.length - 1]?.id ?? ""));
  const rows = (many: number): boolean => asRows.get(here()) ?? many > MANY;
  const look = (): Look => ({ now: ctx.now(), peeks, inside, who, renaming: acting.renaming() });

  const listing = (nodes: readonly Node[], where: boolean): string => {
    const l = look();
    const inRows = rows(nodes.length);
    const all = inRows ? sorted(nodes, sortKey, sortDir, l) : [...nodes];
    const shown = all.slice(0, PAGE * (more + 1));
    const rest = all.length - shown.length;
    const next = !find && folder?.next;
    const button = rest > 0 || next ? `<button class="mr" data-a="more">${moreFailed ? "Could not read more. Try again" : rest > 0 ? `${rest} more` : "More"}</button>` : "";
    return inRows ? `<div class="fl">${headRow(sortKey, sortDir, where)}${shown.map((n) => row(n, l, where)).join("")}${button}</div>` : `<div class="fg">${shown.map((n) => tile(n, l, where)).join("")}</div>${button}`;
  };

  /** One plus for putting something here, as drawn: a file from this device, or a folder. */
  const plus = (): string => {
    const items = adding.bar() + acting.make();
    return items ? `<details class="fadd"><summary class="ib" title="Add" aria-label="Add">${PLUS}</summary><div>${items}</div></details>` : "";
  };
  const bar = (title: string, many: number, cls = ""): string =>
    `<div class="fbar"><div class="cr${cls}">${title}</div>${note.html()}${acting.bar()}${plus()}${views(rows(many))}</div>`;

  /** Where an added file goes from here: the folder that is open, else the person's own. Nowhere while finding, in a database or a list. */
  function target(): Folder | null {
    const step = path[path.length - 1];
    if (find || failed) return null;
    if (!step) return front?.home ?? null;
    if (isDatabase(step.id) || step.id.includes("|")) return null;
    if (step.id === COMPANY_ID) return folder?.into ? { id: folder.into, name: step.name } : null;
    // adding here would put the file on the server and not in the folder on that computer
    return folder?.stays ? null : { id: step.id, name: step.name };
  }

  function body(): string {
    if (failed) return `<p class="ds7 em7">Files could not be read. <button class="lk" data-a="retry">Try again</button></p>`;
    if (find) {
      if (!found) return `${bar(`<h1>Finding \u201c${esc(find)}\u201d</h1>`, 0)}${shape("rows", 5)}`;
      const head = `<h1>${found.length ? found.length : "Nothing"} for \u201c${esc(find)}\u201d</h1><button class="lk" data-a="clear">Clear</button>`;
      return bar(head, found.length) + (found.length ? listing(found, true) : `<p class="ds7">Ask an agent to make it, or look in another folder.</p>`);
    }
    const step = path[path.length - 1];
    if (step) {
      const crumb = `<button data-a="goto" data-depth="0">Files</button><i>/</i>${path.map((p, i) => (i === path.length - 1 ? `<h1>${esc(p.name)}</h1>` : `<button data-a="goto" data-depth="${i + 1}">${esc(p.name)}</button><i>/</i>`)).join("")}`;
      if (step.id.includes("|")) return `<div class="fbar"><div class="cr cr-path">${crumb}</div></div><div data-slot="table"></div>`;
      if (!folder) return `${bar(crumb, 0, " cr-path")}${shape("rows", 5)}`;
      const talks = !!chatsIn(path, find || failed);
      const files = folder.nodes.length ? listing(folder.nodes, false) : `<p class="ds7 em7">${isDatabase(step.id) ? "This database has no tables." : "Nothing here yet. Drop files in, or ask an agent to make something."}</p>`;
      const top = bar(crumb, folder.nodes.length, " cr-path") + repair.html(step.id);
      const kept = folder.stays;
      const said = kept ? `<p class="ds7 em7">These files stay on that computer${kept.path ? `, in ${esc(kept.path)}` : ""}. No copy is kept here, so none are listed. A chat in this folder works on them there.</p>` : "";
      if (!talks) return top + (said || files);
      if (said) return `${top}<div data-slot="chats"></div>${said}<div data-slot="foot" class="fcfoot"></div>`;
      // until the chats are read, a place holder: files that move away under the pointer are worse than a short wait
      return `${top}<div data-slot="chats"></div>${folderBody({ nodes: folder.nodes, look: look(), talked: chats.has(step.id), all: allFiles === step.id, files: chats.known(step.id) ? files : shape("rows", 3) })}<div data-slot="foot" class="fcfoot"></div>`;
    }
    if (!front) return `${bar("<h1>Just changed</h1>", 0)}${shape("tiles")}<h2>Folders</h2>${shape("tiles")}`;
    const l = look();
    const inRows = asRows.get("") ?? false;
    const list = (ns: readonly Node[], cls: string): string => (inRows ? `<div class="fl">${ns.map((n) => row(n, l)).join("")}</div>` : `<div class="${cls}">${ns.map((n) => tile(n, l)).join("")}</div>`);
    const missing = front.missing.length ? `<p class="ds7">Could not read ${front.missing.map((m) => (m === "changed" ? "what changed" : m === "pages" ? "published pages" : m)).join(" or ")}. <button class="lk" data-a="retry">Try again</button></p>` : "";
    const changed = front.changed.length ? list(front.changed, "fg one") : noneChanged(front.missing);
    return `${bar("<h1>Just changed</h1>", 0)}${missing}${changed}<h2>Folders</h2>${list(front.folders, "fg")}${front.drives.length ? `<h2>Connected</h2>${drives(front.drives)}` : ""}`;
  }

  /* the window draws the way here in its own top line, so it is told the folders that are open */
  const sayWay = waySayer((a) => ctx.onAction(a));

  function draw(): void {
    if (gone) return;
    sayWay(path);
    const top = el.scrollTop;
    // what was focused is found again by what it does, so a view button or a sort heading keeps the keyboard's place
    const spot = (x: HTMLElement): string => ["a", "k", "id", "depth"].map((k) => x.dataset[k] ?? "").join("|");
    const active = el.ownerDocument.activeElement as HTMLElement | null;
    const at = active && el.contains(active) && active.dataset["a"] ? spot(active) : "";
    el.dataset["theme"] = ctx.theme;
    acting.before();
    el.innerHTML = `<div class="col fx">${body()}</div>`; // standard-ok: every value in body() goes through esc()
    const step = path[path.length - 1];
    if (step && folder && !find && !step.id.includes("|")) repair.look(step.id, folder.nodes);
    grid.seat(el, ctx, !find && step?.id.includes("|") ? step.id : "", step?.name ?? "");
    chats.seat(el.querySelector("[data-slot=chats]"), el.querySelector("[data-slot=foot]"), chatsIn(path, find || failed), path, step && whoOpens.known(step.id) ? whoOpens.html(step.id) : undefined);
    el.scrollTop = top;
    if (at) [...el.querySelectorAll<HTMLElement>("[data-a]")].find((x) => spot(x) === at)?.focus({ preventScroll: true });
    // last: a name being typed, or an open menu, has the keyboard
    acting.after();
  }

  /** Small pictures arrive after the names, so the screen never waits for them. */
  function pictures(nodes: readonly Node[], folders: readonly Node[], g: number): void {
    const fill = async (): Promise<void> => {
      const again = changed;
      changed = false;
      const kids = await loadInsidePictures(ctx.data, folders.slice(0, MANY), inside, again);
      if (g !== gen) return;
      draw();
      if (await loadPeeks(ctx.data, [...nodes.slice(0, PAGE), ...kids], peeks, ctx.blobUrl)) if (g === gen) draw();
    };
    void fill().catch(() => undefined); // standard-ok: a picture that cannot be read leaves the plain page
  }

  async function load(): Promise<void> {
    const g = ++gen;
    failed = false;
    moreFailed = false;
    more = 0;
    const step = path[path.length - 1];
    try {
      if (find) {
        found = null;
        draw();
        const r = await loadFind(ctx.data, find);
        if (g !== gen) return;
        found = r;
        draw();
        pictures(r, r.filter((n) => n.kind === "folder"), g);
        return;
      }
      if (step) {
        folder = null;
        if (step.name && !step.id.includes("|")) folder = await fromSaved(ctx.data, (d) => loadInside(d, step.id));
        if (g !== gen) return;
        draw();
        if (step.id.includes("|")) return;
        if (step.id !== COMPANY_ID && !isDatabase(step.id)) whoOpens.read(step.id);
        if (!step.name) step.name = await loadName(ctx.data, step.id);
        const r = await loadInside(ctx.data, step.id);
        if (g !== gen) return;
        folder = r;
        draw();
        pictures(r.nodes, r.nodes.filter((n) => n.kind === "folder"), g);
        return;
      }
      if (!front) {
        const was = await fromSaved(ctx.data, loadFront);
        if (g !== gen) return;
        // a part that is not saved is not a part that failed: it arrives with the Space's answer
        if (was) front = { ...was, missing: [] };
        draw();
      }
      const r = await loadFront(ctx.data);
      if (g !== gen) return;
      front = r;
      draw();
      el.scrollTop = frontScroll;
      pictures(r.changed, r.folders, g);
    } catch {
      if (g !== gen) return;
      failed = true;
      draw();
    }
  }

  /** Read what is on screen again without clearing it first. */
  async function refresh(): Promise<void> {
    if (gone) return;
    const g = ++gen;
    const step = path[path.length - 1];
    try {
      if (find) {
        const r = await loadFind(ctx.data, find);
        if (g !== gen) return;
        found = r;
        draw();
      } else if (step) {
        const r = await readAgain(ctx.data, step.id, folder?.nodes.length ?? 0);
        if (g !== gen) return;
        folder = r;
        draw();
        pictures(r.nodes, r.nodes.filter((n) => n.kind === "folder"), g);
      } else {
        const r = await loadFront(ctx.data);
        if (g !== gen) return;
        front = r;
        draw();
        pictures(r.changed, r.folders, g);
      }
    } catch {
      draw(); // what is shown stays; the note already says what happened
    }
  }

  async function further(): Promise<void> {
    const step = path[path.length - 1];
    const all = find ? (found?.length ?? 0) : (folder?.nodes.length ?? 0);
    if (PAGE * (more + 1) >= all && step && folder?.next && !find) {
      const g = gen;
      try {
        const r = await loadInside(ctx.data, step.id, folder.next);
        if (g !== gen) return;
        folder = addPage(folder, r);
      } catch {
        moreFailed = true; // said on the button, which can be pressed again
        draw();
        return;
      }
    }
    moreFailed = false;
    more += 1;
    draw();
    const g = gen;
    const nodes = (find ? found : folder?.nodes) ?? [];
    pictures(nodes.slice(PAGE * more), [], g);
  }

  /** The folder that is open goes into the address, so a reload opens it again. */
  const tell = (): void => ctx.onAction({ type: "at", id: path[path.length - 1]?.id ?? "" });

  function open(kind: string, id: string, name: string): void {
    if (kind === "file" || kind === "page") return void ctx.onOpen({ kind: "file", id });
    if (kind === "list") return void ctx.onOpen({ kind: "data", view: "table", id });
    const step = path[path.length - 1];
    if (step) step.scroll = el.scrollTop;
    else if (!find) frontScroll = el.scrollTop;
    find = "";
    note.forget();
    acting.forget();
    path.push({ id, name, scroll: 0 });
    tell();
    el.scrollTop = 0;
    void load();
  }

  function goto(depth: number): void {
    note.forget();
    acting.forget();
    path.length = depth;
    tell();
    const back = path[depth - 1]?.scroll ?? frontScroll;
    find = "";
    void load().then(() => {
      el.scrollTop = back;
    });
  }

  const chats = createFolderChats({ ctx: () => ctx, name: () => path[path.length - 1]?.name || "this folder", changed: draw, add: () => void adding.choose(), find: (words) => ((find = words), void load()) });
  const note = createNote({ ctx: () => ctx, draw, refresh });
  const whoOpens = createWhoOpens({ ctx: () => ctx, draw, say: (t) => note.say(t) });
  const repair = createGuideRepair({ ctx: () => ctx, draw, done: (t) => note.say(t), refresh });
  const adding = createAdding({ el, signal: ac.signal, ctx: () => ctx, target, draw, refresh, note });
  const acting = createActing({
    el,
    signal: ac.signal,
    ctx: () => ctx,
    note,
    nodes: () => (find ? (found ?? []) : path.length ? (folder?.nodes ?? []) : [...(front?.changed ?? []), ...(front?.folders ?? []), ...(front?.drives ?? [])]),
    target,
    path: () => path,
    places: async () => (front ??= await loadFront(ctx.data)).folders,
    finding: () => find !== "",
    open,
    draw,
    refresh,
  });

  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      if (!b || !el.contains(b)) return;
      const d = b.dataset;
      if (d["a"] === "open") open(d["kind"] ?? "", d["id"] ?? "", d["name"] ?? "");
      else if (d["a"] === "goto") goto(Number(d["depth"] ?? 0));
      else if (d["a"] === "clear") goto(path.length);
      else if (d["a"] === "retry") void load();
      else if (d["a"] === "files") {
        allFiles = allFiles ? "" : (path[path.length - 1]?.id ?? "");
        draw();
      }
      else if (d["a"] === "add") adding.choose();
      else if (d["a"] === "addfolder") adding.chooseFolder();
      else if (d["a"] === "undo") note.undo();
      else if (d["a"] === "limit") void whoOpens.limit();
      else if (d["a"] === "more") void further();
      else if (d["a"]?.startsWith("repair-")) repair.press(d["a"]);
      else if (d["a"] === "grid" || d["a"] === "rows") {
        allFiles = path[path.length - 1]?.id ?? "";
        asRows.set(here(), d["a"] === "rows");
        draw();
      } else if (d["a"] === "sort") {
        const k = d["k"] as SortKey;
        sortDir = sortKey === k ? (sortDir === 1 ? -1 : 1) : 1;
        sortKey = k;
        draw();
      }
    },
    { signal: ac.signal },
  );
  keys(el, ac.signal, () => {
    if (!find && !path.length) return false;
    goto(find ? path.length : path.length - 1);
    return true;
  });

  void loadPeople(ctx.data).then((p) => {
    who = p;
    draw();
  });
  void load();
  off = ctx.data.watch("files.place.changed", {}, () => {
    // something was made or changed: read what is open again, quietly. A database table is not files
    if (find) return;
    if (!path.length) {
      if (!front) return;
      changed = true;
      void load();
    } else if (folder && !path[path.length - 1]!.id.includes("|")) {
      changed = true;
      void refresh();
    }
  });

  return {
    update(next) {
      ctx = { ...ctx, ...next };
      /* a name of the way was pressed: that folder, or the front, with the place it was left at */
      const back = next.id === undefined ? -1 : next.id === "" ? 0 : path.findIndex((p) => p.id === next.id) + 1 || -1;
      if (back >= 0 && back < path.length) return goto(back);
      /* the address asks for another folder than the one on screen */
      if (next.id !== undefined && next.id !== (path[path.length - 1]?.id ?? "")) {
        path.length = 0;
        if (next.id) path.push({ id: next.id, name: next.id === COMPANY_ID ? COMPANY_NAME : "", scroll: 0 });
        find = "";
        void load();
      } else draw();
    },
    addFiles: () => adding.choose(),
    say(text) {
      const t = text.trim().replace(/[.!?]+$/, "");
      const s = /^sort (?:them )?by (name|date|time|newest|who)$/i.exec(t);
      if (s) {
        sortKey = /name/i.test(s[1]!) ? "name" : /who/i.test(s[1]!) ? "by" : "when";
        sortDir = 1;
        asRows.set(here(), true);
        draw();
        return true;
      }
      find = t.replace(/^(?:please\s+)?(?:find|show|open|get|search)\s+(?:me\s+)?(?:for\s+)?(?:(?:the|all|any|my)\s+)*(?:files?\s+(?:about|for|from)\s+)?/i, "");
      if (!find) return false;
      void load();
      return true;
    },
    hint: () => "Find a file, or say how to sort them",
    hasBox: () => !!el.querySelector(".fcdock"),
    unmount() {
      gone = true;
      gen += 1;
      off();
      grid.unmount();
      chats.unmount();
      ac.abort();
      el.innerHTML = "";
    },
  };
}
