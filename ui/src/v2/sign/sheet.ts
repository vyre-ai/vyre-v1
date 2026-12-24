// The window of a signature request: who signs, a message, how long the link lasts; then each person's link. Ported from the approved window (prototype/vyre-v1.html, the send sheet).
import type { SurfaceCtx } from "../surface.ts";
import { closestEl, esc as E, icon, setMarkup } from "../view/dom.ts";
import { blankSigner, first } from "./model.ts";
import type { SentLink } from "./model.ts";
import { sendDraft } from "./draft.ts";
import type { Draft, Sent } from "./draft.ts";

const X = icon('<path d="M4 4l8 8M12 4l-8 8"/>');
const COPY = icon('<rect x="5.5" y="5.5" width="8" height="8" rx="2"/><path d="M10.5 5.5v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h1"/>');
const COPIED_MS = 2200;

export interface Sheet {
  paint(): void;
  close(): void;
}

/** One window on the page's top layer. `body` draws it; a repaint keeps the cursor where it was. */
function windowOn(host: HTMLElement, label: string, body: () => string, press: (a: string, n: number) => void, closed: () => void): Sheet & { el: HTMLDialogElement; focus(k: string): void } {
  const el = document.createElement("dialog");
  el.className = "v2-sign sgn-dlg";
  el.setAttribute("aria-label", label);
  const field = (k: string): HTMLElement | null => el.querySelector<HTMLElement>(`[data-f="${k}"]`);
  const paint = (): void => {
    const at = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
    const k = at?.dataset["f"];
    const text = at instanceof HTMLInputElement && at.type === "text" ? ([at.selectionStart, at.selectionEnd] as const) : null;
    setMarkup(el, body());
    if (!at) return;
    const to = (k ? field(k) : null) ?? el.querySelector<HTMLElement>("[data-main]");
    to?.focus();
    if (text && to instanceof HTMLInputElement) to.setSelectionRange(text[0], text[1]);
  };
  let done = false;
  const close = (): void => {
    if (done) return;
    done = true;
    el.close();
    el.remove();
    closed();
  };
  // the keys belong to the window while it is open: the page and the shell under it must not act on them
  el.addEventListener("keydown", (e) => e.stopPropagation());
  el.addEventListener("cancel", (e) => (e.preventDefault(), close()));
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    const b = closestEl(e.target, "[data-s]");
    if (e.target === el || b?.dataset["s"] === "close") return close();
    if (b) press(b.dataset["s"] ?? "", Number(b.dataset["n"]));
  });
  host.append(el);
  paint();
  el.showModal();
  return { el, paint, close, focus: (k) => field(k)?.focus() };
}

const frame = (title: string, body: string, foot: string): string =>
  `<div class="dh"><h3>${title}</h3><button type="button" class="ib" data-s="close" data-f="x" aria-label="Close">${X}</button></div><div class="db">${body}</div><div class="df"><span class="sp"></span>${foot}</div>`;
const problem = (t: string | undefined): string => (t ? `<p class="bad" role="alert">${E(t)}</p>` : "");

/** Copy buttons with their own "Copied". Where the browser refuses, the link itself is shown to copy by hand. */
function copier(ctx: SurfaceCtx, paint: () => void): { button(l: SentLink): string; press(l: SentLink | undefined): void } {
  let copied = -1;
  const shown = new Set<number>();
  return {
    button: (l) =>
      `<button type="button" class="hm" data-s="copy" data-f="copy${l.index}" data-n="${l.index}" aria-label="Copy link for ${E(l.name)}">${COPY}<span aria-live="polite">${copied === l.index ? "Copied" : "Copy link"}</span></button>` +
      (shown.has(l.index) ? `<input class="lnk" type="text" readonly data-f="link${l.index}" aria-label="Link for ${E(l.name)}" value="${E(l.url)}">` : ""),
    press: (l) => {
      if (!l) return;
      const { index } = l;
      const put = ctx.copy ? ctx.copy(l.url) : Promise.reject(new Error("no clipboard"));
      void put.then(
        () => {
          copied = index;
          ctx.later(COPIED_MS, () => {
            if (copied === index) copied = -1;
            paint();
          });
          paint();
        },
        () => (shown.add(index), paint()),
      );
    },
  };
}

const person = (l: SentLink, on: boolean, says: string, right: string): string =>
  `<li class="row"><span class="dot${on ? " ok" : ""}"></span><span class="who"><b>${E(l.name)}</b><small>${E(says)}</small></span>${right}</li>`;

/** What each person got: an email, their turn later, or only a link to copy. */
function sentRows(s: Sent, oneByOne: boolean, button: (l: SentLink) => string): string {
  const mails = s.emailed.length > 0;
  return s.links
    .map((l, i) => {
      const before = oneByOne && i > 0 ? first(s.links[i - 1]?.name ?? "") : "";
      if (l.email && s.emailed.includes(l.email)) return person(l, true, `Emailed ${l.email}`, button(l));
      if (before && mails && l.email) return person(l, false, `Gets the link when ${before} has signed`, "");
      return person(l, false, before ? `Signs after ${before}` : "Copy the link and send it", button(l));
    })
    .join("");
}

export function openSendSheet(host: HTMLElement, ctx: SurfaceCtx, of: { fileId: string; recordId?: string; name: string }, d: Draft, closed: () => void): Sheet {
  const row = (i: number): string => {
    const r = d.rows[i];
    if (!r) return "";
    const p = d.problems.find((x) => x.key === r.key)?.text;
    return `<li class="row edit"><span class="ord">${i + 1}</span><input type="text" data-f="name${r.key}" data-k="${r.key}" data-w="name" aria-label="Signer ${i + 1} name" placeholder="Name" autocomplete="off" maxlength="200" value="${E(r.name)}"><input type="text" inputmode="email" autocapitalize="none" spellcheck="false" data-f="email${r.key}" data-k="${r.key}" data-w="email" aria-label="Signer ${i + 1} email" placeholder="Email (optional)" autocomplete="off" maxlength="320" value="${E(r.email)}">${d.rows.length > 1 ? `<button type="button" class="ib" data-s="remove" data-n="${i}" aria-label="Remove signer ${i + 1}">${X}</button>` : ""}${problem(p)}</li>`;
  };
  const form = (): string =>
    frame(
      "Send for signature",
      `<p class="file">${E(of.name)}</p><h4>Who signs</h4><ul>${d.rows.map((_, i) => row(i)).join("")}</ul>${problem(d.problems.find((p) => p.key === null)?.text)}
      <button type="button" class="hm add" data-s="add" data-f="add">Add a signer</button>
      ${d.rows.length > 1 ? `<label class="line"><span>One after another</span><input type="checkbox" role="switch" class="sw" data-f="order" data-w="order"${d.oneByOne ? " checked" : ""}></label>` : ""}
      <div class="sep"></div>
      <label class="msg"><span>Message</span><textarea rows="2" maxlength="1000" data-f="msg" data-w="message" placeholder="Optional">${E(d.message)}</textarea></label>
      <label class="line"><span>Days the link lasts</span><input type="text" inputmode="numeric" maxlength="3" class="days" data-f="days" data-w="days" value="${E(d.days)}"></label>${problem(d.daysProblem)}
      ${problem(d.error)}${d.held ? `<button type="button" class="hm add" data-s="anyway">Send this one anyway</button>` : ""}`,
      `<button type="button" class="hm sec" data-s="close" data-f="cancel">Cancel</button><button type="button" class="hm pri" data-s="send" data-f="send" data-main${d.busy ? ' aria-disabled="true"' : ""}>${d.busy ? "Sending" : "Send"}</button>`,
    );
  const after = (s: Sent): string =>
    frame("Sent", `<p class="file">${E(of.name)}</p><ul>${sentRows(s, d.oneByOne, copy.button)}</ul>${s.notice ? `<p class="note">${E(s.notice)}</p>` : ""}`, `<button type="button" class="hm pri" data-s="close" data-f="done" data-main>Done</button>`);
  const paint = (): void => win.paint();
  const copy = copier(ctx, () => paint());
  const press = (a: string, n: number): void => {
    if (a === "copy") return copy.press(d.sent?.links.find((l) => l.index === n));
    if (d.busy) return;
    if (a === "add") {
      const s = blankSigner();
      d.rows.push(s);
      paint();
      win.focus(`name${s.key}`);
    } else if (a === "remove") {
      d.rows.splice(n, 1);
      paint();
      win.focus(`name${d.rows[Math.min(n, d.rows.length - 1)]?.key ?? ""}`);
    } else if (a === "send" || a === "anyway") void sendDraft(ctx, of, d, a === "anyway", paint);
  };
  const win = windowOn(host, "Send for signature", () => (d.sent ? after(d.sent) : form()), press, closed);
  win.el.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    const w = t.dataset["w"];
    if (w === "message" || w === "days") d[w] = t.value;
    else if (w === "order") d.oneByOne = t.checked;
    else if (w === "name" || w === "email") {
      const r = d.rows.find((x) => x.key === t.dataset["k"]);
      if (r) r[w] = t.value;
    }
  });
  win.el.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || !(e.target instanceof HTMLInputElement) || e.target.type !== "text" || !e.target.dataset["w"]) return;
    e.preventDefault();
    press("send", 0);
  });
  if (!d.sent) win.focus(`name${d.rows[0]?.key ?? ""}`);
  return win;
}

/** After a reminder: the person's new link, and whether it was emailed. */
export function openLinkSheet(host: HTMLElement, ctx: SurfaceCtx, s: Sent, closed: () => void): Sheet {
  const paint = (): void => win.paint();
  const copy = copier(ctx, () => paint());
  const win = windowOn(
    host,
    "Reminded",
    () => frame(s.emailed.length > 0 ? "Reminded" : "New link", `<ul>${sentRows(s, false, copy.button)}</ul>${s.notice ? `<p class="note">${E(s.notice)}</p>` : ""}<p class="note">The old link no longer works.</p>`, `<button type="button" class="hm pri" data-s="close" data-f="done" data-main>Done</button>`),
    (a, n) => a === "copy" && copy.press(s.links.find((l) => l.index === n)),
    closed,
  );
  win.focus("done");
  return win;
}
