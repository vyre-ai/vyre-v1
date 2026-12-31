// A project's page, composed by an agent from a kit of twelve typed blocks (ported from prototypes/next-canvas/canvas.js).
// The page is a short list of block descriptions; one renderer per type draws each. Asking and arranging change that list only.
// All state lives inside mountCanvas. Values from data go through esc().
import { whoName } from "../../../../lib/who.ts";
import { CastName, castName } from '../cast.ts';
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc as E, face, closestEl, scanFaces, setMarkup } from "./dom.ts";
import type { CBlock, CanvasKit, CanvasPage } from "./types.ts";
import { P_CHEV, P_TICK, KIT_TYPES, ASKED, askSpec, arrangeSpec } from "./canvas-spec.ts";
import type { BState, PState } from "./canvas-blocks.ts";
import { drawLine, placeDots, block, requestHtml, kitHtml } from "./canvas-blocks.ts";

/* ================= the surface ================= */
export function mountCanvas(el: HTMLElement, ctx0: SurfaceCtx): Surface & { hint(): string } {
  let ctx = ctx0;
  let page: CanvasPage | null = null;
  let kit: CanvasKit | null = null;
  let root: HTMLElement | null = null;
  let gone = false;
  let ac = new AbortController();
  let ro: ResizeObserver | null = null;
  const ST = new Map<string, PState>();
  const PG = { who: "jordan", stage: "page" as "page" | "request", menu: false };
  const KS: BState = { mark: 0, zoom: "", ad: "", dec: "", deciding: false, started: false, fresh: [], arrange: false, outline: false };

  const view = (): "page" | "kit" => (ctx.view === "kit" ? "kit" : "page");
  const tokens = (): string[] => ctx.start ?? [];
  const mkBlock = (k: string): CBlock => ({ id: k, ...(page?.blocks[k] as Omit<CBlock, "id">) });
  const specOf = (key: string): CBlock[] => {
    const who = key.split("|")[1] ?? "jordan";
    const ids = page?.views[who] ?? page?.views["jordan"] ?? [];
    return ids.map(mkBlock);
  };
  const keyOf = (): string => `${page?.id ?? ""}|${PG.who === "sam" ? "jordan" : PG.who}`;
  const st = (): PState => {
    const key = keyOf();
    let s = ST.get(key);
    if (!s) {
      s = { key, spec: specOf(key), hist: [], note: null, text: "", hint: "", mark: 0, started: false, fresh: [], ad: "", dec: "", deciding: false, zoom: "", outline: false, arrange: false, scrollTo: false };
      ST.set(key, s);
    }
    return s;
  };
  const go = (a: { type: string; [k: string]: unknown }): void => {
    ctx.onAction(a);
  };
  const openT = (kind: string, id: string, item?: string): void => {
    ctx.onOpen({ kind, id, ...(item ? { item } : {}) } as { kind: string; id: string });
  };
  const doAct = (name: string, input: unknown): void => {
    void ctx.data.act(name, input).catch((e: unknown) => go({ type: "fault", name, message: String(e) }));
  };
  const find = (i: string): CBlock | undefined => st().spec.find((x) => x.id === i) ?? (kit ? ({ id: i, ...(kit.samples[i.replace(/^k-/, "")] as Omit<CBlock, "id">) } as CBlock) : undefined);

  /* ---------- drawing ---------- */
  const pageHtml = (s: PState): string => {
    const M = page as CanvasPage;
    const multi = !!M.views["priya"];
    const names = M.names ?? { jordan: "Your view", priya: `${CastName("priya")}’s view`, sam: "Sam’s view" };
    const guides = '<div class="g-guides" aria-hidden="true">' + "<i></i>".repeat(12) + "</div>";
    const note = s.note && PG.who !== "sam" ? `<p class="cv-note"><span>${E(s.note.text)}${s.note.when ? ", " + E(s.note.when) + "." : ""}</span>${s.note.plain ? "" : '<button data-a="undo">Undo</button>'}</p>` : "<span></span>";
    const who = multi
      ? `<div class="who"><button class="who-b" data-a="whom" aria-haspopup="menu" aria-expanded="${PG.menu}">${E(names[PG.who] ?? "")}${P_CHEV}</button>${
          PG.menu
            ? `<ul data-closes='.who-b[aria-expanded="true"]' class="who-m" role="menu">${(["jordan", "priya"] as const).map((k) => `<li><button role="menuitemradio" aria-checked="${PG.who === k}" data-a="who" data-k="${k}"><i>${PG.who === k ? P_TICK : ""}</i>${E(whoName(k, names[k]))}</button></li>`).join("")}</ul>`
            : ""
        }</div>`
      : "";
    const tail = PG.who === "priya" ? `, for ${castName("priya")}.` : PG.who === "sam" ? `, for ${castName("jordan")}.` : M.request ? ", from what you asked for." : ".";
    return `<div class="cv-pane${s.outline || s.arrange ? " outline" : ""}${s.arrange ? " arrange" : ""}">
  <div class="cv-top">${note}${who}</div>
  <div class="g-wrap">${guides}<div class="g-grid">${s.spec.map((b) => block(b, s, PG, s.spec, M.ads ?? [])).join("")}</div></div>
  <footer class="cv-foot">
    <p class="cv-made"><span class="dim">Made by</span><button class="cv-by" data-a="open" data-kind="agent" data-id="${E(M.by)}">${face(M.by, 20, "idle")}<span>${E(M.name)}</span></button><span class="dim">from</span><button class="cv-blocks" data-a="open" data-kind="kit" data-id="kit">${s.spec.length} blocks</button><span class="dim cv-tail">${E(tail)}</span>
    <button class="cv-see" data-a="outline">${s.outline ? "Hide the blocks" : "Show the blocks"}</button><button class="cv-see" data-a="arrange">${s.arrange ? "Done arranging" : "Arrange"}</button></p>
    ${s.hint ? `<p class="cv-hint">${E(s.hint)}</p>` : ""}
  </footer></div>`;
  };

  const lines = (): void => {
    if (!root) return;
    const s = st();
    root.querySelectorAll<HTMLElement>("[data-line]").forEach((box) => {
      const b = find(box.dataset["line"] ?? "");
      if (!b) return;
      const w = box.offsetWidth;
      if (!w) return;
      setMarkup(box, drawLine(b, w, s.mark, s.zoom === b.id));
      box.dataset["w"] = String(w);
    });
  };
  const fitKit = (): void => {
    root?.querySelectorAll<HTMLElement>(".k-spec").forEach((w) => {
      const k = w.firstElementChild as HTMLElement | null;
      if (!k) return;
      const sc = w.clientWidth / 400;
      k.style.transform = `scale(${sc})`;
      w.style.height = Math.round(k.offsetHeight * sc) + "px";
    });
  };
  const layout = (): void => {
    lines();
    if (root) placeDots(root);
    if (view() === "kit") fitKit();
  };
  const draw = (): void => {
    if (!root) return;
    const top = root.scrollTop;
    if (view() === "kit") setMarkup(root, kit ? kitHtml(kit, KS) : "");
    else if (!page) root.innerHTML = '<div class="cv-pane">That page is not here.</div>';
    else if (page.request && PG.stage === "request") setMarkup(root, requestHtml(page, specOf(`${page?.id}|jordan`)));
    else setMarkup(root, pageHtml(st()));
    root.dataset["ready"] = "1";
    scanFaces(root);
    layout();
    root.scrollTop = top;
    if (page) st().fresh = [];
  };
  const commit = (s: PState, r: { spec: CBlock[]; fresh?: string[] }, text: string, did: string): void => {
    s.hist.push({ spec: s.spec, note: s.note });
    s.spec = r.spec;
    s.fresh = r.fresh ?? [];
    s.hint = "";
    s.mark = 0;
    s.zoom = "";
    s.note = { text, when: "just now" };
    doAct("canvas.save", { id: page?.id, who: PG.who === "sam" ? "jordan" : PG.who, blocks: s.spec.map((b) => ({ id: b.id, w: b.w })), did });
  };
  const doAr = (how: string, bid: string, to?: string, after?: boolean, focusId?: string): boolean => {
    const s = st();
    const r = arrangeSpec(s.spec, how, bid, to, after);
    if (!r) {
      s.hint = how === "move" ? "A row holds three blocks at most, and twelve columns." : "";
      draw();
      return false;
    }
    commit(s, { spec: r.spec, fresh: how === "remove" ? [] : [bid] }, "You changed this page", r.did);
    go({ type: "arrange", how, id: bid, did: r.did });
    draw();
    if (focusId) root?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"] .ar-h`)?.focus();
    return true;
  };
  const poolOf = (): string[] => {
    const who = keyOf().split("|")[1] ?? "jordan";
    return (page?.views[who] ?? []).concat(page?.pool[keyOf()] ?? []);
  };
  const askNow = (q0: string): boolean => {
    const s = st();
    const q = String(q0 || "").trim();
    if (!q || !page) return false;
    const r = askSpec(s.spec, q, page.blocks, poolOf());
    if (!r) {
      s.hint = `${page.name} cannot draw that from the kit. Ask for a block to be added, dropped, wider or narrower.`;
      draw();
      return true;
    }
    s.text = "";
    commit(s, r, page.name + " changed this page", r.did.join(", "));
    go({ type: "ask", text: q, did: r.did });
    draw();
    return true;
  };

  /* ---------- events ---------- */
  function wire(): void {
    const el2 = root;
    if (!el2) return;
    const sig = { signal: ac.signal };
    el2.addEventListener(
      "click",
      (e) => {
        if (!page && view() === "page") return;
        const s = st();
        let closed = false;
        if (PG.menu && !closestEl(e.target, ".who")) {
          PG.menu = false;
          closed = true;
        }
        const t = closestEl(e.target, "[data-a]");
        if (!t || !el2.contains(t)) {
          if (closed) draw();
          return;
        }
        const a = t.dataset["a"];
        if (closed && (a === "open" || a === "ask")) draw();
        if (s.arrange && ["open", "mark", "zoom", "ad", "decide", "dec", "start"].includes(a ?? "")) return;
        const k = t.dataset["k"] ?? "";
        const bid = t.dataset["id"] ?? "";
        if (a === "open") openT(t.dataset["kind"] ?? "", bid, t.dataset["item"]);
        else if (a === "mark") { s.mark = s.mark === Number(k) ? 0 : Number(k); draw(); }
        else if (a === "zoom") { s.zoom = s.zoom === bid ? "" : bid; draw(); }
        else if (a === "outline") { s.outline = !s.outline; draw(); }
        else if (a === "arrange") { s.arrange = !s.arrange; s.zoom = ""; draw(); }
        else if (a === "ar") doAr(t.dataset["how"] ?? "", bid);
        else if (a === "start") { s.started = true; doAct("canvas.start", { id: bid }); go({ type: "start", id: bid }); draw(); }
        else if (a === "undo") {
          const h = s.hist.pop();
          if (h) {
            s.spec = h.spec;
            s.note = h.note;
            s.hint = "";
            doAct("canvas.save", { id: page?.id, who: PG.who === "sam" ? "jordan" : PG.who, blocks: s.spec.map((b) => ({ id: b.id, w: b.w })), did: "undo" });
            draw();
          }
        } else if (a === "whom") { PG.menu = !PG.menu; draw(); }
        else if (a === "who") { PG.who = k; PG.menu = false; const n = st(); n.fresh = n.spec.map((b) => b.id); draw(); }
        else if (a === "ad") { s.ad = s.ad === k ? "" : k; draw(); }
        else if (a === "decide") { s.deciding = true; draw(); }
        else if (a === "dec") { s.dec = k; s.deciding = false; doAct("canvas.decision", { id: "raise-limit", choice: k }); go({ type: "decision", id: "raise-limit", choice: k }); draw(); }
        else if (a === "make") {
          PG.stage = "page";
          s.fresh = s.spec.map((b) => b.id);
          s.note = { text: `${page?.name ?? ""} made this from what you asked. Change it by asking.`, plain: true };
          doAct("canvas.make", { id: page?.id });
          go({ type: "make", id: page?.id });
          draw();
        }
      },
      sig,
    );
    el2.addEventListener(
      "keydown",
      (e) => {
        if (!page) return;
        const s = st();
        const tg = e.target as HTMLElement;
        if ((e.key === "Enter" || e.key === " ") && tg.closest?.(".c-m")) {
          e.preventDefault();
          tg.closest(".c-m")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        }
        if (e.key === "Enter" && tg.matches?.(".pr-row")) {
          e.preventDefault();
          tg.click();
        }
        if (e.key === "Escape" && PG.menu) {
          PG.menu = false;
          draw();
        }
        if (tg.matches?.(".ar-h")) {
          const bid = tg.dataset["id"] ?? "";
          const i = s.spec.findIndex((b) => b.id === bid);
          const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
          if (dir) {
            e.preventDefault();
            const j = i + dir;
            const other = s.spec[j];
            if (other) doAr("move", bid, other.id, dir > 0, bid);
          }
        }
      },
      sig,
    );
    /* dragging: the handle's block moves to before or after the block it is dropped on */
    let drag: string | null = null;
    const clearOver = (): void => el2.querySelectorAll(".drop-b,.drop-a,.dragging").forEach((n) => n.classList.remove("drop-b", "drop-a", "dragging"));
    const sideOf = (t: HTMLElement, e: MouseEvent): boolean => {
      const r = t.getBoundingClientRect();
      return t.dataset["w"] === "12" || r.width > el2.clientWidth * 0.7 ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    };
    el2.addEventListener("dragstart", (e) => {
      const b = closestEl(e.target, "section.b[draggable]");
      if (!b) return;
      drag = b.dataset["id"] ?? null;
      e.dataTransfer?.setData("text/plain", drag ?? "");
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      b.classList.add("dragging");
    }, sig);
    el2.addEventListener("dragover", (e) => {
      if (!drag) return;
      const t = closestEl(e.target, "section.b");
      if (!t || t.dataset["id"] === drag) return;
      e.preventDefault();
      el2.querySelectorAll(".drop-b,.drop-a").forEach((n) => n.classList.remove("drop-b", "drop-a"));
      t.classList.add(sideOf(t, e) ? "drop-a" : "drop-b");
    }, sig);
    el2.addEventListener("drop", (e) => {
      if (!drag) return;
      const t = closestEl(e.target, "section.b");
      if (!t || t.dataset["id"] === drag) {
        clearOver();
        drag = null;
        return;
      }
      e.preventDefault();
      const after = sideOf(t, e);
      const from = drag;
      drag = null;
      clearOver();
      doAr("move", from, t.dataset["id"], after);
    }, sig);
    el2.addEventListener("dragend", () => {
      clearOver();
      drag = null;
    }, sig);
  }

  /* ---------- load ---------- */
  const load = async (): Promise<void> => {
    const v = view();
    const id = ctx.id ?? "calls";
    const [pg, kt] = await Promise.all([v === "page" ? ctx.data.get("canvas.page", { id }) : Promise.resolve(null), v === "kit" ? ctx.data.get("canvas.kit", {}) : ctx.data.get("canvas.kit", {}).catch(() => null)]);
    if (gone || view() !== v || (ctx.id ?? "calls") !== id) return; // closed, or another page was opened meanwhile
    page = (pg as CanvasPage | null) ?? null;
    kit = (kt as CanvasKit | null) ?? null;
    ac.abort();
    ac = new AbortController();
    el.replaceChildren();
    root = document.createElement("div");
    root.className = `vcv v-${v}${ctx.theme === "dark" ? " dark" : ""}`;
    el.append(root);
    ST.clear();
    PG.who = "jordan";
    PG.stage = "page";
    PG.menu = false;
    if (page && v === "page") {
      const t = tokens();
      const w = t.find((x) => x.startsWith("who="));
      if (w && page.views[w.slice(4)]) PG.who = w.slice(4);
      if (t.includes("locked") && page.id === "ads") PG.who = "sam";
      if (t.includes("request") && page.request) PG.stage = "request";
      const s0 = st();
      if (t.includes("made") && page.request) {
        PG.stage = "page";
        if (!s0.note) s0.note = { text: `${page.name} made this from what you asked. Change it by asking.`, plain: true };
      }
      if (t.includes("outline")) s0.outline = true;
      if (t.includes("arrange")) s0.arrange = true;
      if (t.includes("ask") && page.id === "calls") {
        s0.text = ASKED;
        s0.scrollTo = true;
      }
      if (t.includes("asked") && page.id === "calls" && !s0.hist.length) {
        const r = askSpec(s0.spec, ASKED, page.blocks, poolOf());
        if (r) {
          s0.hist.push({ spec: r.before, note: s0.note });
          s0.spec = r.spec;
          s0.note = { text: `${page.name} changed this page`, when: "1 min ago" };
        }
      }
    }
    wire();
    draw();
    if (v === "page" && page && st().scrollTo && root) {
      root.scrollTop = root.scrollHeight;
      st().scrollTo = false;
    }
    ro?.disconnect();
    if (typeof ResizeObserver === "function" && root) {
      let last = root.clientWidth;
      ro = new ResizeObserver(() => {
        if (root && root.clientWidth !== last) {
          last = root.clientWidth;
          layout();
        }
      });
      ro.observe(root);
    }
  };
  void load();

  return {
    update(p: Partial<SurfaceCtx>): void {
      const before = `${ctx.view}|${ctx.id ?? ""}`;
      ctx = { ...ctx, ...p };
      if (root) root.classList.toggle("dark", ctx.theme === "dark");
      if (`${ctx.view}|${ctx.id ?? ""}` !== before) void load();
    },
    say: (t: string): boolean => (view() === "page" ? askNow(t) : false),
    hint: () => "Ask or change this page",
    unmount(): void {
      gone = true;
      ac.abort();
      ro?.disconnect();
      el.replaceChildren();
    },
  };
}

export const KIT_ORDER = KIT_TYPES;

export { check, rowsOk, askSpec, arrangeSpec } from "./canvas-spec.ts";
