// The work rows go to the side and back where they can be followed: a copy of each row moves from its old place to its
// new one while the real row waits unseen. Only rows are copied and only their place changes, so nothing ever grows
// and no row changes width in the air: the copy keeps the width it had where it started. The side slides in, and its
// old surface slides away on close without any row, so nothing is ever shown twice. A press during the slide carries
// on from where the side and its rows are at that moment, so nothing jumps and two sides never overlap.
// Rows do not fly on a narrow screen, where the side covers the chat. Not with movement turned off.

const NARROW = 901;
const MS = 500;
const EASE = "cubic-bezier(.32,.72,0,1)";

interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}

const rows = (root: HTMLElement): Map<string, HTMLElement> => {
  const home: ParentNode = root.querySelector(".wr-side") ?? root;
  return new Map(Array.from(home.querySelectorAll<HTMLElement>("[data-fly]"), (el) => [el.dataset["fly"]!, el]));
};

/** A placement on the page without any slide transform of the side around it. */
function placeOf(el: HTMLElement): Place {
  const r = el.getBoundingClientRect();
  const moving = el.classList.contains("wr-side") ? el : el.closest<HTMLElement>(".wr-side");
  const t = moving ? el.ownerDocument.defaultView?.getComputedStyle(moving).transform ?? "none" : "none";
  let x = 0;
  let y = 0;
  if (t !== "none") {
    const m = /^matrix\(([^)]+)\)$/.exec(t);
    if (m) {
      const p = m[1]!.split(",").map(Number);
      x = p[4] ?? 0;
      y = p[5] ?? 0;
    }
  }
  return { left: r.left - x, top: r.top - y, width: r.width, height: r.height };
}

/** Where an element is drawn right now, including any slide it is in the middle of. */
const visualOf = (el: HTMLElement): Place => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

function copyOf(row: HTMLElement, at: Place, width: number, id: string): HTMLElement {
  const doc = row.ownerDocument;
  const copy = row.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))]) for (const name of ["id", "data-fly", "data-key", "data-act"]) el.removeAttribute(name);
  const box = doc.createElement("div");
  box.className = "v2-room wr-flight";
  box.dataset["flyId"] = id;
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  Object.assign(box.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${width}px` });
  const wr = box.appendChild(doc.createElement("div"));
  wr.className = "wr";
  if (copy.tagName === "LI") wr.appendChild(doc.createElement("ul")).className = "wr-list";
  (wr.firstElementChild ?? wr).appendChild(copy);
  return box;
}

/** The old side surface, without its rows, left behind to slide away where it stood. */
function ghostOf(side: HTMLElement, at: Place, narrow: boolean): HTMLElement {
  const doc = side.ownerDocument;
  const ghost = doc.createElement("div");
  ghost.className = "v2-room wr-leave";
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
  const panel = side.cloneNode(true) as HTMLElement;
  panel.className = "wk-panel wr-air";
  panel.removeAttribute("id");
  for (const el of [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))]) for (const name of ["id", "data-fly", "data-key", "data-act"]) el.removeAttribute(name);
  for (const row of Array.from(panel.querySelectorAll<HTMLElement>(".wr-item, .wr-line"))) row.remove();
  Object.assign(panel.style, { position: "absolute", inset: "0", width: "100%", height: "100%", animation: "none", background: "var(--screen2)", boxShadow: "inset 1px 0 0 var(--line)" });
  ghost.appendChild(panel);
  const away = narrow ? "translateY(100%)" : "translateX(100%)";
  const slide = ghost.animate([{ transform: "translate(0px, 0px)" }, { transform: away }], { duration: MS, easing: EASE, fill: "forwards" });
  slide.onfinish = slide.oncancel = () => ghost.remove();
  return ghost;
}

/** Call before a redraw of the chat `thread`; call what it returns once the new page stands and is scrolled. */
export function holdFlight(root: HTMLElement, thread: string): () => void {
  const view = root.ownerDocument.defaultView;
  const sameChat = root.dataset["flight"] === thread;
  root.dataset["flight"] = thread;
  const side = sameChat ? root.querySelector<HTMLElement>(".wr-side") : null;
  const wasSide = !!side;
  const leaving = side ? { panel: side, at: visualOf(side) } : null;
  const find = sameChat ? root.querySelector<HTMLElement>(".rm-find") : null;
  const findAt = find ? placeOf(find) : null;
  const from = new Map(sameChat ? Array.from(rows(root), ([id, el]) => [id, visualOf(el)]) : []);
  return () => {
    if (!view || !sameChat) return;
    const nowSideEl = root.querySelector<HTMLElement>(".wr-side");
    const nowSide = !!nowSideEl;
    if (wasSide === nowSide) return;
    if (view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const narrow = view.innerWidth < NARROW;
    const host = root.parentElement ?? root;
    // rows still in the air from the last press: remember where each one is now and put those copies away
    const airborne = new Map<string, Place>();
    for (const box of Array.from(host.querySelectorAll<HTMLElement>(".wr-flight"))) {
      const id = box.dataset["flyId"];
      const item = box.querySelector<HTMLElement>(".wr-item, .wr-line");
      if (id && item) airborne.set(id, visualOf(item));
      box.remove();
    }
    // an old side still sliding away: take it away, and start the new side from where it is now
    let wasLeaving: Place | null = null;
    for (const old of Array.from(host.querySelectorAll<HTMLElement>(".wr-leave"))) {
      wasLeaving = visualOf(old);
      old.remove();
    }
    if (leaving && !nowSide) host.appendChild(ghostOf(leaving.panel, leaving.at, narrow));
    if (nowSide && nowSideEl && wasLeaving && !leaving) {
      const rest = placeOf(nowSideEl);
      const dx = wasLeaving.left - rest.left;
      const dy = wasLeaving.top - rest.top;
      nowSideEl.style.animation = "none";
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        nowSideEl.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }], { duration: MS, easing: EASE });
      }
    }
    if (!narrow && findAt) {
      const nextFind = root.querySelector<HTMLElement>(".rm-find");
      if (nextFind) {
        const at = placeOf(nextFind);
        const dx = findAt.left - at.left;
        const dy = findAt.top - at.top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          nextFind.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }], { duration: MS, easing: EASE });
        }
      }
    }
    if (narrow) return;
    const to = Array.from(rows(root), ([id, row]) => [id, row, placeOf(row)] as const);
    for (const [id, row, at] of to) {
      const was = airborne.get(id) ?? from.get(id);
      if (!was) continue;
      // the copy keeps the width it left with, so its words wrap once and never change in the air
      const box = host.appendChild(copyOf(row, at, was.width, id));
      row.animate([{ opacity: 0 }, { opacity: 0 }], { duration: MS });
      const gone = box.querySelector<HTMLElement>(".wr-item, .wr-line")!.animate([{ transform: `translate(${was.left - at.left}px, ${was.top - at.top}px)` }, { transform: "translate(0px, 0px)" }], { duration: MS, easing: EASE, fill: "both" });
      gone.onfinish = gone.oncancel = () => box.remove();
    }
  };
}
