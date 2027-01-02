// The file viewer: every kind of file opens as the thing itself, with one sentence for its head (ported from prototypes/next-view/view.js).
// All state lives inside mountFile. Values from data go through esc(); the preview of an HTML file or a site is a sandboxed frame set by property, never markup.
import { bindMove, placed } from "./file-move.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { AGN, INITIAL, closestEl, esc, motionOK, setMarkup, w } from "./dom.ts";
import type { Suggestion, Version, ViewFile } from "./types.ts";
import { COLS, IMG_FALLBACK } from "./file-types.ts";
import { loadPeople } from "../files/extras.ts";
import { told } from "./live.ts";
import type { FState, FileScope } from "./file-types.ts";
import { canSignFile } from "../sign/model.ts";
import { mountStrip } from "../sign/strip.ts";
import type { SignStrip } from "../sign/strip.ts";
import { drawFile } from "./file-draw.ts";
import { bindOther, withLink } from "./file-other.ts";
import { bindName } from "./file-name.ts";
import { bindEdit } from "./file-edit.ts";
import { bindGrid } from "./file-grid.ts";
import { bindOffice } from "./file-office.ts";
import { fileShare } from "./file-share.ts";
import { bindGoogle, holdWidth } from "./file-google.ts";
import { follower } from "./file-follow.ts";
import { recall } from "./file-work.ts";
import { DataError } from "../provider/types.ts";
import { refusesMe } from "../provider/shut.ts";
import { fileBox } from "./file-box.ts";
import { bindFrame } from "./file-frame.ts";
import { sender } from "./file-send.ts";
import type { Bytes } from "./file-media.ts";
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
  let me = "";
  const box = fileBox((text) => surface.say(text));
  const share = fileShare({ el, ctx: () => ctx });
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
  let grid: ReturnType<typeof bindGrid> | null = null;
  let office: ReturnType<typeof bindOffice> | null = null;
  const draw = (): void => {
    const at = document.activeElement;
    drawFile(k, { bindImage: () => bindImage(k, () => ctx.data.get("file.bytes", { id: f!.id }) as ReturnType<Bytes>, noPicture), bindFrame: () => bindFrame(k) });
    box.place(root, ctx.ownBox === true);
    grid?.place();
    office?.place();
    // the signing line is its own piece: it goes back under the head as it was
    if (!sign) return;
    root?.querySelector(".sub")?.after(sign.node);
    if (at instanceof HTMLElement && sign.node.contains(at)) at.focus();
  };
  // a picture that does not come is shown as a file that can not be drawn, with Download
  const noPicture = (): void => {
    if (gone || !f || !root || f.kind !== "image") return;
    f = { ...f, kind: "other", other: { what: "a picture", google: false } };
    bindOther(root, () => ctx, f, ac.signal);
    draw();
  };
  const stopTimer = (): void => stopT(k);
  const startTimer = (): void => startT(k);
  const paintPlay = (): void => paintP(k);
  const total = (): number => totalOf(k);

  const fileId = (): string => ctx.id ?? ctx.start?.find((x) => /^[a-z0-9-]+$/.test(x) && !["suggest", "versions", "still", "light", "dark"].includes(x)) ?? "pricing";
  const act = (a: { type: string; [k: string]: unknown }): void => {
    if (a.type !== "unsent" || !box.back(String(a["text"]))) ctx.onAction(a);
  };
  const open = (x: { kind: string; id?: string; title?: string }): void => {
    ctx.onOpen(x);
  };
  const doAct = (name: string, input: unknown): void => {
    void ctx.data.act(name, input).catch((e: unknown) => act({ type: "fault", name, message: String(e) }));
  };

  const fresh = (file: ViewFile): FState => {
    const t = ctx.start ?? [];
    const st: FState = {
      id: file.id, sg: {}, vers: file.vers.map((v) => ({ ...v })), vopen: t.includes("versions"), older: false, look: null, popen: false, note: "", marked: "", sent: null, work: null, tab: 0, cell: null,
      zoom: 1, px: 0, py: 0, fitMode: true, slide: file.lead ? 0 : 2, t: 0, playing: false, cropped: false, more: false, reveal: t.includes("suggest") ? ".sg" : null, shown: new Set(),
    };
    file.sg.forEach((g) => {
      st.sg[g.n] = "open";
    });
    st.t = file.media?.start ?? 0;
    return st;
  };

  /* ---------- say it ---------- */
  const applyCrop = (g: Suggestion | undefined): void => {
    if (g?.crop && s) Object.assign(s, { cropped: true, zoom: 1, px: 0, py: 0, fitMode: true });
  };
  const follow = follower(k, {
    draw,
    gone: () => gone,
    told: (vers) => told(vers, me, ctx.now()),
    swap: (file) => {
      // a second read names no folder: the page keeps the place and what it learned at the first one
      if (f) f = { ...f, ...file, place: f.place, vers: f.vers };
    },
  });
  const restored = (): void => {
    follow.clear();
    void follow.reload();
  };
  const { doRestore, note: say_, sendSay } = sender(k, { draw, act, gone: () => gone, asked: follow.begin, restored });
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
      if (s.vers.find((v) => v.n === n)) {
        s.note = "";
        doRestore(n);
      }
      else s.note = `There is no version ${n}. This file has versions 1 to ${s.vers[0]?.n ?? 1}.`;
    } else if (vm && /look|show|open|see/.test(x)) {
      const n = +(vm[1] ?? 0);
      if (s.vers.find((v) => v.n === n)) {
        s.look = n;
        s.vopen = true;
        s.note = `Showing version ${n}.`;
      } else s.note = `There is no version ${n}.`;
    } else sendSay(text);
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
        const cell = t.closest?.<HTMLElement>('td[data-a="cell"]');
        if (cell) {
          const [dr, dc] = ({ Enter: [0, 0], " ": [0, 0], ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key] ?? [];
          if (dr === undefined || dc === undefined) return;
          e.preventDefault();
          const to = R.querySelector<HTMLElement>(`td[data-a="cell"][data-r="${Number(cell.dataset["r"]) + dr}"][data-c="${Number(cell.dataset["c"]) + dc}"]`);
          to?.click();
          to?.focus();
          return;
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
          case "place": S.popen = !S.popen; S.moveto = undefined; break;
          case "placego": open({ kind: F.folder ? "files" : "project", id: F.pid }); S.popen = false; return;
          case "shareask": S.popen = false; draw(); share.open(F.id, F.name); return;
          case "placeopen": open({ kind: "place", id }); return;
          case "agent": open({ kind: "agent", id }); return;
          case "vers": S.vopen = !S.vopen; break;
          case "older": S.older = true; break;
          case "look": S.look = n; break;
          case "now": S.look = null; break;
          case "restore": doRestore(n); break;
          case "keep": follow.clear(); return;
          case "unwork": if (S.work) doRestore(S.work.work.n); break;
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
          case "whole": {
            const opened = b.getAttribute("aria-expanded") === "true";
            if (opened) b.style.width = ""; else holdWidth(b);
            b.setAttribute("aria-expanded", String(!opened));
            return;
          }
          case "cell": {
            S.cell = { tab: S.tab, r: Number(b.dataset["r"]), c: Number(b.dataset["c"]) };
            const tabs = F.sheet ? (S.sg[1] === "accepted" && F.sheet.accepted ? F.sheet.accepted : F.sheet.tabs) : [];
            const cell = tabs[Math.min(S.tab, tabs.length - 1)]?.rows[S.cell.r]?.[S.cell.c];
            R.querySelectorAll("td.sel").forEach((x) => x.classList.remove("sel"));
            b.classList.add("sel");
            // Tab comes back to the cell in hand, the arrows go on from it
            R.querySelectorAll<HTMLElement>('td[tabindex="0"]').forEach((x) => (x.tabIndex = -1));
            b.tabIndex = 0;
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
          case "ask": sendSay(b.dataset["t"] ?? ""); return;
          case "chat": { const to = S.work?.work ?? S.sent; if (to) open({ kind: "chat", id: to.thread, title: to.name }); return; }
          default: return;
        }
        draw();
      },
      sig,
    );
    // what is marked stays marked for the message: typing in the box takes the browser's selection away
    document.addEventListener(
      "selectionchange",
      () => {
        const sel = document.getSelection();
        if (!s || !sel?.anchorNode || !R.contains(sel.anchorNode)) return;
        s.marked = sel.toString().trim().slice(0, 2000);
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
    /** Closed, or another file was opened while this one was read. */
    const left = (): boolean => gone || fileId() !== id;
    // a file that is gone or closed to this person answers with a refusal, not with nothing: both end at the same sentence.
    // Any other answer (not reached, starting, in the Trash) is said as it is, with the read offered again
    let cut = "";
    const lost = (name: string, e: unknown): null => {
      if (e instanceof DataError && !refusesMe(e) && !e.code?.startsWith("permission.")) cut = e.sentence;
      act({ type: "fault", name, message: String(e) });
      return null;
    };
    const got = (await ctx.data.get("file.get", { id }).catch((e: unknown) => lost("file.get", e))) as ViewFile | null;
    if (left()) return;
    sign?.unmount();
    sign = null;
    f = got;
    if (f) {
      const vs = (await ctx.data.get("file.versions", { id }).catch((e: unknown) => lost("file.versions", e))) as Version[] | null;
      if (left()) return;
      if (vs && vs.length) f = { ...f, vers: vs };
      // names are only asked for where the server said when: that is a real file, written by someone with an id
      if (f.vers.some((v) => v.at !== undefined)) {
        const [people, who] = await Promise.all([loadPeople(ctx.data), ctx.data.get("session.me").catch(() => null)]); // standard-ok: with no names, a writer reads as "Someone"
        if (left()) return;
        for (const [id, p] of people) AGN[id] ??= p.name;
        me = (who as { id?: string } | null)?.id ?? "";
        /* "You" wears the first letter of the person's own name */
        if (people.has(me)) INITIAL["jordan"] = (people.get(me)!.name[0] ?? "").toUpperCase();
        f = { ...f, vers: told(f.vers, me, ctx.now()) };
      }
    }
    if (!f) {
      el.replaceChildren();
      const none = document.createElement("div");
      none.className = "vvw";
      none.dataset["ready"] = "1";
      // a read that failed is not a missing file: say which, and offer the read again
      if (cut) {
        setMarkup(none, `<p class="oth miss">${esc(cut)} ${w("retry", "Try again")}</p>`);
        none.addEventListener("click", (e) => void (closestEl(e.target, '[data-a="retry"]') && load()));
      } else setMarkup(none, `<p class="oth miss">This file is not here, or you may not see it.</p>`);
      el.append(none);
      return;
    }
    const linked = await withLink(ctx, await placed(ctx.data, f));
    if (left()) return;
    f = linked;
    follow.stop();
    s = fresh(f);
    act({ type: "title", title: f.name });
    ac.abort();
    ac = new AbortController();
    stopTimer();
    el.replaceChildren();
    root = document.createElement("div");
    root.className = "vvw" + (ctx.theme === "dark" ? " dark" : "") + (motionOK() && !(ctx.start ?? []).includes("still") ? "" : " still");
    el.append(root);
    wire();
    bindName(root, { ctx: () => ctx, file: () => f, state: () => s, draw, say: share.say }, ac.signal);
    bindEdit(root, { ctx: () => ctx, file: () => f, state: () => s, draw, reload: () => load(), peek: follow.reload, say: share.say }, ac.signal);
    grid = bindGrid(root, { ctx: () => ctx, file: () => f, state: () => s, draw, reload: () => load(), peek: follow.reload, say: share.say }, ac.signal);
    office = bindOffice(root, { ctx: () => ctx, file: () => f, state: () => s, draw, reload: () => load(), peek: follow.reload, say: share.say }, ac.signal);
    bindMove(root, { ctx: () => ctx, file: () => f, state: () => s, draw, say: share.say }, ac.signal);
    bindOther(root, () => ctx, f, ac.signal);
    bindGoogle(root, () => ctx, k, ac.signal);
    if (canSignFile(f.name)) sign = mountStrip(el, () => ctx, { fileId: f.id, name: f.name });
    draw();
    if (s.playing && f.media) startTimer();
    const saved = recall(f.id, ctx.now());
    if (saved) follow.begin(saved);
  };
  void load();
  const surface: Required<Pick<Surface, "say">> & Surface & { hint(): string } = {
    update(p: Partial<SurfaceCtx>): void {
      const idBefore = fileId();
      ctx = { ...ctx, ...p };
      if (root) root.classList.toggle("dark", ctx.theme === "dark");
      if (fileId() !== idBefore) void load();
      else box.place(root, ctx.ownBox === true);
    },
    say(text: string, files?: File[]): boolean {
      // files cannot be added from here yet: they stay on the box, with the words
      if (files?.length) {
        say_("Files cannot be added from a file yet. Take them off the box, or send them in a chat.");
        return false;
      }
      const t = String(text || "").trim();
      if (!t || !root || !root.isConnected || !s) return false;
      s.note = "";
      s.sent = null;
      sayDo(t);
      draw();
      return true;
    },
    hint: () => "Ask or change this file",
    unmount(): void {
      gone = true;
      follow.stop();
      sign?.unmount();
      share.close();
      stopTimer();
      ac.abort();
      ro?.disconnect();
      el.replaceChildren();
    },
  };
  return surface;
}
