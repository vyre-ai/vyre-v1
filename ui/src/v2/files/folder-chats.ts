// The chats of an open folder, and the one box that starts a new one there. A chat started here has this folder as its work folder, so it reads and writes these files.
// The box keeps its own element, so words being typed stay through a redraw of the page.
import { keptWords } from "../kept-words.ts";
import { computerWords } from "../../../../client/src/computer-words.ts";
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { COMPANY_ID, isDatabase } from "./place.ts";
import { keepWho, lastWho, usedFolder } from "./folder-memory.ts";
import { headHtml } from "./folder-head.ts";
import { PLUS } from "./view.ts";
import { createTerminalChats } from "./folder-terminal.ts";

const FEW = 5;
/** What the Assistant is asked when a folder becomes a project. */
export const READ_FIRST = "Read everything in this folder. Then tell me what you think should happen next, the most important first, and ask me one question to get started.";
const SYSTEM_TOPS = new Set(["Agents", "People", "Channels", "Deployments", "GitHub", "Agent template", "Shared knowledge"]);

/** Whether a project can be made from the open folder: not one that is a project's already, and not one of the top shelves. */
export function canBeProject(path: ReadonlyArray<{ id: string; name?: string }>): boolean {
  const last = path[path.length - 1]?.name ?? "";
  return !!last && !path.some((p) => p.name === "Projects") && !(path.length === 1 && SYSTEM_TOPS.has(last));
}
const MORE = 50;

export interface FolderChat {
  threadId: string;
  title: string;
  preview?: string;
  at?: number;
  with?: { id: string; name: string }[];
  working?: boolean;
}

export interface Who {
  id: string;
  name: string;
  group?: string;
}

interface Drive {
  folderId: string;
  kind?: string;
  provider?: string;
  localPath?: string;
}

/** Who the box of a folder offers. In a folder on a computer ChatGPT is left out until it can work there safely. */
export function offered(who: readonly Who[], onComputer: boolean): Who[] {
  return onComputer ? who.filter((w) => !w.id.startsWith("plain|openai|") && !w.id.startsWith("plain|codex|")) : [...who];
}

/** The line under the box: what went wrong, or that there is nobody to talk to. `who` is null until the list is read. */
export function boxNote(said: string, who: readonly Who[] | null): string {
  return said || (who && !who.length ? "Connect an AI account or make an agent to start a chat here." : "");
}

/** The last one used first, then plain Claude and ChatGPT, then the agents. */
export function options(who: readonly Who[], used: string): string {
  const one = (w: Who): string => `<option value="${esc(w.id)}">${esc(w.name)}</option>`;
  const first = who.find((w) => w.id === used);
  const groups = new Map<string, Who[]>();
  for (const w of who) if (w !== first) groups.set(w.group ?? "", [...(groups.get(w.group ?? "") ?? []), w]);
  return (first ? one(first) : "") + [...groups].map(([g, list]) => (g ? `<optgroup label="${esc(g)}">${list.map(one).join("")}</optgroup>` : list.map(one).join(""))).join("");
}

/** Where the open folder is. `path` runs from the top folder to the open one. */
const ON_SERVER = "On the server";

export function whereLine(drives: readonly Drive[], path: ReadonlyArray<{ id: string; name?: string }>): string {
  for (let i = path.length - 1; i >= 0; i--) {
    const m = drives.find((d) => d.folderId === path[i]?.id);
    if (!m) continue;
    if (m.kind !== "local") return m.provider ?? "Connected";
    if (!m.localPath) return "On another computer";
    const sep = m.localPath.includes("\\") ? "\\" : "/";
    const below = path.slice(i + 1).map((p) => sep + (p.name ?? "")).join("");
    return `On ${computerWords({ platform: m.localPath.startsWith("/Users/") ? "Mac" : sep === "\\" ? "Win" : "" }).your} \u00b7 ${m.localPath.replace(/[\\/]+$/, "")}${below}`;
  }
  return ON_SERVER;
}

/** The open folder when work can happen in it: a real folder, not a database, a list or the Company shelf. "" when there is none. */
export function chatsIn(path: ReadonlyArray<{ id: string }>, away: unknown): string {
  const id = path[path.length - 1]?.id ?? "";
  return away || isDatabase(id) || id === COMPANY_ID || id.includes("|") ? "" : id;
}

/** The open folder's path on the person's computer; "" when the folder is not on it. */
export function localRoot(drives: readonly Drive[], path: ReadonlyArray<{ id: string; name?: string }>): string {
  for (let i = path.length - 1; i >= 0; i--) {
    const m = drives.find((d) => d.folderId === path[i]?.id);
    if (!m) continue;
    if (m.kind !== "local" || !m.localPath) return "";
    const sep = m.localPath.includes("\\") ? "\\" : "/";
    return `${m.localPath.replace(/[\\/]+$/, "")}${path.slice(i + 1).map((p) => sep + (p.name ?? "")).join("")}`;
  }
  return "";
}

export interface FolderChats {
  /** Put the chats of this folder into `slot` and the box that starts one into `foot`; "" takes them off the screen. */
  /** `who` is the words about who can open the folder, as html: undefined while they are read, "" when there are none. */
  seat(slot: Element | null, foot: Element | null, folderId: string, path: ReadonlyArray<{ id: string; name?: string }>, who?: string): void;
  /** Whether the open folder has any chat yet. */
  has(folderId: string): boolean;
  /** Whether it has been read, so the page knows which of the two it is. */
  known(folderId: string): boolean;
  /** Read the list again, quietly. */
  refresh(): void;
  unmount(): void;
}

const icon = (d: string): string => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const UP = icon('<path d="M12 19V5M6 11l6-6 6 6"/>');
const FIND = icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>');

/** `add` picks files into the open folder and `find` looks for one by words: this box stands where the composer's plus and its words would. */
export function createFolderChats(o: { ctx: () => SurfaceCtx; name: () => string; changed: () => void; add: () => void; find: (words: string) => void }): FolderChats {
  let box: HTMLElement | null = null;
  let dock: HTMLElement | null = null;
  let id = "";
  let chats: FolderChat[] | null = null;
  let who: Who[] = [];
  let shown = FEW;
  let failed = false;
  let sending = false;
  let said = "";
  // the starting words of each folder, so a reload or leaving Files loses none
  const unsent = keptWords("folder-chat");
  let gen = 0;
  let trail: ReadonlyArray<{ id: string; name?: string }> = [];
  let me = "";
  // one key for one thing said, so trying again after a lost answer makes one chat and not two
  let key = { of: "", id: "" };

  const terminal = createTerminalChats({ ctx: o.ctx, changed: o.changed });
  let root = "";
  let away = false;
  /** Where the folder is, and who can open it: undefined until it is read, "" when there is nothing to say. */
  let place = "";
  let open: string | undefined;

  const field = (): HTMLTextAreaElement | null => dock?.querySelector("textarea") ?? null;

  function list(): string {
    if (failed) return `<p class="ds7">The chats here could not be read. <button class="lk" data-c="retry">Try again</button></p>`;
    return chats ? headHtml(chats, me, o.ctx().now(), shown) : "";
  }

  function paintList(): void {
    const at = box?.querySelector("[data-list]");
    if (at) at.innerHTML = list(); // standard-ok: every value in list() goes through esc()
  }

  function paintSend(): void {
    const b = dock?.querySelector<HTMLButtonElement>("[data-c=send]");
    const ready = !sending && (chats === null || who.length > 0) && (field()?.value.trim() ?? "") !== "";
    b?.classList.toggle("off", !ready);
    b?.setAttribute("aria-disabled", String(!ready));
    const note = dock?.querySelector("[data-note]");
    if (note) note.textContent = boxNote(said, chats === null ? null : who);
  }

  function paintWho(): void {
    const s = dock?.querySelector("select");
    if (!s) return;
    // what they chose before the list was read again stays chosen
    const list = offered(who, root !== "" || away);
    const was = list.some((w) => w.id === s.value) ? s.value : lastWho();
    s.innerHTML = options(list, lastWho()); // standard-ok: options() puts every value through esc()
    if (list.some((w) => w.id === was)) s.value = was;
    s.hidden = list.length < 2;
    const later = dock?.querySelector<HTMLElement>("[data-later]");
    if (later) later.hidden = list.length === who.length;
  }

  function build(doc: Document): { head: HTMLElement; foot: HTMLElement } {
    const head = doc.createElement("div");
    head.className = "fchats";
    head.innerHTML = `<p class="fcw"><span data-where hidden></span><span data-who hidden></span><span data-proj hidden><button class="lk" data-c="project">Make a project from this folder</button> <span role="status" data-said></span></span></p><div data-list></div><div data-term></div>`; // standard-ok: fixed markup
    head.addEventListener("click", press);
    const el = doc.createElement("div");
    el.className = "fchats fcdock";
    const label = `What should we do in ${o.name()}?`;
    el.innerHTML = `<div class="v-box"><div class="cx-words"><textarea class="field" rows="2" placeholder="${esc(label)}" aria-label="${esc(label)}" autocomplete="off"></textarea></div><div class="cx-tools"><span class="fcadd"><button class="ib" data-c="plus" aria-label="Add" title="Add" aria-haspopup="menu" aria-expanded="false">${PLUS}</button></span><select aria-label="Who answers" hidden></select><span class="cx-gap"></span><button class="send off" data-c="send" aria-label="Send" title="Send" aria-disabled="true">${UP}</button></div></div><p class="ds7 fcn" role="status" data-note></p><p class="ds7 fcn" data-later hidden>ChatGPT in a folder on a computer comes later.</p>`; // standard-ok: the folder's name goes through esc()
    const words = el.querySelector("textarea")!;
    words.value = unsent.get(id) ?? "";
    el.addEventListener("input", () => {
      unsent.set(id, words.value);
      said = "";
      paintSend();
    });
    el.addEventListener("keydown", (e) => {
      // Escape closes the plus's two lines, then leaves the box, not the folder
      if (e.key === "Escape" && el.querySelector(".mn7")) {
        e.stopPropagation();
        closeAdd();
        el.querySelector<HTMLElement>("[data-c=plus]")?.focus();
        return;
      }
      if (e.key === "Escape" && (e.target as HTMLElement).tagName === "TEXTAREA") {
        e.stopPropagation();
        (e.target as HTMLElement).blur();
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && (e.target as HTMLElement).tagName === "TEXTAREA") {
        e.preventDefault();
        void send();
      }
    });
    el.addEventListener("click", press);
    const plus = el.querySelector<HTMLElement>(".fcadd")!;
    // a press anywhere else takes the two lines away; a press on one must not first take the keyboard from them
    plus.addEventListener("mousedown", (e) => e.preventDefault());
    plus.addEventListener("focusout", (e) => {
      if (!plus.contains(e.relatedTarget as globalThis.Node | null)) closeAdd();
    });
    return { head, foot: el };
  }

  function closeAdd(): void {
    const menu = dock?.querySelector(".fcadd .mn7");
    const plus = dock?.querySelector<HTMLElement>("[data-c=plus]");
    if (!menu || !plus) return;
    // the keyboard goes back to the plus first: taking a focused line out of the page would close the menu a second time
    if (menu.contains(menu.ownerDocument.activeElement)) plus.focus({ preventScroll: true });
    menu.remove();
    plus.setAttribute("aria-expanded", "false");
  }

  function openAdd(): void {
    const at = dock?.querySelector(".fcadd");
    if (!at) return;
    if (at.querySelector(".mn7")) return closeAdd();
    at.insertAdjacentHTML("beforeend", `<div class="mn7" role="menu" aria-label="Add"><button role="menuitem" data-c="add">${PLUS}<span>Add files</span></button><button role="menuitem" data-c="find">${FIND}<span>Find a file</span></button></div>`); // standard-ok: fixed markup
    at.querySelector("[data-c=plus]")?.setAttribute("aria-expanded", "true");
    at.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }

  function findTyped(): void {
    const words = field()?.value.trim();
    if (words) return o.find(words);
    said = "Type the file's name, then choose Find a file.";
    paintSend();
    field()?.focus();
  }

  function press(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-c]");
    if (!b) return;
    if (b.dataset["c"] === "send") void send();
    else if (b.dataset["c"] === "plus") openAdd();
    else if (b.dataset["c"] === "add") {
      closeAdd();
      o.add();
    } else if (b.dataset["c"] === "find") {
      closeAdd();
      findTyped();
    }
    else if (b.dataset["c"] === "open") o.ctx().onOpen({ kind: "chat", id: b.dataset["id"] ?? "" });
    else if (b.dataset["c"] === "retry") void load();
    else if (b.dataset["c"] === "project") void makeProject();
    else {
      shown += MORE;
      paintList();
    }
  }

  async function send(): Promise<void> {
    const text = field()?.value.trim() ?? "";
    if (!text || sending || (chats !== null && !who.length)) return;
    const folderId = id;
    const to = dock?.querySelector("select")?.value || offered(who, root !== "" || away)[0]?.id || "";
    sending = true;
    said = "";
    paintSend();
    try {
      if (key.of !== `${folderId}\n${to}\n${text}`) key = { of: `${folderId}\n${to}\n${text}`, id: crypto.randomUUID() };
      const made = (await o.ctx().data.act("files.place.startChat", { folderId, to, text, key: key.id })) as { thread?: { threadId?: string } } | null;
      const threadId = made?.thread?.threadId;
      if (!threadId) throw new Error("no chat was made");
      keepWho(to);
      sending = false;
      key = { of: "", id: "" };
      unsent.delete(folderId);
      if (folderId !== id) return;
      const f = field();
      if (f) f.value = "";
      paintSend();
      o.ctx().onOpen({ kind: "chat", id: threadId });
    } catch (e) {
      sending = false;
      if (folderId !== id) return;
      // the words stay in the box
      said = (e as { sentence?: string }).sentence ?? "That did not go. Try again.";
      paintSend();
    }
  }

  /** A project with this folder's name, and one private chat in it where the Assistant reads the folder. The same keys on a second press, so nothing is made twice. */
  let making = false;
  async function makeProject(): Promise<void> {
    const folderId = id;
    const name = trail[trail.length - 1]?.name ?? "";
    if (making || !name) return;
    const say = (words: string): void => {
      const at = box?.querySelector("[data-said]");
      if (at && folderId === id) at.textContent = words;
    };
    making = true;
    say("Making the project");
    try {
      const made = (await o.ctx().data.act("files.place.makeProject", { name, key: `folder-project:${folderId}` })) as { projectId?: string } | null;
      if (!made?.projectId) throw new Error("no project was made");
      const chat = (await o.ctx().data.act("files.place.projectChat", { folderId, projectId: made.projectId, key: `folder-read:${folderId}` })) as { thread?: { threadId?: string } } | null;
      const threadId = chat?.thread?.threadId;
      if (!threadId) throw new Error("no chat was made");
      // said the ordinary way, so the Assistant is the one who answers (a chat's first words given at its start call nobody)
      await o.ctx().data.act("files.place.projectAsk", { threadId, text: READ_FIRST, key: `folder-ask:${folderId}` });
      say("");
      if (folderId === id) o.ctx().onOpen({ kind: "chat", id: threadId });
    } catch (e) {
      say((e as { sentence?: string }).sentence ?? "Couldn't make the project. Try again.");
    } finally {
      making = false;
    }
  }

  async function load(): Promise<void> {
    const g = ++gen;
    const folderId = id;
    failed = false;
    const was = `${known(folderId)} ${has(folderId)}`;
    try {
      const [r, w, you] = await Promise.all([o.ctx().data.get("files.place.chats", { folderId }), o.ctx().data.get("files.place.who", {}), o.ctx().data.get("session.me").catch(() => null)]); // standard-ok: with no name of their own, the row says their name
      if (g !== gen) return;
      chats = (r as { threads?: FolderChat[] } | null)?.threads ?? [];
      who = (w as Who[] | null) ?? [];
      me = (you as { id?: string } | null)?.id ?? "";
    } catch {
      if (g !== gen) return;
      failed = true;
    }
    paintWho();
    paintList();
    paintSend();
    if (was !== `${known(folderId)} ${has(folderId)}`) o.changed();
    await where(g);
  }

  /** One quiet line: where the folder is, then who can open it or, for a folder that is no project yet, the way to make it one. */
  function paintLine(): void {
    const put = (name: string, html: string): void => {
      const at = box?.querySelector<HTMLElement>(`[data-${name}]`);
      if (!at) return;
      at.hidden = !html;
      if (name !== "proj" && at.innerHTML !== html) at.innerHTML = html; // standard-ok: the callers put every value through esc()
    };
    // a project on the server is the usual case, so only another place is worth the words
    put("where", open && place === ON_SERVER ? "" : esc(place));
    put("who", open ?? "");
    put("proj", open === "" && canBeProject(trail) ? "show" : "");
  }

  /** Say where the folder is, and find the chats had in it on this computer. */
  async function where(g: number): Promise<void> {
    let drives: Drive[];
    try {
      drives = ((await o.ctx().data.get("files.place.drives", {})) as { mounts?: Drive[] } | null)?.mounts ?? [];
    } catch {
      return; // not known where it is: say nothing about it
    }
    if (g !== gen) return;
    place = whereLine(drives, trail);
    paintLine();
    root = localRoot(drives, trail);
    // a folder on another of their computers has no path here, and is a computer folder all the same
    away = drives.some((m) => m.kind === "local" && trail.some((p) => p.id === m.folderId));
    paintWho();
    terminal.seat(box?.querySelector("[data-term]") ?? null, root);
  }

  const has = (folderId: string): boolean => folderId === id && (!!chats?.length || terminal.has());
  const known = (folderId: string): boolean => folderId === id && (failed || chats !== null);

  return {
    has,
    known,
    seat(slot, foot, folderId, path, who) {
      trail = path;
      if (folderId) usedFolder({ id: folderId, name: path[path.length - 1]?.name ?? "" });
      if (folderId !== id) {
        id = folderId;
        box = dock = null;
        chats = null;
        shown = FEW;
        sending = false;
        said = "";
        gen += 1;
        root = "";
        place = "";
        away = false;
        terminal.seat(null, "");
      }
      if (!slot || !foot || !folderId) return;
      const fresh = !box;
      if (!box || !dock) ({ head: box, foot: dock } = build(slot.ownerDocument));
      open = who;
      paintLine();
      const active = slot.ownerDocument.activeElement;
      slot.append(box);
      foot.append(dock);
      // moving the element drops the keyboard from the box; give it back
      if (active && (box.contains(active) || dock.contains(active))) (active as HTMLElement).focus({ preventScroll: true });
      if (fresh) {
        paintSend();
        void load();
      }
      else terminal.seat(box.querySelector("[data-term]"), root);
    },
    refresh() {
      if (id && box) void load();
    },
    unmount() {
      gen += 1;
      box = dock = null;
      id = "";
    },
  };
}
