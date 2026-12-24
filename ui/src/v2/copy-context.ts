// "Copy context": one press copies the one page of a chat (chat.transcript.brief), the icon turns into a check, and a small note under the button says so. No window opens.
// The page holds words from outside, so everything here is set as text only.
import type { Copy } from "./copy.ts";

export interface CopyContext {
  /** The button that was pressed: the note opens under it. */
  anchor: HTMLElement;
  /** Absent: the host has no clipboard to give, so the page is shown to copy by hand. */
  copy: Copy | undefined;
  /** Reads the page. Rejects with plain words. */
  page(): Promise<string>;
  later(ms: number, fn: () => void): () => void;
}

export const COPY_ICON = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.6"/><path d="M15.5 8.5V7a2.5 2.5 0 0 0-2.5-2.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/></svg>';
const CHECK = "M5 12.5l4.7 4.7L19.5 7";

const EMPTY = "Nothing to copy yet.";

let shut: (() => void) | null = null;

/** Takes the note away, when there is one. */
export const closeCopyNote = (): void => shut?.();

export async function copyContext(o: CopyContext): Promise<void> {
  closeCopyNote();
  const doc = o.anchor.ownerDocument;
  // the place of the press: a redraw may take the button away while the page is being read
  const at = o.anchor.getBoundingClientRect();
  // a chat with nothing saved gives only a title and a line about itself: that is not worth copying, so nothing is put on the clipboard
  const page = o.page().then((t) => {
    if (!/^## /m.test(t)) throw new Error(EMPTY);
    return t;
  });
  const copied = o.copy ? o.copy(page).then(() => true, () => false) : Promise.resolve(false);
  let text: string;
  try {
    text = await page;
  } catch (e) {
    await copied;
    const why = (e as { sentence?: string }).sentence ?? (e as Error).message;
    if (why === EMPTY) show(o, doc, at, EMPTY, "", null, "");
    else show(o, doc, at, "Couldn't make the page.", why, null, "");
    return;
  }
  if (await copied) {
    tick(o);
    show(o, doc, at, "Copied. Paste it into any AI app.", "", "See what was copied", text);
  } else show(o, doc, at, "Your browser blocked the copy.", "", "Open it and copy by hand", text);
}

function tick(o: CopyContext): void {
  const svg = o.anchor.isConnected ? o.anchor.querySelector("svg") : null;
  if (!svg) return;
  const was = Array.from(svg.childNodes);
  const check = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
  check.setAttribute("d", CHECK);
  svg.replaceChildren(check);
  o.anchor.classList.add("v-copied");
  o.later(1800, () => { svg.replaceChildren(...was); o.anchor.classList.remove("v-copied"); });
}

function show(o: CopyContext, doc: Document, at: DOMRect, title: string, detail: string, open: string | null, text: string): void {
  closeCopyNote();
  const note = doc.createElement("div");
  note.className = "v-cpop";
  note.setAttribute("role", "status");
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, words: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);
    el.textContent = words;
    note.append(el);
    return el;
  };
  add("b", title);
  if (detail) add("span", detail);
  let cancel = (): void => {};
  let held = false;
  const arm = (): void => { cancel(); if (!held) cancel = o.later(5000, close); };
  const outside = (e: Event): void => { if (!note.contains(e.target as Node)) close(); };
  const escape = (e: KeyboardEvent): void => { if (e.key === "Escape") close(); };
  const close = (): void => {
    cancel();
    note.remove();
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", escape, true);
    if (shut === close) shut = null;
  };
  if (open) {
    const b = add("button", open);
    b.type = "button";
    b.addEventListener("click", () => {
      held = true;
      cancel();
      b.remove();
      const pre = add("pre", text);
      pre.tabIndex = 0;
      note.classList.add("wide");
      place();
      const sel = doc.getSelection();
      sel?.selectAllChildren(pre);
    });
  }
  // inside the surface, so the tokens and the theme reach it
  (o.anchor.closest(".v2") ?? doc.querySelector(".v2") ?? doc.body).append(note);
  const place = (): void => {
    const w = doc.documentElement.clientWidth;
    note.style.top = `${at.bottom + 8}px`;
    note.style.left = `${Math.max(12, Math.min(w - note.offsetWidth - 12, at.left + at.width / 2 - note.offsetWidth / 2))}px`;
  };
  place();
  note.addEventListener("mouseenter", () => cancel());
  note.addEventListener("mouseleave", arm);
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("keydown", escape, true);
  shut = close;
  arm();
}
