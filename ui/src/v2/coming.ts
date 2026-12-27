// The one quiet line about old chats that are still coming in: how many of how many, and at the end the names of those that did not come. It stands on the page itself, so it stays while the person moves between screens.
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

let now: Coming | null = null;
const watching = new Set<(c: Coming | null) => void>();

export function tell(c: Coming | null): void {
  now = c;
  for (const fn of watching) fn(c);
}

export function watch(fn: (c: Coming | null) => void): () => void {
  watching.add(fn);
  fn(now);
  return () => void watching.delete(fn);
}

const chats = (n: number): string => (n === 1 ? "1 chat" : `${n} chats`);

function draw(box: HTMLElement, c: Coming | null): void {
  box.replaceChildren();
  box.hidden = !c;
  if (!c) return;
  const doc = box.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.className = cls;
    e.textContent = text; // a chat is named by the person or by a file: only ever text
    return e;
  };
  const head = el("div", "v2-coming-h");
  const count = `${c.in} of ${chats(c.total)}`;
  const words =
    c.state === "running" ? count
    : c.state === "waiting" ? `${count}. Trying the rest again soon.`
    : c.missed.length ? `${chats(c.missed.length)} did not come.`
    : c.total === 1 ? "1 chat is in." : `All ${c.total} chats are in.`;
  head.append(el("span", "", words));
  box.append(head);
  if (c.state !== "ended") return;
  if (c.missed.length) {
    const list = el("ul", "v2-coming-l");
    list.append(...c.missed.map((name) => el("li", "", name)));
    const again = el("button", "v2-coming-b", "Try again");
    again.type = "button";
    again.addEventListener("click", () => c.again());
    box.append(list, again);
  }
  const close = el("button", "v2-coming-x");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss");
  close.title = "Dismiss";
  addHtml(close, "beforeend", ic("close")); // our own drawing, no words from anyone
  close.addEventListener("click", () => tell(null));
  head.append(close);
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
