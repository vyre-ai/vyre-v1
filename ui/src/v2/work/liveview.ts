// The live picture of an agent's browser inside the page area (the same stream the Computer tab uses: computers.browser.stream).
// The frames come from `ctx.data.stream`: the provider opens and authenticates the socket, reconnects it and keeps it alive. This file paints the frames on a canvas and, under control, sends the
// person's presses, wheel and keys up. Wire format: host/src/routes/browser-stream.ts and images/space-browser/browserd/view.ts.
// Ported from apps/app/src/places/chats/rightpane/BrowserLive.tsx (pointOf, keyMessages, the painter) without React.
import type { StreamHandle, StreamHandlers, StreamState } from "../surface.ts";

export interface LiveHandle {
  el: HTMLElement;
  /** Take or give back the controls: the stream opens again on a ticket for that. */
  setControl(on: boolean): void;
  dispose(): void;
}
export interface LiveDeps {
  /** Open the frame stream for who holds the controls. */
  stream(control: boolean, on: StreamHandlers): StreamHandle;
  /** Whether the person already holds the controls when the view opens. */
  control?: boolean;
  /** One quiet line about the view ("A person has to take over before the view takes input."). */
  note?(text: string): void;
}

export const BROWSER_VIEW = { width: 1280, height: 800 } as const;
export const LEFT_BUTTON = 1;

/** A press at (x, y) in a box, in the units of a frame; the picture is drawn "contain", so a press on a bar goes to the nearest edge. */
export function pointOf(x: number, y: number, box: { width: number; height: number }, frame: { width: number; height: number } = BROWSER_VIEW): { x: number; y: number } {
  if (box.width <= 0 || box.height <= 0 || frame.width <= 0 || frame.height <= 0) return { x: 0, y: 0 };
  const k = Math.min(box.width / frame.width, box.height / frame.height);
  const ox = (box.width - frame.width * k) / 2,
    oy = (box.height - frame.height * k) / 2;
  return { x: Math.min(frame.width - 1, Math.max(0, Math.round((x - ox) / k))), y: Math.min(frame.height - 1, Math.max(0, Math.round((y - oy) / k))) };
}

/** What a key sends: a letter or digit alone is text; a named key or one with Ctrl, Alt or Meta is a press and release. Tab and Escape are how a person leaves the view. */
export function keyMessages(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): Array<Record<string, unknown>> {
  if (e.key === "Tab" || e.key === "Escape") return [];
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return [{ t: "type", text: e.key }];
  if (e.key.length > 32 || e.key === "Dead" || e.key === "Unidentified") return [];
  return [
    { t: "key", name: e.key, down: true },
    { t: "key", name: e.key, down: false },
  ];
}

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
  let waiting: ArrayBuffer | null = null;
  let painting = false;
  let unreadable = 0;

  const say = (text: string | null): void => {
    line.hidden = text == null;
    line.textContent = text ?? "";
  };
  const send = (m: Record<string, unknown>): void => handle?.send({ ...m, seq: ++seq });

  const paint = async (): Promise<void> => {
    painting = true;
    try {
      while (waiting && !gone) {
        const jpeg = waiting;
        waiting = null;
        try {
          const bmp = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
          if (gone) return void bmp.close();
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
            canvas.width = bmp.width;
            canvas.height = bmp.height;
          }
          canvas.getContext("2d")?.drawImage(bmp, 0, 0);
          natural = { width: bmp.width, height: bmp.height };
          bmp.close();
        } catch {
          // a frame that cannot be read is skipped and the last good one stays; a long run of them is said
          if (++unreadable === 20) say("The picture cannot be read");
          continue;
        }
        unreadable = 0;
      }
    } finally {
      painting = false;
    }
  };

  const STATE_LINE: Partial<Record<StreamState, string>> = { reconnecting: "Reconnecting", unavailable: "Could not reach the browser. Press to try again." };
  const open = (): void => {
    handle?.close();
    failed = false;
    say(null);
    handle = deps.stream(control, {
      frame(f) {
        if (f instanceof ArrayBuffer) {
          waiting = f;
          if (!painting) void paint();
          return;
        }
        const m = f as { t?: string; reason?: string } | null;
        if (m && m.t === "refused" && m.reason) deps.note?.(m.reason);
      },
      state(st) {
        failed = st === "unavailable";
        say(STATE_LINE[st] ?? null);
      },
    });
  };

  const onPress = (e: MouseEvent): void => {
    if (failed) return open();
    if (!control) return;
    const r = el.getBoundingClientRect();
    const p = pointOf(e.clientX - r.left, e.clientY - r.top, { width: r.width, height: r.height }, natural ?? BROWSER_VIEW);
    send({ t: "move", x: p.x, y: p.y });
    send({ t: "down", n: LEFT_BUTTON });
    send({ t: "up", n: LEFT_BUTTON });
    el.focus();
  };
  const onWheel = (e: WheelEvent): void => {
    if (!control) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1;
    send({ t: "scroll", dx: e.deltaX * k, dy: e.deltaY * k });
  };
  const onKey = (e: KeyboardEvent): void => {
    if (!control) return;
    const out = keyMessages(e);
    if (out.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    for (const m of out) send(m);
  };
  el.addEventListener("click", onPress);
  el.addEventListener("wheel", onWheel, { passive: false });
  el.addEventListener("keydown", onKey, true);
  open();

  return {
    el,
    setControl(on) {
      if (on === control) return;
      control = on;
      open();
    },
    dispose() {
      gone = true;
      handle?.close();
      handle = null;
      el.removeEventListener("click", onPress);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey, true);
      el.remove();
    },
  };
}
