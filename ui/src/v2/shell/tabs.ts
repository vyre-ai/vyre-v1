// The tabs in the head of the right side (vyre-panes.html): shown from the second tab; those that do not fit stand under "N more".
import type { Stage } from "./stage.ts";
import { esc, ic } from "./util.ts";

const NEW = '<em class="x7-new">new</em>';

export function tabsHtml(st: Stage): string {
  const front = st.panes[1]?.key;
  const one = st.tabs
    .map((p) => {
      const on = p.key === front;
      return `<div class="x7-tab${on ? " on" : ""}" data-tab="${esc(p.key)}"><button data-act="tab" data-key="${esc(p.key)}" aria-current="${on}">${ic(p.icon)}<span class="x7-nm" dir="auto">${esc(p.title)}</span>${p.fresh ? NEW : ""}</button><button class="x7-cl" data-act="tab-x" data-key="${esc(p.key)}" aria-label="${esc("Close " + p.title)}" title="${esc("Close " + p.title)}">${ic("close")}</button></div>`;
    })
    .join("");
  return `<div class="x7-tabs">${one}</div>`;
}

const MORE_ROOM = 112;

const watched = new WeakSet<HTMLElement>();

/** A head is drawn while its window is still moving to its width, so it is measured again whenever the width changes. */
function watch(head: HTMLElement): void {
  const Observer = head.ownerDocument.defaultView?.ResizeObserver;
  if (!Observer || watched.has(head)) return;
  watched.add(head);
  new Observer(() => fitTabs(head)).observe(head);
}

/** Hides the tabs that do not fit, from the end, never the one in front, and lists them under "N more". Safe to run again after every change. */
export function fitTabs(head: HTMLElement): void {
  watch(head);
  const strip = head.querySelector<HTMLElement>(".x7-tabs");
  head.querySelector(".x7-tabmenu")?.remove();
  if (!strip) return;
  strip.querySelector(".x7-tabmore")?.remove();
  const tabs = Array.from(strip.querySelectorAll<HTMLElement>(".x7-tab"));
  tabs.forEach((t) => (t.hidden = false));
  const wide = tabs.map((t) => t.offsetWidth + 2);
  let sum = wide.reduce((a, b) => a + b, 0);
  if (!strip.clientWidth || sum <= strip.clientWidth) return;
  const gone: HTMLElement[] = [];
  for (let i = tabs.length - 1; i >= 0 && sum > strip.clientWidth - MORE_ROOM; i--) {
    const t = tabs[i] as HTMLElement;
    if (t.classList.contains("on")) continue;
    t.hidden = true;
    gone.unshift(t);
    sum -= wide[i] as number;
  }
  if (!gone.length) return;
  const doc = head.ownerDocument;
  const more = doc.createElement("button");
  more.className = "x7-tabmore";
  more.dataset["act"] = "tab-more";
  more.setAttribute("aria-haspopup", "true");
  more.setAttribute("aria-expanded", "false");
  more.textContent = `${gone.length} more`;
  const mark = gone.map((t) => t.querySelector(".x7-new")).find(Boolean);
  if (mark) more.appendChild(mark.cloneNode(true));
  strip.appendChild(more);
  const menu = doc.createElement("div");
  menu.className = "x7-tabmenu";
  menu.hidden = true;
  for (const t of gone) menu.appendChild((t.querySelector('[data-act="tab"]') as HTMLElement).cloneNode(true));
  head.appendChild(menu);
}

/** Shows or puts away the list under "N more". */
export function openMore(head: HTMLElement, open: boolean): void {
  const menu = head.querySelector<HTMLElement>(".x7-tabmenu");
  if (menu) menu.hidden = !open;
  head.querySelector(".x7-tabmore")?.setAttribute("aria-expanded", String(open));
}
