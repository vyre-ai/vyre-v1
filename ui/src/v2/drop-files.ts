// Files pasted or dropped onto a chat, handed to the same place the plus button fills. Pasted words stay words.

/** What a drag held over a chat says: where the file would go, or why this chat takes none. */
export interface Over {
  words: string;
  ok: boolean;
}
/** A chat that says what a drag over it would do. Without it, files are taken and nothing is drawn. */
export interface Place {
  /** null when this is not a place for files right now: whatever surrounds it may answer. */
  over(): Over | null;
  /** Something that could not be added, said plainly. */
  say(sentence: string): void;
}

export const NO_FOLDERS = "A folder can not be added. Open it and choose the files inside.";
/** A drag held still still reports itself several times a second, so silence this long means it is gone (Escape, or out of the window). */
const GONE_MS = 700;
/** A leave is often just the next message under the pointer: wait this long for the drag to report itself again, so nothing flickers. */
const LEFT_MS = 100;

/** The files of a drop, without folders: a browser lists a folder as a file that can not be read. */
function dropped(t: DataTransfer | null): { files: File[]; folder: boolean } {
  const all = Array.from(t?.files ?? []);
  const items = Array.from(t?.items ?? []).filter((i) => i.kind === "file");
  const isFolder = items.map((i) => !!i.webkitGetAsEntry?.()?.isDirectory);
  return { files: all.filter((_, n) => !isFolder[n]), folder: isFolder.includes(true) };
}

/** Calls `fn` once after `ms`, unless the returned cancel is called first. */
export type After = (ms: number, fn: () => void) => () => void;
const soon: After = (ms, fn) => {
  let wanted = true;
  AbortSignal.timeout(ms).addEventListener("abort", () => {
    if (wanted) fn();
  });
  return () => {
    wanted = false;
  };
};

/** The soft layer over the chat. It never takes the pointer, so the drag goes on underneath it. */
function veil(root: HTMLElement, after: After): { show(o: Over): void; hideIn(ms: number): void; hide(): void } {
  let el: HTMLElement | null = null;
  let cancel = (): void => {};
  const hide = (): void => {
    cancel();
    el?.remove();
    el = null;
  };
  const hideIn = (ms: number): void => {
    cancel();
    cancel = after(ms, hide);
  };
  return {
    hide,
    hideIn(ms) {
      if (el) hideIn(ms);
    },
    show(o) {
      el ??= root.ownerDocument.createElement("div");
      // not part of what the chat draws: its redraw leaves it where it is (morph.ts)
      el.setAttribute("data-kept", "");
      el.className = o.ok ? "v2-drop" : "v2-drop no";
      el.setAttribute("role", "status");
      if (el.textContent !== o.words) el.textContent = o.words;
      // a surface that redraws itself whole takes the layer with it: put it back
      if (el.parentNode !== root) root.appendChild(el);
      hideIn(GONE_MS);
    },
  };
}

/** `add` answers false when this place takes no files; it says so itself. */
export function filesIn(root: HTMLElement, add: (files: File[]) => boolean, place?: Place, after: After = soon): () => void {
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
  const layer = veil(root, after);
  const paste = (e: Event): void => {
    const c = (e as ClipboardEvent).clipboardData;
    const files = Array.from(c?.files ?? []);
    if (!c || !files.length || e.defaultPrevented) return;
    // a copied file brings its own name as text; any other text means the person is pasting words
    const names = new Set(files.map((f) => f.name));
    if (c.getData("text/plain").split(/\r?\n/).some((line) => line.trim() && !names.has(line.trim()))) return;
    e.preventDefault();
    add(files);
  };
  const over = (e: Event): void => {
    if (!hasFiles(e as DragEvent)) return;
    // somebody inside this place already took the drag: only their words show
    const taken = e.defaultPrevented;
    e.preventDefault();
    const o = taken ? null : (place?.over() ?? null);
    if (o) layer.show(o);
    else layer.hide();
  };
  const leave = (e: Event): void => {
    const to = (e as DragEvent).relatedTarget as Node | null;
    if (!to || !root.contains(to)) layer.hideIn(LEFT_MS);
  };
  const drop = (e: Event): void => {
    layer.hide();
    if (e.defaultPrevented || !hasFiles(e as DragEvent)) return;
    e.preventDefault();
    const got = dropped((e as DragEvent).dataTransfer);
    if (got.files.length) add(got.files);
    // after the files, so that adding them does not wipe the sentence
    if (got.folder) place?.say(NO_FOLDERS);
  };
  const on: [string, (e: Event) => void][] = [["paste", paste], ["dragover", over], ["dragleave", leave], ["drop", drop]];
  for (const [type, f] of on) root.addEventListener(type, f);
  return () => {
    layer.hide();
    for (const [type, f] of on) root.removeEventListener(type, f);
  };
}
