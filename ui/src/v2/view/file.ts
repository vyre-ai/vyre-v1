// The file viewer: every kind of file opens as the thing itself, with one sentence for its head (ported from prototypes/next-view/view.js).
// All state lives inside mountFile. Values from data go through esc(); the preview of an HTML file or a site is a sandboxed frame set by property, never markup.
import { CastName } from '../cast.ts';
import type { Surface, SurfaceCtx } from "../surface.ts";
import { AGN, closestEl, esc, motionOK, setMarkup } from "./dom.ts";
import type { Suggestion, Version, ViewFile } from "./types.ts";
import { COLS, IMG_FALLBACK } from "./file-types.ts";
import { loadPeople } from "../files/extras.ts";
import { told } from "./live.ts";
import type { FState, FileScope } from "./file-types.ts";
import { canSignFile } from "../sign/model.ts";
import { mountStrip } from "../sign/strip.ts";
import type { SignStrip } from "../sign/strip.ts";
import { drawFile, w } from "./file-draw.ts";
import { DataError } from "../provider/types.ts";
import { bindFrame } from "./file-frame.ts";
import { bindImage, stopTimer as stopT, startTimer as startT, paintPlay as paintP, total as totalOf } from "./file-media.ts";

export function mountFile(el: HTMLElement, ctx0: SurfaceCtx): Surface & { hint(): string } {
  let ctx = ctx0;
  let f: ViewFile | null = null;
  let s: FState | null = null;
  let root: HTMLElement | null = null;
  let timer: number | null = null;
  let ac = new AbortController();
  let ro: ResizeObserver | null = null;
  let gone = false;
  let paintImg: (() => void) | null = null;
  let sign: SignStrip | null = null;
  const k: FileScope = {
    get ctx() {
      return ctx;
    },
    get f() {
      return f;
    },
    get s() {
      return s;
    },
    get root() {
      return root;
    },
    get ac() {
      return ac;
    },
    get timer() {
      return timer;
    },
    set timer(v) {
      timer = v;
    },
    get paintImg() {
      return paintImg;
    },
    set paintImg(v) {
      paintImg = v;
    },
    get ro() {
      return ro;
    },
    set ro(v) {
      ro = v;
    },
  };
  const draw = (): void => {
    const at = document.activeElement;
    drawFile(k, { bindImage: () => bindImage(k), bindFrame: () => bindFrame(k) });
    // the signing line is its own piece: it goes back under the head as it was
    if (!sign) return;
    root?.querySelector(".sub")?.after(sign.node);
    if (at instanceof HTMLElement && sign.node.contains(at)) at.focus();
  };
  const stopTimer = (): void => stopT(k);
  const startTimer = (): void => startT(k);
  const paintPlay = (): void => paintP(k);
  const total = (): number => totalOf(k);

  const fileId = (): string => ctx.id ?? ctx.start?.find((x) => /^[a-z0-9-]+$/.test(x) && !["suggest", "versions", "still", "light", "dark"].includes(x)) ?? "pricing";
  const act = (a: { type: string; [k: string]: unknown }): void => {
    ctx.onAction(a);
  };
  const open = (x: { kind: string; id?: string }): void => {
    ctx.onOpen(x);
  };
  const doAct = (name: string, input: unknown): void => {
    void ctx.data.act(name, input).catch((e: unknown) => act({ type: "fault", name, message: String(e) }));
  };

  const fresh = (file: ViewFile): FState => {
    const t = ctx.start ?? [];
    const st: FState = {
      id: file.id, sg: {}, vers: file.vers.map((v) => ({ ...v })), vopen: t.includes("versions"), older: false, look: null, popen: false, note: "", tab: 0, cell: null,
      zoom: 1, px: 0, py: 0, fitMode: true, slide: 2, t: 0, playing: false, cropped: false, more: false, reveal: t.includes("suggest") ? ".sg" : null, shown: new Set(), asked: "",
    };
    file.sg.forEach((g) => {
      st.sg[g.n] = "open";
    });
    st.t = file.media?.start ?? 0;
    return st;
  };


  /* ---------- say it ---------- */
  const applyCrop = (g: Suggestion | undefined): void => {
    if (g?.crop && s) {
      s.cropped = true;
      s.zoom = 1;
      s.px = 0;
      s.py = 0;
      s.fitMode = true;
    }
  };
  const doRestore = (n: number): void => {
    if (!f || !s) return;
    const v = s.vers.find((x) => x.n === n);
    const top = s.vers[0];
    if (!v || !top) return;
    doAct("file.restore", { file: f.id, version: n, ...(v.vid ? { vid: v.vid } : {}) });
    act({ type: "restore", file: f.id, version: n });
    s.vers.unshift({ n: top.n + 1, who: "jordan", ago: "just now", note: "Brought back version " + n, today: true, ...(v.lvl ? { lvl: v.lvl } : {}) });
    s.look = null;
    s.note = `Version ${n} is back. It is now version ${top.n + 1}.`;
  };
  const accept = (g: Suggestion): void => {
    if (!f || !s) return;
    s.sg[g.n] = "accepted";
    doAct("file.accept", { file: f.id, n: g.n });
    act({ type: "accept", file: f.id, n: g.n });
    applyCrop(g);
  };
  const leave = (g: Suggestion): void => {
    if (!f || !s) return;
    s.sg[g.n] = "left";
    doAct("file.leave", { file: f.id, n: g.n });
    act({ type: "leave", file: f.id, n: g.n });
  };
  const sayDo = (text: string): void => {
    if (!f || !s) return;
    const x = text.toLowerCase();
    const o = f.sg.filter((g) => s?.sg[g.n] === "open");
    const vm = x.match(/version\s+(\d+)/);
    if (/\baccept\b|\bapply\b|\byes\b/.test(x) && o.length) {
      o.forEach(accept);
      s.note = `Done. ${o.length === 1 ? "The suggestion is" : "All " + o.length + " suggestions are"} accepted.`;
    } else if (/\bleave\b|\bignore\b|\bdismiss\b|\bno\b/.test(x) && o.length && !vm) {
      o.forEach(leave);
      s.note = "Left as they are.";
    } else if (vm && /back|restore|return/.test(x)) {
      const n = +(vm[1] ?? 0);
      if (s.vers.find((v) => v.n === n)) doRestore(n);
      else s.note = `There is no version ${n}. This file has versions 1 to ${s.vers[0]?.n ?? 1}.`;
    } else if (vm && /look|show|open|see/.test(x)) {
      const n = +(vm[1] ?? 0);
      if (s.vers.find((v) => v.n === n)) {
        s.look = n;
        s.vopen = true;
        s.note = `Showing version ${n}.`;
      } else s.note = `There is no version ${n}.`;
    } else {
      doAct("file.say", { file: f.id, text });
      act({ type: "say", file: f.id, text });
      const who = s.vers[0]?.who ?? "mira";
      s.note = `${AGN[who === "jordan" ? "mira" : who] ?? `${CastName("mira")}`} has it and will say when it is done. Nothing has changed yet.`;
    }
  };

  /* ---------- events ---------- */
  function wire(): void {
    const R = root;
    if (!R) return;
    const sig = { signal: ac.signal };
    R.addEventListener(
      "keydown",
      (e) => {
        const t = e.target as HTMLElement;
        if ((e.key === "Enter" || e.key === " ") && t.getAttribute?.("role") === "button") {
          e.preventDefault();
          t.click();
        }
        if (!f || !s) return;
        if (f.kind === "pptx" && (e.key === "ArrowRight" || e.key === "ArrowDown") && s.slide < (f.slides?.length ?? 1) - 1) {
          s.slide++;
          draw();
        }
        if (f.kind === "pptx" && (e.key === "ArrowLeft" || e.key === "ArrowUp") && s.slide > 0) {
          s.slide--;
          draw();
        }
      },
      sig,
    );
    R.addEventListener(
      "click",
      (e) => {
        const b = closestEl(e.target, "[data-a]");
        if (!b || !R.contains(b) || !f || !s) return;
        const F = f;
        const S = s;
        const a = b.dataset["a"];
        const n = Number(b.dataset["n"]);
        const id = b.dataset["id"] ?? "";
        switch (a) {
          case "place": S.popen = !S.popen; break;
          case "placego": open({ kind: "project", id: F.pid }); S.popen = false; return;
          case "moveask": S.popen = false; act({ type: "compose", text: "Move this to " }); break;
          case "shareask": S.popen = false; open({ kind: "share", id: F.id }); return;
          case "placeopen": open({ kind: "place", id }); return;
          case "agent": open({ kind: "agent", id }); return;
          case "vers": S.vopen = !S.vopen; break;
          case "older": S.older = true; break;
          case "look": S.look = n; break;
          case "now": S.look = null; break;
          case "restore": doRestore(n); break;
          case "accept": { const g = F.sg.find((x) => x.n === n); if (g) accept(g); break; }
          case "leave": { const g = F.sg.find((x) => x.n === n); if (g) leave(g); break; }
          case "undo": {
            const g = F.sg.find((x) => x.n === n);
            S.sg[n] = "open";
            if (g?.crop) { S.cropped = false; S.zoom = 1; S.px = 0; S.py = 0; }
            doAct("file.undo", { file: F.id, n });
            act({ type: "undo", file: F.id, n });
            break;
          }
          case "tab": S.tab = n; S.cell = null; break;
          case "cell": {
            S.cell = { tab: S.tab, r: Number(b.dataset["r"]), c: Number(b.dataset["c"]) };
            const tabs = F.sheet ? (S.sg[1] === "accepted" && F.sheet.accepted ? F.sheet.accepted : F.sheet.tabs) : [];
            const cell = tabs[Math.min(S.tab, tabs.length - 1)]?.rows[S.cell.r]?.[S.cell.c];
            R.querySelectorAll("td.sel").forEach((x) => x.classList.remove("sel"));
            b.classList.add("sel");
            const sy = R.querySelector("[data-say]");
            if (sy && cell) {
              const val = cell.v.replace(/\{\{(\d+)\}\}/g, (_m, d: string) => { const g = F.sg.find((x) => x.n === +d); return g ? (S.sg[g.n] === "accepted" ? (g.to ?? "") : (g.from ?? "")) : ""; });
              sy.textContent = `${COLS[S.cell.c] ?? ""}${S.cell.r + 2} is ${val || "empty"}. ${cell.f || "Nothing is in it."}`;
            }
            return;
          }
          case "zoomto": {
            const z = b.dataset["z"];
            const im = R.querySelector<HTMLElement>("[data-im]");
            if (!im) return;
            const r = im.getBoundingClientRect();
            const IMG = F.image ?? { ...IMG_FALLBACK, crop: undefined };
            const fit = Math.min(r.width / IMG.w, r.height / (S.cropped && IMG.crop ? IMG.crop.h : IMG.h));
            S.zoom = z === "fit" ? 1 : z === "100" ? 1 / fit : 2 / fit;
            S.px = 0;
            S.py = 0;
            S.fitMode = z === "fit";
            paintImg?.();
            R.querySelectorAll('[data-a="zoomto"]').forEach((x) => x.classList.toggle("on", x === b));
            return;
          }
          case "slide": S.slide = n; break;
          case "morepages": S.more = true; break;
          case "play":
            S.playing = !S.playing;
            if (S.playing) {
              if (S.t >= total()) S.t = 0;
              startTimer();
            } else stopTimer();
            paintPlay();
            return;
          case "jump": S.t = Number(b.dataset["t"]); paintPlay(); return;
          case "run": open({ kind: "proc", id: "screens" }); return;
          case "ask": { const t = b.dataset["t"] ?? ""; doAct("file.say", { file: F.id, text: t }); act({ type: "say", file: F.id, text: t }); S.asked = t; break; }
          default: return;
        }
        draw();
      },
      sig,
    );
    // scrubbing on the track or the waveform
    R.addEventListener(
      "pointerdown",
      (e) => {
        const tk = closestEl(e.target, "[data-trk]");
        if (!tk || !s) return;
        const r = tk.getBoundingClientRect();
        const len = Number(tk.dataset["trk"]);
        s.t = Math.max(0, Math.min(len, ((e.clientX - r.left) / r.width) * len));
        paintPlay();
      },
      sig,
    );
  }

  /* ---------- load ---------- */
  const load = async (): Promise<void> => {
    const id = fileId();
    // a file that is gone or closed to this person answers with a refusal, not with nothing: both end at the same sentence
    let cut = "";
    const lost = (name: string, e: unknown): null => {
      if (e instanceof DataError && e.code === "network") cut = e.sentence;
      act({ type: "fault", name, message: String(e) });
      return null;
    };
    const got = (await ctx.data.get("file.get", { id }).catch((e: unknown) => lost("file.get", e))) as ViewFile | null;
    if (gone) return;
    sign?.unmount();
    sign = null;
    f = got;
    if (f) {
      const vs = (await ctx.data.get("file.versions", { id }).catch((e: unknown) => lost("file.versions", e))) as Version[] | null;
      if (gone) return;
      if (vs && vs.length) f = { ...f, vers: vs };
      // names are only asked for where the server said when: that is a real file, written by someone with an id
      if (f.vers.some((v) => v.at !== undefined)) {
        const [people, me] = await Promise.all([loadPeople(ctx.data), ctx.data.get("session.me").catch(() => null)]); // standard-ok: with no names, a writer reads as "Someone"
        if (gone) return;
        for (const [id, p] of people) AGN[id] ??= p.name;
        f = { ...f, vers: told(f.vers, (me as { id?: string } | null)?.id ?? "", ctx.now()) };
      }
    }
    if (!f) {
      el.replaceChildren();
      const none = document.createElement("div");
      none.className = "vvw";
      none.dataset["ready"] = "1";
      // a dropped connection is not a missing file: say which, and offer the read again
      if (cut) {
        setMarkup(none, `<p class="oth miss">${esc(cut)} ${w("retry", "Try again")}</p>`);
        none.addEventListener("click", (e) => void (closestEl(e.target, '[data-a="retry"]') && load()));
      } else setMarkup(none, `<p class="oth miss">This file is not here, or you may not see it.</p>`);
      el.append(none);
      return;
    }
    s = fresh(f);
    ac.abort();
    ac = new AbortController();
    stopTimer();
    el.replaceChildren();
    root = document.createElement("div");
    root.className = "vvw" + (ctx.theme === "dark" ? " dark" : "") + (motionOK() && !(ctx.start ?? []).includes("still") ? "" : " still");
    el.append(root);
    wire();
    if (canSignFile(f.name)) sign = mountStrip(el, () => ctx, { fileId: f.id, name: f.name });
    draw();
    if (s.playing && f.media) startTimer();
  };
  void load();

  return {
    update(p: Partial<SurfaceCtx>): void {
      const idBefore = fileId();
      ctx = { ...ctx, ...p };
      if (root) root.classList.toggle("dark", ctx.theme === "dark");
      if (fileId() !== idBefore) void load();
    },
    say(text: string): boolean {
      const t = String(text || "").trim();
      if (!t || !root || !root.isConnected || !s) return false;
      s.note = "";
      sayDo(t);
      draw();
      return true;
    },
    hint: () => "Ask or change this file",
    unmount(): void {
      gone = true;
      sign?.unmount();
      stopTimer();
      ac.abort();
      ro?.disconnect();
      el.replaceChildren();
    },
  };
}

