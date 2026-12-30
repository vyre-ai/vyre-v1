// The one quiet line on the page. It says how old chats are coming in (how many of how many, and at the end the names of those that did not come), and what Vyre changed by itself, with Undo. It stands on the page itself, so it stays while the person moves between screens.
import { addHtml } from "./shell/dom.ts";
import { ic } from "./shell/util.ts";

export interface Coming {
  total: number;
  in: number;
  state: "running" | "waiting" | "ended";
  /** What the chats that did not come are called. */
  missed: readonly string[];
  again(): void;
}

/** Something Vyre changed by itself, in one sentence, and how to take it back. */
export interface Changed {
  words: string;
  undo(): void;
}

let now: Coming | null = null;
let changed: Changed | null = null;
const watching = new Set<(c: Coming | null) => void>();
/** Chats that came in, but not whole: by chat, the name and what stayed behind. Kept beside the progress line, so that a new line never wipes them. Only dismissing does. */
const cut = new Map<string, string>();

export const leftNotes = (): string[] => [...cut.values()];

export function noteLeft(chat: string, line: string): void {
  cut.set(chat, line);
  for (const fn of watching) fn(now);
}

export function clearLeft(): void {
  cut.clear();
  for (const fn of watching) fn(now);
}

export function tell(c: Coming | null): void {
  now = c;
  for (const fn of watching) fn(c);
}

export function tellChanged(c: Changed | null): void {
  changed = c;
  for (const fn of watching) fn(now);
}

export function watch(fn: (c: Coming | null) => void): () => void {
  watching.add(fn);
  fn(now);
  return () => void watching.delete(fn);
}

const chats = (n: number): string => (n === 1 ? "1 chat" : `${n} chats`);

function draw(box: HTMLElement, c: Coming | null): void {
  box.replaceChildren();
  box.hidden = !c && !changed && !cut.size;
  const doc = box.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.className = cls;
    e.textContent = text; // a chat is named by the person or by a file: only ever text
    return e;
  };
  const press = (cls: string, text: string, fn: () => void): HTMLButtonElement => {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  };
  const dismiss = (fn: () => void): HTMLButtonElement => {
    const x = press("v2-coming-x", "", fn);
    x.setAttribute("aria-label", "Dismiss");
    x.title = "Dismiss";
    addHtml(x, "beforeend", ic("close")); // our own drawing, no words from anyone
    return x;
  };
  if (changed) {
    const line = el("div", "v2-coming-h");
    line.append(el("span", "", changed.words), press("v2-coming-u", "Undo", changed.undo), dismiss(() => tellChanged(null)));
    box.append(line);
  }
  const notes = (): void => {
    if (!cut.size) return;
    const list = el("ul", "v2-coming-l v2-coming-cut");
    list.append(...leftNotes().map((words) => el("li", "", words)));
    box.append(list);
  };
  if (!c) {
    if (!cut.size) return;
    const line = el("div", "v2-coming-h");
    line.append(el("span", "", "Not everything came in."), dismiss(clearLeft));
    box.append(line);
    return notes();
  }
  const head = el("div", "v2-coming-h");
  const count = `${c.in} of ${chats(c.total)}`;
  const words =
    c.state === "running" ? count
    : c.state === "waiting" ? `${count}. Trying the rest again soon.`
    : c.missed.length ? `${chats(c.missed.length)} did not come.`
    : c.total === 1 ? "1 chat is in." : `All ${c.total} chats are in.`;
  head.append(el("span", "", words));
  box.append(head);
  if (c.state !== "ended") return notes();
  if (c.missed.length) {
    const list = el("ul", "v2-coming-l");
    list.append(...c.missed.map((name) => el("li", "", name)));
    box.append(list, press("v2-coming-b", "Try again", () => c.again()));
  }
  notes();
  head.append(
    dismiss(() => {
      cut.clear();
      tell(null);
    }),
  );
}

export function mountComing(on: HTMLElement, theme: "light" | "dark"): () => void {
  const box = on.ownerDocument.createElement("div");
  box.className = "v2 v2-coming";
  box.dataset["theme"] = theme;
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "off");
  on.append(box);
  const stop = watch((c) => draw(box, c));
  return () => {
    stop();
    box.remove();
  };
}
