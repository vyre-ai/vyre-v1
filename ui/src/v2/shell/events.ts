// What the person does with the keyboard and the pointer: presses, keys, the drag handle between two windows, Away after 15 minutes. `attach` returns how to take it all off again.
import { filesIn } from "../drop-files.ts";
import { notice } from "./ask.ts";
import { atList, atNames } from "../at-list.ts";
import { keep } from "./box.ts";
import { picksAWord } from '../keys.ts';
import type { Actions } from "./actions.ts";
import type { App } from "./app.ts";
import { idOfWork, openWork } from "./old-work.ts";
import { closeOldWork } from "./old-work-do.ts";
import { fill, toggleWall } from "./stage.ts";
import { skillList } from "../skill-list.ts";
import { keyPath, typePath } from "./path-open.ts";

/** After this long without the person at the computer, Away turns on by itself (L58). */
export const IDLE_AWAY_MS = 15 * 60 * 1000;

/** Presses that mean the box on Home only when they are made inside it. */
const OF_THE_BOX = new Set(["send", "plus", "drop-file"]);

export function attach(app: App, a: Actions): () => void {
  const { S, root, field, ctx } = app;
  const onClick = (e: Event): void => {
    const t = e.target as HTMLElement;
    /* a press anywhere else puts a menu away */
    if (S.menu && !t.closest(".sg-menu, .sg-me, .x7-nav, .x7-mb, .x7-scrn .add, .x7-ov, .x7-arrow, [data-act='open-folder']")) {
      S.menu = null;
      app.renderTop();
      app.renderLayers();
    }
    const b = t.closest<HTMLElement>("[data-act]");
    if (!b || !root.contains(b)) return;
    const act = b.dataset["act"] ?? "";
    /* a chat or a board has buttons of its own under these names: a press there is theirs alone */
    if (OF_THE_BOX.has(act) && !app.dock.contains(b)) return;
    const f = a.table[act];
    if (!f) return;
    f(b);
    e.stopPropagation();
  };
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement;
    /* an Enter that only picks a word, as when typing Japanese or Chinese, sends nothing */
    if (t === field && e.key === "Enter") {
      if (e.shiftKey || picksAWord(e)) return; // Shift and Enter is a new line
      e.preventDefault();
      return a.send();
    }
    if (t.classList.contains("x7-own") && e.key === "Enter") return picksAWord(e) ? undefined : t.closest(".dcard")?.querySelector<HTMLButtonElement>('[data-act="approve"]')?.click();
    if (t.classList.contains("x7-newname") && e.key === "Enter") return picksAWord(e) ? undefined : a.table["ck-start"]?.(t);
    if (t.classList.contains("x7-mday") && (e.key === "Enter" || e.key === "Escape")) {
      e.preventDefault();
      e.stopPropagation(); // Escape leaves the day, not the whole list
      return a.table[e.key === "Enter" ? "missed-save" : "missed-back"]?.(t);
    }
    if (t.classList.contains("x7-palq") && S.pal) {
      const n = S.pal.hits.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        S.pal.sel = Math.max(0, Math.min(n - 1, S.pal.sel + (e.key === "ArrowDown" ? 1 : -1)));
        return app.drawPalette(true);
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const h = S.pal.hits[S.pal.sel];
        if (h) return a.palPick(h);
        return a.table["pal-ask"]?.(t);
      }
    }
    keyPath(e);
    /* the windows menu: up and down between windows, right and left to a row's close button and back */
    const wins = t.closest(".x7-winm");
    if (wins && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const row = t.closest(".x7-wr"), side = t.classList.contains("x7-wx") ? ".x7-wx" : ".x7-wgo";
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") return row?.querySelector<HTMLElement>(e.key === "ArrowLeft" ? ".x7-wgo" : ".x7-wx")?.focus();
      const all = Array.from(wins.querySelectorAll<HTMLElement>(side));
      all[(all.indexOf(t) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      return;
    }
    /* arrow keys in the account menu */
    const menu = t.closest(".x7-acct, .x7-more, .x7-addm, .x7-unread");
    if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const items = Array.from(menu.querySelectorAll<HTMLElement>("[role^=menuitem]"));
      const at = items.indexOf(t);
      (items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length] ?? items[0])?.focus();
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && t.getAttribute("role") === "button") {
      e.preventDefault();
      t.click();
    }
  };
  const onInput = (e: Event): void => {
    const t = e.target as HTMLElement;
    if (t.classList.contains("x7-newname") && S.naming) S.naming.name = (t as HTMLInputElement).value;
    if (t.classList.contains("x7-mday") && S.missed) S.missed.day = (t as HTMLInputElement).value;
    if (t.classList.contains("x7-own")) a.typedAnswer(t as HTMLInputElement);
    const piece = t.classList.contains("x7-olddone") ? openWork(S.old) : undefined;
    if (piece) S.old.done[idOfWork(piece)] = (t as HTMLTextAreaElement).value;
    if (t.classList.contains("x7-pathq")) typePath(app, (t as HTMLInputElement).value);
    if (t.classList.contains("x7-palq")) void a.palQuery((t as HTMLInputElement).value);
    if (t === field) {
      keep(app);
      app.renderRecent();
    }
  };
  const onContext = (e: MouseEvent): void => {
    const n = (e.target as HTMLElement).closest<HTMLElement>(".x7-nav");
    if (!n) return;
    e.preventDefault();
    const r = n.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    app.closeLayers();
    S.menu = { hist: { x: r.left - base.left, y: r.bottom - base.top + 6 } };
    app.renderLayers();
  };
  /* the shell's keys work when the focus is in the shell or nowhere (a press redraws the head the focus was on) */
  const onDoc = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement;
    if (!(root.contains(t) || t === document.body)) return;
    const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      return void (S.pal ? a.table["pal-close"]?.(t) : a.openPalette());
    }
    if (mod && !e.shiftKey && !e.altKey && (e.key === "[" || e.key === "]")) {
      e.preventDefault();
      return void app.goNav(e.key === "[" ? -1 : 1);
    }
    if (e.key === "Escape") {
      if (S.pal || S.menu || S.tray) {
        const wins = S.menu === "windows";
        const arrow = typeof S.menu === "object" && S.menu && "path" in S.menu ? S.menu.path.key : null;
        /* a catch-up is read only when its panel was open: closing a menu says nothing about it */
        const seen = S.tray ? S.catchup?.id : undefined;
        if (S.tray) S.catchup = null;
        app.closeLayers();
        if (seen) void app.tell("shell.catchup.seen", { id: seen });
        app.renderTop();
        app.renderStage();
        if (wins) root.querySelector<HTMLElement>(".x7-ov")?.focus();
        if (arrow) Array.from(root.querySelectorAll<HTMLElement>(".x7-arrow")).find((n) => n.dataset["id"] === arrow)?.focus();
        return;
      }
      if ((S.stage.wallOver || !S.stage.panes.length) && !(t === field && field.value) && closeOldWork(app)) return;
      if (S.stage.wallOver && !(t === field && field.value)) {
        toggleWall(S.stage, false);
        return app.renderStage();
      }
    }
    if (!typing && !mod && !e.altKey) {
      if (e.key === "/") {
        e.preventDefault();
        return void a.openPalette();
      }
      if ((e.key === "f" || e.key === "F") && S.stage.panes.length && !S.stage.wallOver) {
        e.preventDefault();
        fill(S.stage, S.stage.focus ?? 0);
        return app.renderStage();
      }
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        return void a.table["ov"]?.(t);
      }
    }
    if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
      const id = S.screens.flatMap((s) => s.items)[Number(e.key) - 1];
      if (id && S.projects.some((p) => p.id === id)) {
        e.preventDefault();
        app.go({ kind: "project", id });
      }
    }
  };
  /* the mouse's own back and forward buttons */
  const onMouse = (e: MouseEvent): void => {
    if ((e.button === 3 || e.button === 4) && root.contains(e.target as HTMLElement)) {
      e.preventDefault();
      app.goNav(e.button === 3 ? -1 : 1);
    }
  };
  const onGround = (e: MouseEvent): void => {
    if (!S.stage.wallOver || !S.stage.panes.length) return;
    const t = e.target as HTMLElement;
    if (t.closest(".x7-wg, .x7-sh, .x7-old, button, a, input, textarea, [data-act]") || !t.closest(".sg-floor")) return;
    toggleWall(S.stage, false);
    app.renderStage();
  };
  /* the drag handle between two windows: the widths are remembered per window */
  let drag: { l: HTMLElement; r: HTMLElement; lw: number; rw: number; left: number } | null = null;
  const onDown = (e: Event): void => {
    const d = (e.target as HTMLElement).closest<HTMLElement>(".x7-div");
    if (!d) return;
    const l = d.previousElementSibling as HTMLElement | null, r = d.nextElementSibling as HTMLElement | null;
    if (!l || !r) return;
    e.preventDefault();
    const lr = l.getBoundingClientRect(), rr = r.getBoundingClientRect();
    drag = { l, r, lw: lr.width, rw: rr.width, left: lr.left };
    l.style.transition = r.style.transition = "none";
    l.classList.remove("x7-chatdef");
    document.body.style.cursor = "col-resize";
  };
  const onMove = (e: PointerEvent): void => {
    if (!drag) return;
    share(drag, e.clientX - drag.left);
  };
  const share = (d: { l: HTMLElement; r: HTMLElement; lw: number; rw: number }, want: number): void => {
    const total = d.lw + d.rw, lw = Math.max(280, Math.min(total - 280, want));
    d.l.style.flexGrow = ((lw / total) * 2).toFixed(3);
    d.r.style.flexGrow = (((total - lw) / total) * 2).toFixed(3);
    app.notch.fit();
  };
  /* the same handle with the keyboard: the arrows move it a little */
  const onSplit = (e: KeyboardEvent): void => {
    if (!(e.target as HTMLElement).matches(".x7-div") || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    onDown(e);
    if (drag) share(drag, drag.lw + (e.key === "ArrowLeft" ? -40 : 40));
    onUp();
  };
  const onUp = (): void => {
    if (!drag) return;
    const { l, r } = drag;
    S.stage.grow[l.dataset["key"] as string] = Number(l.style.flexGrow);
    S.stage.grow[r.dataset["key"] as string] = Number(r.style.flexGrow);
    l.style.transition = r.style.transition = "";
    document.body.style.cursor = "";
    drag = null;
    app.renderStage();
  };
  /* Away turns on by itself after 15 minutes without the person on the computer, and ends when they are active again (L58). The timer is the app's (ctx.later). */
  let stopIdle: (() => void) | undefined;
  let autoAway = false;
  const active = (): void => {
    if (autoAway && S.awayOn) {
      autoAway = false;
      app.setAway(false);
    }
    stopIdle?.();
    stopIdle = ctx.later(IDLE_AWAY_MS, () => {
      if (S.awayOn) return;
      autoAway = true;
      app.setAway(true);
    });
  };
  root.addEventListener("click", onClick);
  root.addEventListener("click", onGround);
  root.addEventListener("keydown", onKey);
  root.addEventListener("keydown", onSplit);
  root.addEventListener("input", onInput);
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("contextmenu", onContext);
  /* the connection came back and Home had nothing to show: read again without being asked */
  const onOnline = (): void => void (S.read.failed && app.load());
  window.addEventListener("online", onOnline);
  document.addEventListener("keydown", onDoc);
  document.addEventListener("mouseup", onMouse);
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
  const activity = ["pointermove", "keydown", "pointerdown"];
  for (const ev of activity) document.addEventListener(ev, active, { passive: true });
  active();
  const offAt = atList(root, (el) => el === field, atNames(ctx.data), skillList({
    key: () => "",
    agent: async () => ((await ctx.data.get("shell.assistant")) as { agentId: string } | null)?.agentId ?? "",
    read: (agentId) => ctx.data.get("shell.skills", { agentId }),
  }));
  const offFiles = filesIn(root, (chosen) => app.attach.add(chosen), { over: () => app.attach.over(), say: (s) => notice(app, s) });
  return () => {
    offFiles();
    offAt();
    stopIdle?.();
    root.removeEventListener("click", onClick);
    root.removeEventListener("click", onGround);
    root.removeEventListener("keydown", onKey);
    root.removeEventListener("keydown", onSplit);
    root.removeEventListener("input", onInput);
    root.removeEventListener("pointerdown", onDown);
    root.removeEventListener("contextmenu", onContext);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("keydown", onDoc);
    document.removeEventListener("mouseup", onMouse);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    for (const ev of activity) document.removeEventListener(ev, active);
  };
}
