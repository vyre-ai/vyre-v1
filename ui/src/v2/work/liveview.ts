// The live picture of an agent's browser inside the page area (the same stream the Computer tab uses: computers.browser.stream).
// The frames come from `ctx.data.stream`: the provider opens and authenticates the socket, reconnects it and keeps it alive. video.ts reads them; this file draws them on a canvas and, under control, sends the
// person's presses, wheel and keys up. Wire format: host/src/routes/browser-stream.ts and images/space-browser/browserd/view.ts.
// Ported from apps/app/src/places/chats/rightpane/BrowserLive.tsx (pointOf, keyMessages, the painter) without React.
import type { StreamHandle, StreamHandlers, StreamState } from "../surface.ts";
import { tabsIn } from "./tabs.ts";
import type { RealTab, TabMove } from "./tabs.ts";
import { deskSize, fingerScroll, phoneSize, tallSize, typingBox } from "./phone-live.ts";
import { createReader } from "./video.ts";
import type { Picture, Reader } from "./video.ts";
import { createScrollAhead } from "./scroll.ts";
import type { Clock } from "../clock.ts";

/** Where the page is, and whether there is one before and after it. */
export interface PageAt {
  url: string;
  back: boolean;
  forward: boolean;
}
export type Move = { to: "back" | "forward" | "reload" } | { to: "url"; url: string };

export interface LiveHandle {
  el: HTMLElement;
  /** Send the page somewhere; it waits for the controls like a letter does. */
  go(m: Move): void;
  /** Open, use or close a tab of the browser; it waits for the controls the same way. */
  tab(m: TabMove): void;
  /** Take the controls: the stream opens again on a ticket for that. Give them back: the open line stays and only shows. */
  setControl(on: boolean): void;
  /** The controls are given: the pass goes down the open line, and what was typed right behind it. Without a pass or an open line it opens again. */
  take(pass: string | undefined): void;
  /** The controls are asked for: the keyboard goes to the page, and what is typed is kept until they are there. With false they were refused, and it is thrown away. */
  expect(on: boolean): void;
  /** Bring up a phone's own keyboard; what is typed goes to the page. */
  keyboard(): void;
  dispose(): void;
}
export interface LiveDeps {
  /** Open the frame stream for who holds the controls. */
  stream(control: boolean, on: StreamHandlers): StreamHandle;
  /** The app's clock. Without it the picture waits for the far page to scroll. */
  later?: Clock["later"];
  /** Whether the person already holds the controls when the view opens. */
  control?: boolean;
  /** One quiet line about the view, and whether it means that the controls are gone ("A person has to take over before the view takes input."). */
  note?(text: string, lost: boolean): void;
  /** Where the page is, when the view opens and after every move. */
  page?(p: PageAt): void;
  /** Which tabs are open, when the view opens and after every change. */
  tabs?(list: RealTab[]): void;
  /** Tab goes to the page, for typing into a form there; Shift with Tab and Escape still leave the view. */
  tab?: boolean;
  /** No move is on its way any more: the browser took the last one and said where the page is, or it was refused or lost. */
  settled?(): void;
}

export const BROWSER_VIEW = { width: 1280, height: 800 } as const;
export const LEFT_BUTTON = 1;
/** How many presses and letters are kept while the view opens. */
const KEPT = 500;

/** A press at (x, y) in a box, in the units of a frame; the picture is drawn "contain", so a press on a bar goes to the nearest edge. */
export function pointOf(x: number, y: number, box: { width: number; height: number }, frame: { width: number; height: number } = BROWSER_VIEW): { x: number; y: number } {
  if (box.width <= 0 || box.height <= 0 || frame.width <= 0 || frame.height <= 0) return { x: 0, y: 0 };
  const k = Math.min(box.width / frame.width, box.height / frame.height);
  const ox = (box.width - frame.width * k) / 2,
    oy = (box.height - frame.height * k) / 2;
  return { x: Math.min(frame.width - 1, Math.max(0, Math.round((x - ox) / k))), y: Math.min(frame.height - 1, Math.max(0, Math.round((y - oy) / k))) };
}

/** A message the browser answers after it said where the page is and which tabs are open. */
const isMove = (m: Record<string, unknown>): boolean => m["t"] === "go" || m["t"] === "tab";

/** The keys the agent's browser knows, by its names for them. */
const KEY_NAMES: Record<string, string> = { Enter: "Enter", Backspace: "Backspace", Delete: "Delete", Home: "Home", End: "End", ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down", PageUp: "Page_Up", PageDown: "Page_Down" };

/** The modifier bits of a press or a key, as Chrome counts them. A Mac's Command is the page's Control: the browser there is a Linux one. */
export function modsOf(e: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);
}

/** What Command with an arrow does on a Mac, by the names the page knows. */
const MAC_ARROWS: Record<string, { name: string; ctrl: boolean }> = { ArrowLeft: { name: "Home", ctrl: false }, ArrowRight: { name: "End", ctrl: false }, ArrowUp: { name: "Home", ctrl: true }, ArrowDown: { name: "End", ctrl: true } };

/** What a key sends: a letter or digit alone is text; a key the browser knows by name, and select all, copy, cut, undo and redo, are a press and release with what is held; any other key is nothing. Paste is the browser's own. Tab and Escape are how a person leaves the view, unless `tab` gives Tab to the page. A sign that Option or AltGr makes (@) is text. */
export function keyMessages(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }, tab = false): Array<Record<string, unknown>> {
  const sign = e.altKey ? !/^[a-z0-9]$/i.test(e.key) : !e.ctrlKey;
  if (e.key.length === 1 && !e.metaKey && sign) return [{ t: "type", text: e.key }];
  const press = (name: string, mods: number): Array<Record<string, unknown>> => [true, false].map((down) => ({ t: "key", name, down, ...(mods ? { mods } : {}) }));
  if (e.key.length === 1) return (e.metaKey || e.ctrlKey) && !e.altKey && /^[acxzy]$/i.test(e.key) ? press(e.key.toLowerCase(), modsOf(e)) : [];
  const arrow = e.metaKey ? MAC_ARROWS[e.key] : undefined;
  if (arrow) return press(arrow.name, (arrow.ctrl ? 2 : 0) | (e.shiftKey ? 8 : 0));
  const name = Object.hasOwn(KEY_NAMES, e.key) ? KEY_NAMES[e.key]! : tab && e.key === "Tab" && !e.shiftKey ? "Tab" : null;
  if (!name) return [];
  // Option with an arrow or delete jumps a word on a Mac: Control does that in the page
  const mods = modsOf(e);
  return press(name, mods & 1 ? (mods & ~1) | 2 : mods);
}

/** The most a phone's page may change in height and still be a bar, not a keyboard. */
const BAR = 120;

/** The pointer shapes a page may ask for; any other word is not put on the view. */
const SHAPES = new Set(["default", "none", "context-menu", "help", "pointer", "progress", "wait", "cell", "crosshair", "text", "vertical-text", "alias", "copy", "move", "no-drop", "not-allowed", "grab", "grabbing", "all-scroll", "col-resize", "row-resize", "n-resize", "e-resize", "s-resize", "w-resize", "ne-resize", "nw-resize", "se-resize", "sw-resize", "ew-resize", "ns-resize", "nesw-resize", "nwse-resize", "zoom-in", "zoom-out"]);

export function createLiveView(deps: LiveDeps): LiveHandle {
  const el = document.createElement("div");
  el.className = "w-live";
  el.tabIndex = 0;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "The live page");
  const canvas = document.createElement("canvas");
  canvas.className = "w-live-c";
  el.appendChild(canvas);
  const line = document.createElement("div");
  line.className = "w-live-n";
  line.hidden = true;
  el.appendChild(line);

  let control = deps.control ?? false;
  let gone = false;
  let handle: StreamHandle | null = null;
  let seq = 0;
  let natural: { width: number; height: number } | null = null;
  let failed = false;
  let reader: Reader | null = null;
  let unreadable = 0;
  let expected = false;
  let ready = false;
  let kept: Record<string, unknown>[] = [];
  /** The moves the browser has not answered yet, by their number. */
  const moves = new Set<number>();
  /** The last message sent when the browser refused one: the first one it takes after that ends what was said about it. */
  let refusedAt: number | null = null;

  /** A press made while only watching. It is the one that asks for the controls, so it goes to the page once they are there. */
  let missed: { x: number; y: number; w: number; h: number } | null = null;
  /** How wide a phone was told to show the page; 0 while it is wide. */
  let told = 0;
  const say = (text: string | null): void => {
    line.hidden = text == null;
    line.textContent = text ?? "";
  };
  const send = (m: Record<string, unknown>): void => {
    if (control && ready) {
      handle?.send({ ...m, seq: ++seq });
      if (isMove(m)) moves.add(seq);
    } else if (kept.length < KEPT) kept.push(m);
  };

  /** What waits is thrown away, and moves on their way get no answer any more. */
  const drop = (): void => {
    const was = moves.size > 0 || kept.some(isMove);
    kept = [];
    moves.clear();
    if (was) deps.settled?.();
  };

  const flush = (): void => {
    const all = kept;
    kept = [];
    all.forEach(send);
  };

  /** A phone that holds the controls says its size, so it gets the page as a phone sees it. */
  const sizeNow = () => phoneSize(el) ?? deskSize(el);
  let toldHeight = 0;
  const sizeFor = () => (control ? sizeNow() : deskSize(el) ?? tallSize(el));
  const tellSize = (): void => {
    const size = ready ? sizeFor() : null;
    if (!size) return;
    told = size.width;
    toldHeight = size.height;
    if (control) return send({ t: "screen", ...size });
    // one that only watches on a computer gives the panel's shape, so the page fills it; never the sharpness, which would grow the agent's own pictures
    handle?.send({ t: "shape", width: size.width, height: size.height, desk: true });
  };

  /** Screen dots for one dot of the page. */
  const pageDot = (): number => {
    const r = el.getBoundingClientRect(),
      frame = natural ?? BROWSER_VIEW;
    return (frame.width * Math.min(r.width / frame.width, r.height / frame.height)) / (told || frame.width) || 1;
  };
  const ahead = deps.later && createScrollAhead(
    (by) => void (canvas.style.transform = by ? `translateY(${-by * pageDot()}px)` : ""),
    () => (el.getBoundingClientRect().height * 0.6) / pageDot(),
    deps.later,
  );
  const draw = (p: Picture): void => {
    const width = "displayWidth" in p ? p.displayWidth : p.width;
    const height = "displayHeight" in p ? p.displayHeight : p.height;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.getContext("2d")?.drawImage(p, 0, 0);
    natural = { width, height };
    ahead?.drawn();
    p.close();
    unreadable = 0;
  };
  /** A frame that cannot be read is skipped and the last good one stays; a long run of them is said. */
  const cannotRead = (): void => {
    if (++unreadable === 20) say("The picture cannot be read");
  };

  const STATE_LINE: Partial<Record<StreamState, string>> = { reconnecting: "Reconnecting", unavailable: "Could not reach the browser. Press to try again." };
  let address = "";
  const open = (): void => {
    handle?.close();
    ahead?.reset();
    failed = false;
    ready = false;
    say(null);
    reader?.close();
    const mine = createReader({ send: (m) => handle?.send(m), draw, unreadable: cannotRead });
    reader = mine;
    handle = deps.stream(control, {
      frame(f) {
        if (f instanceof ArrayBuffer) return mine.take(f);
        const m = f as { t?: string; seq?: number; reason?: string; lost?: boolean; url?: string; back?: boolean; forward?: boolean; tabs?: unknown } | null;
        // seq 0 is what the reader and the line's own pings send: nothing a person did, so a refusal of it is not theirs to read
        if (!m || (m.t === "refused" && m.seq === 0)) return;
        if (m.t === "at") ahead?.at(Number((f as { y?: unknown }).y) || 0);
        if (m.t === "page" && String(m.url ?? "") !== address) address = String(m.url ?? ""), ahead?.reset();
        if (m.t === "page") deps.page?.({ url: String(m.url ?? ""), back: m.back === true, forward: m.forward === true });
        if (m.t === "tabs") deps.tabs?.(tabsIn(m));
        const more = f as { c?: unknown; text?: unknown };
        if (m.t === "cursor" && typeof more.c === "string" && SHAPES.has(more.c)) el.style.cursor = control ? more.c : "";
        if (m.t === "copy" && typeof more.text === "string") copied(more.text);
        if ((m.t === "ack" || m.t === "refused") && moves.delete(m.seq ?? -1) && moves.size === 0) deps.settled?.();
        if (m.t === "refused" && m.reason) {
          refusedAt = seq;
          deps.note?.(m.reason, m.lost === true);
        } else if (m.t === "ack" && refusedAt !== null && (m.seq ?? 0) > refusedAt) {
          refusedAt = null;
          deps.note?.("", false);
        }
      },
      state(st) {
        failed = st === "unavailable";
        ready = st === "open";
        if (ready) mine.opened();
        // after what waited: those presses were made on the wide picture
        if (ready && control) flush();
        if (ready) tellSize();
        else if (failed || st === "reconnecting") drop(); // typed into a line that broke: never sent later, when the page may be another
        say(STATE_LINE[st] ?? null);
      },
    });
  };

  /** Where an event is on the page, in the picture's own dots. */
  const place = (e: MouseEvent): { x: number; y: number; w: number; h: number } => {
    const r = el.getBoundingClientRect(),
      frame = natural ?? BROWSER_VIEW;
    return { ...pointOf(e.clientX - r.left, e.clientY - r.top, { width: r.width, height: r.height }, frame), w: frame.width, h: frame.height };
  };
  // A mouse or pen is followed as it happens: pressed, moved and lifted are each sent when they are done, so hovering, dragging and marking words work.
  // Nothing waits for the browser's own click, which a redraw or a small slip of the hand can swallow. A finger keeps the tap and the drag that scrolls.
  let touching = false;
  let pressed = 0;
  let last = { at: 0, x: 0, y: 0, n: 0, count: 0 };
  let moving: PointerEvent | null = null;
  const BUTTONS: Record<number, number> = { 0: LEFT_BUTTON, 1: 2, 2: 3 };
  const heldBits = (n: number): number => (n === LEFT_BUTTON ? 1 : n === 2 ? 4 : n === 3 ? 2 : 0);
  /** The latest place of the pointer, sent once a frame however often it moved. */
  const sendMove = (): void => {
    const e = moving;
    moving = null;
    if (!e || gone || !control || !ready) return;
    const mods = modsOf(e);
    handle?.send({ t: "move", ...place(e), ...(pressed ? { buttons: heldBits(pressed) } : {}), ...(mods ? { mods } : {}), seq: ++seq });
  };
  const onDown = (e: PointerEvent): void => {
    touching = e.pointerType === "touch";
    const n = BUTTONS[e.button];
    if (touching || !n || (e.target as Element).closest("button, input, textarea")) return;
    if (failed) return open();
    if (!control && !expected) return;
    e.preventDefault(); // the app behind must not mark its own text while the page is dragged over
    el.focus({ preventScroll: true });
    try {
      el.setPointerCapture(e.pointerId);
    } catch { // standard-ok: a pointer that is already gone cannot be held, and there is nothing to tell
      // a pointer that is already gone
    }
    sendMove();
    const again = n === last.n && e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5;
    const count = again ? Math.min(3, last.count + 1) : 1;
    last = { at: e.timeStamp, x: e.clientX, y: e.clientY, n, count };
    pressed = n;
    const mods = modsOf(e);
    send({ t: "move", ...place(e), ...(mods ? { mods } : {}) });
    send({ t: "down", n, ...(count > 1 ? { count } : {}), ...(mods ? { mods } : {}) });
  };
  const onMove = (e: PointerEvent): void => {
    if (e.pointerType === "touch" || !control || !ready) return;
    const waiting = moving !== null;
    moving = e;
    if (!waiting) requestAnimationFrame(sendMove);
  };
  const onUp = (e: PointerEvent): void => {
    const n = pressed;
    if (!n || (e.type === "pointerup" && BUTTONS[e.button] !== n)) return;
    sendMove();
    pressed = 0;
    const mods = modsOf(e);
    send({ t: "move", ...place(e), ...(mods ? { mods } : {}) });
    send({ t: "up", n, ...(last.count > 1 ? { count: last.count } : {}), ...(mods ? { mods } : {}) });
  };
  const onMenu = (e: Event): void => {
    if (control) e.preventDefault(); // the right button is the page's
  };
  /** A tap with a finger. A mouse has already said everything by the time the browser calls it a click. */
  const onPress = (e: MouseEvent): void => {
    if (!control && !expected) {
      // whoever asks for the controls does so in this same press, further up the page; nobody else may use it later
      if (e.detail !== 0 && !(touching && finger.dragged()) && !(e.target as Element).closest("button, input, textarea")) {
        missed = place(e);
        // the window hears this press last of all
        window.addEventListener("click", () => (missed = null), { once: true });
      }
      return;
    }
    if (!touching) return;
    if (failed) return open();
    if (finger.dragged()) return;
    const p = place(e);
    send({ t: "move", ...p });
    send({ t: "down", n: LEFT_BUTTON });
    send({ t: "up", n: LEFT_BUTTON });
    el.focus();
  };
  // Safari lets only the key press itself write the clipboard, so the write starts there and is filled when the page's text arrives.
  let waitingCopy: ((text: string) => void) | null = null;
  const claimClipboard = (): void => {
    if (typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return;
    const text = new Promise<Blob>((done) => (waitingCopy = (t) => done(new Blob([t], { type: "text/plain" }))));
    navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]).catch(() => undefined); // standard-ok: a browser that refuses the clipboard leaves it as it was
  };
  const copied = (text: string): void => {
    const take = waitingCopy;
    waitingCopy = null;
    if (take) take(text);
    else navigator.clipboard?.writeText(text).catch(() => undefined); // standard-ok: a browser that refuses the clipboard leaves it as it was
  };
  const onWheel = (e: WheelEvent): void => {
    if (!control || !ready) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1;
    send({ t: "scroll", dx: e.deltaX * k, dy: e.deltaY * k });
    ahead?.wheel(e.deltaY * k);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (!control && !expected) return;
    const out = keyMessages(e, deps.tab);
    if (out.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (control && (e.metaKey || e.ctrlKey) && /^[cx]$/i.test(e.key)) claimClipboard();
    for (const m of out) send(m);
  };
  const finger = fingerScroll(el, (dx, dy) => {
    if (!control || !ready) return;
    const r = el.getBoundingClientRect(),
      frame = natural ?? BROWSER_VIEW;
    // one dot under the finger, in the page's own dots
    const k = (told || frame.width) / (frame.width * Math.min(r.width / frame.width, r.height / frame.height) || 1);
    send({ t: "scroll", dx: dx * k, dy: dy * k });
    ahead?.wheel(dy * k);
  });
  const typing = typingBox((key) => {
    if (!control && !expected) return;
    for (const m of keyMessages({ key }, deps.tab)) send(m);
  });
  el.append(typing.el);
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    typing.letters(e.clipboardData?.getData("text") ?? "");
  });
  // turned on its side the phone has another width. A bar coming or going changes the height a little and is told too; the keyboard takes far more, and is not told
  const turned = new ResizeObserver(() => {
    const size = sizeFor();
    if (size && (size.width !== told || (size.height !== toldHeight && ("desk" in size || Math.abs(size.height - toldHeight) <= BAR)))) tellSize();
  });
  turned.observe(el);
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onUp);
  el.addEventListener("contextmenu", onMenu);
  el.addEventListener("click", onPress);
  el.addEventListener("wheel", onWheel, { passive: false });
  el.addEventListener("keydown", onKey, true);
  el.toggleAttribute("data-ctl", control);
  open();

  const setControl = (on: boolean): void => {
    // the news that control is ours can come before the answer that brings the pass: opening now would lose the open line
    if (on === control || (on && expected)) return;
    openWith(on);
  };
  const openWith = (on: boolean): void => {
    if (on === control) return;
    control = on;
    expected = false;
    el.toggleAttribute("data-ctl", on);
    if (on) return open();
    told = 0;
    pressed = 0;
    el.style.cursor = "";
    drop();
    // the picture stays on its line: no input is sent without control, the Space refuses it too, and the next take-over sends its own pass
    if (!ready) open();
    else tellSize();
  };
  /** A press on a view that could not be reached tries again, and the move goes with it. */
  const move = (m: Record<string, unknown>): void => {
    if (failed) open();
    send(m);
  };
  return {
    el,
    go: (m) => move({ t: "go", ...m }),
    tab: (m) => move({ t: "tab", ...m }),
    setControl,
    take(pass) {
      if (control || !pass || !ready) return openWith(true);
      control = true;
      expected = false;
      el.toggleAttribute("data-ctl", true);
      handle?.send({ t: "control", ticket: pass, seq: ++seq });
      flush();
      tellSize();
    },
    expect(on) {
      expected = on;
      drop();
      if (!on) return;
      el.focus({ preventScroll: true });
      if (!missed) return;
      send({ t: "move", ...missed });
      send({ t: "down", n: LEFT_BUTTON });
      send({ t: "up", n: LEFT_BUTTON });
      missed = null;
    },
    keyboard: () => typing.el.focus(),
    dispose() {
      gone = true;
      turned.disconnect();
      finger.off();
      reader?.close();
      handle?.close();
      ahead?.close();
      handle = null;
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("contextmenu", onMenu);
      el.removeEventListener("click", onPress);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey, true);
      el.remove();
    },
  };
}
