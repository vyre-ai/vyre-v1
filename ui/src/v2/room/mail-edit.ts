// A held mail is edited in its own card (port of the approved drawing): To, Subject and the words change where they stand.
// The words are drawn from the short list of lib/clean-mail.ts as nodes, never from markup. What is typed is kept in `state.edits`, so a redraw never takes it away.
import { formattedOf, htmlOf, partsOf } from "../../../../lib/clean-mail.ts";
import type { Part } from "../../../../lib/clean-mail.ts";
import { safeHref } from "../esc.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface MailText {
  to: string[];
  cc: string[];
  subject: string;
  html: string;
}
export interface HeldMail extends MailText {
  holdId: string;
}
/** What was typed over a held mail, and which words it was typed over. */
export interface Edit extends MailText {
  of: string;
  /** Cc was opened on a mail that had none. */
  ccOpen?: boolean;
}
export interface Edits {
  edits?: Record<string, Edit>;
}

const list = (v: string): string[] => v.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
const addresses = (v: unknown): string[] | null => {
  const all = (Array.isArray(v) ? v : []).map((r) => (typeof r === "string" ? r : String((r as { address?: unknown } | null)?.address ?? "")));
  return all.every(Boolean) ? all : null;
};

/** The mail a held call would send, when its card can change all of it without losing anything: nothing for another call, or for words dressed up beyond what an edit keeps. */
export function heldMail(holdId: string, input: Record<string, unknown>): HeldMail | null {
  const to = addresses(input["to"]);
  const cc = addresses(input["cc"]);
  const html = typeof input["html"] === "string" ? input["html"] : "";
  const text = typeof input["text"] === "string" ? input["text"] : "";
  if (!holdId || !to?.length || !cc || (html && formattedOf(html) !== html)) return null;
  return { holdId, to, cc, subject: typeof input["subject"] === "string" ? input["subject"] : "", html: html || formattedOf(htmlOf(text)) };
}

/** A short name for these very words: the editor is drawn anew when they change under it. */
export function versionOf(m: MailText): string {
  let n = 5381;
  for (const c of JSON.stringify([m.to, m.cc, m.subject, m.html])) n = (Math.imul(n, 33) ^ c.codePointAt(0)!) >>> 0;
  return n.toString(36);
}

/** What the person changed, or null when the mail is as it was held. */
export function changes(mail: HeldMail, edit: Edit | undefined): Partial<MailText> | null {
  if (!edit || edit.of !== versionOf(mail)) return null;
  const out: Partial<MailText> = {};
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  if (!same(edit.to, mail.to)) out.to = edit.to;
  if (!same(edit.cc, mail.cc)) out.cc = edit.cc;
  if (edit.subject !== mail.subject) out.subject = edit.subject;
  if (edit.html !== mail.html) out.html = edit.html;
  return Object.keys(out).length ? out : null;
}

const node = (p: Part): VNode | string => {
  if (typeof p === "string") return p;
  if (p.tag === "br") return h("br", null);
  const href = p.tag === "a" ? safeHref(p.href ?? "") : null;
  const words = (x: Part): string => (typeof x === "string" ? x : x.of.map(words).join(""));
  // a link whose words are not its address shows the address after them (mail-edit.css)
  const else_ = href !== null && ![href, `mailto:${words(p)}`].includes(words(p)) && href !== `mailto:${words(p)}`;
  return h(p.tag, href !== null ? { attrs: { href, rel: "noopener noreferrer nofollow" }, ...(else_ ? { data: { else: "1" } } : {}) } : null, ...p.of.map(node));
};

const TOOLS: [string, string, string][] = [["bold", "B", "Bold"], ["italic", "I", "Italic"], ["createLink", "Link", "Link"], ["insertUnorderedList", "List", "List"], ["undo", "Undo", "Undo"]];

export function editorView(task: string, mail: HeldMail, edit: Edit | undefined, toolIcon: (name: string) => VNode | null): VNode {
  const of = versionOf(mail);
  const now = edit?.of === of ? edit : mail;
  const cc = mail.cc.length > 0 || edit?.of === of && edit.ccOpen === true;
  const field = (name: "to" | "cc" | "subject", label: string, value: string, extra?: VNode | null, hidden?: boolean): VNode =>
    h(extra ? "div" : "label", { cls: "r", ...(hidden ? { attrs: { hidden: "" } } : {}), data: { row: name } }, h("span", null, label), h("input", { attrs: { id: `ed-${name}-${task}`, type: "text", value, "aria-label": label, spellcheck: "false", autocomplete: "off", ...(name === "subject" ? {} : { inputmode: "email" }) }, data: { field: name } }), extra ?? null);
  return h(
    "div",
    { cls: "ed", data: { ed: task, of, key: `ed:${task}:${of}` } },
    field("to", "To", now.to.join(", "), mail.cc.length ? null : h("button", { cls: "addcc", attrs: { type: "button", title: "Add Cc", ...(cc ? { hidden: "" } : {}) }, data: { addcc: "1" } }, "Cc")),
    field("cc", "Cc", now.cc.join(", "), null, !cc),
    field("subject", "Subject", now.subject),
    h("div", { cls: "tx", attrs: { contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": "The words" }, data: { typed: "1" } }, ...partsOf(now.html).map(node)),
    h(
      "div",
      { cls: "tools", attrs: { role: "toolbar", "aria-label": "Formatting" }, data: { typed: "1" } },
      TOOLS.map(([cmd, short, label]) => h("button", { cls: `ed-${cmd}`, attrs: { type: "button", "aria-label": label, title: label }, data: { cmd } }, toolIcon(cmd) ?? short)),
      h("input", { cls: "edlink", attrs: { type: "url", placeholder: "Web address, then Enter", "aria-label": "Web address", hidden: "" } }),
    ),
  );
}

const read = (ed: HTMLElement): Edit => {
  const value = (name: string): string => ed.querySelector<HTMLInputElement>(`[data-field="${name}"]`)?.value ?? "";
  const opened = ed.querySelector<HTMLElement>(`[data-row="cc"]`)?.hidden === false;
  return { ...(opened ? { ccOpen: true } : {}), of: ed.dataset["of"] ?? "", to: list(value("to")), cc: list(value("cc")), subject: value("subject"), html: formattedOf(ed.querySelector(".tx")?.innerHTML ?? "") };
};

/** The editor presses and typing, for whichever screen the card stands on. Returns how to stop. */
export function bindEditor(root: HTMLElement, state: Edits): () => void {
  const doc = root.ownerDocument;
  /** The words that were picked when Link was pressed: typing the address takes the pick away. */
  let picked: Range | null = null;
  const at = (e: Event): HTMLElement | null => (e.target as HTMLElement).closest?.("[data-ed]") ?? null;
  const keep = (ed: HTMLElement): void => void ((state.edits ??= {})[ed.dataset["ed"]!] = read(ed));
  const onInput = (e: Event): void => {
    const ed = at(e);
    if (ed && !(e.target as HTMLElement).classList.contains("edlink")) keep(ed);
  };
  /** Only words come in: a pasted page would bring its pictures and dress with it. */
  const onPaste = (e: ClipboardEvent | DragEvent): void => {
    if (!(e.target as HTMLElement).closest?.("[data-ed] .tx")) return;
    e.preventDefault();
    const from = "clipboardData" in e ? e.clipboardData : (e as DragEvent).dataTransfer;
    doc.execCommand("insertText", false, from?.getData("text/plain") ?? "");
  };
  const onDown = (e: Event): void => {
    // a tool works on the words that are picked, so the press must not take the pick
    if ((e.target as HTMLElement).closest?.("[data-ed] [data-cmd]")) e.preventDefault();
  };
  /** The bar under the words folds away when the cursor leaves them, and Send would slide out from under the finger: a press on the card's own buttons leaves the cursor where it is. */
  const onHold = (e: Event): void => {
    const card = (e.target as HTMLElement).closest?.("button")?.closest(".askc");
    if (card && !at(e) && card.querySelector("[data-ed]")?.contains(doc.activeElement)) e.preventDefault();
  };
  const onClick = (e: Event): void => {
    const ed = at(e);
    const b = (e.target as HTMLElement).closest?.<HTMLElement>("[data-cmd]");
    if (!ed) return;
    const more = (e.target as HTMLElement).closest<HTMLElement>("[data-addcc]");
    if (more) {
      const row = ed.querySelector<HTMLElement>(`[data-row="cc"]`)!;
      row.hidden = false;
      more.hidden = true;
      row.querySelector("input")!.focus();
      keep(ed);
      return;
    }
    // a link in words being edited is not followed
    if ((e.target as HTMLElement).closest("a")) e.preventDefault();
    if (!b) return;
    const cmd = b.dataset["cmd"]!;
    const box = ed.querySelector<HTMLInputElement>(".edlink")!;
    if (cmd === "createLink") {
      const pick = doc.getSelection();
      picked = pick?.rangeCount && !pick.isCollapsed && ed.querySelector(".tx")!.contains(pick.anchorNode) ? pick.getRangeAt(0).cloneRange() : null;
      box.hidden = !picked;
      if (picked) box.focus();
      return;
    }
    doc.execCommand(cmd);
    keep(ed);
  };
  const onKey = (e: KeyboardEvent): void => {
    const box = e.target as HTMLInputElement;
    const ed = at(e);
    if (!ed || !box.classList?.contains("edlink") || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopPropagation();
    const typed = box.value.trim();
    const href = safeHref(/^[a-z]+:/i.test(typed) ? typed : `https://${typed}`);
    box.hidden = true;
    box.value = "";
    if (e.key === "Escape" || !typed || !href || !picked) return;
    ed.querySelector<HTMLElement>(".tx")!.focus();
    const pick = doc.getSelection()!;
    pick.removeAllRanges();
    pick.addRange(picked);
    doc.execCommand("createLink", false, href);
    keep(ed);
  };
  const on: [string, EventListener][] = [["input", onInput], ["paste", onPaste as EventListener], ["drop", onPaste as EventListener], ["pointerdown", onDown], ["mousedown", onHold], ["click", onClick], ["keydown", onKey as EventListener]];
  for (const [name, f] of on) root.addEventListener(name, f);
  return () => {
    for (const [name, f] of on) root.removeEventListener(name, f);
  };
}
