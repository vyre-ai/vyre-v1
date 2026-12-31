// The live view of a Space browser profile (owner decision 6 Nov: Chrome's own screencast and input, no virtual screen). Page.startScreencast sends JPEG frames of the profile's front tab; they go to
// everyone watching in the same wire format as the agent computer's live view (MJPEG over HTTP at /stream, a WebSocket at /ws that also carries the person's input), so the viewer is unchanged.
// A viewer needs a ticket that `stream` handed out for one profile; input is applied only while a person has taken that profile over. Input goes in as DevTools Input events.
//
// Messages from the viewer (JSON text): {t:"move",x,y,seq} {t:"down",n,seq} {t:"up",n,seq} {t:"key",name,down,seq} {t:"scroll",dx,dy,seq} {t:"type",text,seq} {t:"ping",seq} {t:"go",...} (page.ts) {t:"tab",...} (tabs.ts)
// {t:"view",video} and {t:"seen",n} change only what this viewer is sent (feed.ts): numbered frames, a few ahead at most, as video when asked. They need no take-over.
// Each is answered {t:"ack",seq,x,y,ms} once the browser has the input, or {t:"refused",seq,reason}. The viewer also hears where the page is, {t:"page",...} (page.ts), and which tabs are open, {t:"tabs",...} (tabs.ts).
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { Cdp } from "../../agent-computer/agentd/cdp.ts";
import { sleep } from "../../agent-computer/agentd/errors.ts";
import { acceptWebSocket } from "../../agent-computer/agentd/ws.ts";
import { createFeed } from "./feed.ts";
import { screenOf, takeOffPhone, wearPhone } from "./phone-screen.ts";
import type { Screen } from "./phone-screen.ts";
import { ffmpegEncoder } from "./video.ts";
import type { StartEncoder } from "./video.ts";
import { followPage, forWatcher, goOf, goTo } from "./page.ts";
import type { Go, PageAt } from "./page.ts";
import { tabMoveOf, tabsAt, tabsForWatcher } from "./tabs.ts";
import type { MakeTabMove } from "./tabs.ts";
import { requestTargetOk, safeUrl } from "../../agent-computer/agentd/safe-url.ts";

const TOKEN_TTL_MS = 5 * 60_000;
const BOUNDARY = "vyreframe";

// ---- frames ----------------------------------------------------------------------------------------------------------------------------------------

export interface Hub {
  /** `onPage` hears where the front tab is, and `onTabs` which tabs are open: at once when that is known, and after every change. */
  watch(onFrame: (jpeg: Buffer) => void, onPage?: (p: PageAt) => void, onTabs?: (open: HubTab[]) => void): () => void;
  /** Resolves once everybody who watches has heard which tabs are open and where the front one is now. */
  tellPage(): Promise<void>;
  viewers(): number;
  lastFrameAt(): number | null;
  latest(): Buffer | null;
  /** Show the front tab as a phone of this size sees it, or wide again (null). */
  setScreen(s: Screen | null): Promise<void>;
  /** How many pixels of the picture a phone pressed on make one of the page. A phone's pictures come in two sizes, so it says how wide the one it saw was. */
  scale(width?: number): number;
}

/** What the hub needs of a running browser: its tabs, the front one first, and a connection to one (over the browser's own DevTools pipe; no port). */
export type HubTab = { id: string; url: string; title: string };
export interface HubBrowser {
  tabs(): Promise<HubTab[]>;
  attach(targetId: string): Promise<Cdp>;
}

export interface HubOptions {
  /** The running browser, or null while it is not running. */
  chrome(): HubBrowser | null;
  /** Make sure the browser is up (a viewer of a sleeping profile wakes it). */
  wake(): Promise<void>;
  width?: number;
  height?: number;
  quality?: number;
  lingerMs?: number;
  /** A viewer came or went: the profile's activity clock. */
  activity?(): void;
  log?: (m: string) => void;
}

/** Frames of the front tab of one browser. Starts when the first viewer comes, follows the front tab, and stops a few seconds after the last viewer leaves. */
export function createScreencastHub(o: HubOptions): Hub {
  const watchers = new Set<(jpeg: Buffer) => void>();
  const readers = new Set<(p: PageAt) => void>();
  const listers = new Set<(open: HubTab[]) => void>();
  let page: PageAt | null = null;
  let open: HubTab[] = [];
  let where: ReturnType<typeof followPage> | null = null;
  let last: Buffer | null = null;
  let lastAt: number | null = null;
  let conn: Cdp | null = null;
  let target: string | null = null;
  let loop: Promise<void> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let screen: Screen | null = null;
  const log = o.log ?? (() => undefined);

  const push = (jpeg: Buffer): void => {
    last = jpeg;
    lastAt = Date.now();
    for (const w of watchers) w(jpeg);
  };

  /** How long a tab may take to answer: no other look at the tabs starts before that. */
  const ANSWER_MS = 5000;
  /** The line that was given a phone's size. */
  let worn: Cdp | null = null;
  /** The picture still being taken. Chrome puts the view back to the size it had when it began, so no size changes before it is done. */
  let shot: Promise<void> = Promise.resolve();
  /** Close the line to the tab, giving back a phone's size first. */
  async function drop(): Promise<void> {
    const c = conn;
    conn = null;
    if (!c) return;
    await shot;
    if (c === worn) await takeOffPhone(c).catch((e: unknown) => log(`screencast: ${e instanceof Error ? e.message : "failed"}`));
    c.close();
  }
  async function attach(b: HubBrowser, t: { id: string }): Promise<void> {
    await drop();
    const c = await b.attach(t.id);
    conn = c;
    target = t.id;
    c.on("Page.screencastFrame", (p) => {
      const data = p["data"];
      if (typeof data === "string" && conn === c) push(Buffer.from(data, "base64")); // a closed line's late frame is the old size
      c.send("Page.screencastFrameAck", { sessionId: p["sessionId"] }).catch(() => undefined);
    });
    const mine = followPage(c, (p) => {
      if (conn !== c) return;
      page = p;
      for (const f of readers) f(p);
    }, log);
    await c.send("Page.enable", {}, ANSWER_MS);
    where = mine;
    if (screen) {
      worn = c;
      await wearPhone(c, screen);
    }
    void mine.read();
    await c.send("Page.startScreencast", {
      format: "jpeg",
      quality: o.quality ?? 60,
      maxWidth: screen ? screen.width * 2 : (o.width ?? 1280),
      maxHeight: screen ? screen.height * 2 : (o.height ?? 800),
      everyNthFrame: 1,
    }, ANSWER_MS);
    // A page that is not changing sends no frame: give the viewer the picture as it is now. Nothing waits for it: of a page that is never drawn there is none, and the next look at the tabs comes after this.
    shot = c.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: o.quality ?? 60 }, ANSWER_MS).then(
      (taken) => {
        if (conn === c) push(Buffer.from(taken.data, "base64"));
      },
      () => undefined, // the next frame will do
    );
  }

  /** Look which tabs are open: tell it when that changed (or `again`), and follow the front one. */
  async function look(again: boolean): Promise<void> {
    try {
      const b = o.chrome();
      const now = (await b?.tabs()) ?? [];
      // no tabs is what a list that could not be read looks like too
      if (!b || now.length === 0 || watchers.size === 0) return;
      const changed = JSON.stringify(now) !== JSON.stringify(open);
      open = now;
      if (changed || again) for (const f of listers) f(open);
      if (now[0]!.id !== target || conn === null) await attach(b, now[0]!);
    } catch (e) {
      log(`screencast: ${e instanceof Error ? e.message : "failed"}`);
      conn?.close();
      conn = null;
      target = null;
    }
  }
  // one look at a time: two would open two connections to the same tab
  let looked: Promise<void> = Promise.resolve();
  const lookNow = (again: boolean): Promise<void> => (looked = looked.then(() => look(again)));

  async function run(gen: number): Promise<void> {
    while (gen === generation && watchers.size > 0) {
      try {
        if (o.chrome() === null) {
          await o.wake();
          continue;
        }
      } catch (e) {
        log(`screencast: ${e instanceof Error ? e.message : "failed"}`);
      }
      await lookNow(false);
      await sleep(700);
    }
    // nobody watched for a moment: who comes back before stop() needs a new loop
    if (gen === generation) loop = null;
  }

  /** Closing the line drops the phone size; the next one puts it on. The page is never loaded again for it: that could throw away what somebody had half typed. */
  async function fit(): Promise<void> {
    await drop();
    target = null;
    last = null;
    if (watchers.size > 0) await look(false);
  }

  const stop = (): void => {
    stopTimer = null;
    if (watchers.size > 0) return;
    generation += 1;
    loop = null;
    void drop();
    target = null;
    page = null;
    where = null;
    open = [];
  };

  return {
    watch(onFrame, onPage, onTabs) {
      watchers.add(onFrame);
      if (onPage) readers.add(onPage);
      if (onTabs) listers.add(onTabs);
      o.activity?.();
      if (stopTimer) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
      if (!loop) {
        generation += 1;
        loop = run(generation);
      }
      if (last) onFrame(last);
      if (page) onPage?.(page);
      if (open.length > 0) onTabs?.(open);
      return () => {
        watchers.delete(onFrame);
        if (onPage) readers.delete(onPage);
        if (onTabs) listers.delete(onTabs);
        o.activity?.();
        if (watchers.size === 0 && !stopTimer) stopTimer = setTimeout(stop, o.lingerMs ?? 3000);
      };
    },
    tellPage: async () => {
      await lookNow(true);
      await where?.read();
    },
    viewers: () => watchers.size,
    lastFrameAt: () => lastAt,
    latest: () => last,
    setScreen: (s) => {
      if (JSON.stringify(s) === JSON.stringify(screen)) return looked;
      screen = s;
      return (looked = looked.then(fit));
    },
    scale: (width) => (screen && width ? width / screen.width : 1),
  };
}

// ---- input -----------------------------------------------------------------------------------------------------------------------------------------

export interface Pointer {
  x: number;
  y: number;
}
export interface Input {
  /** One input; resolves once the browser has taken it, with where the pointer is. */
  call(req: Record<string, unknown>): Promise<Pointer>;
}

// X keysym names (what the viewer sends) to DevTools keys.
const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Return: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", vk: 9 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  BackSpace: { key: "Backspace", code: "Backspace", vk: 8 },
  Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  Delete: { key: "Delete", code: "Delete", vk: 46 },
  Left: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  Up: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  Right: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  Down: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  Home: { key: "Home", code: "Home", vk: 36 },
  End: { key: "End", code: "End", vk: 35 },
  Page_Up: { key: "PageUp", code: "PageUp", vk: 33 },
  Page_Down: { key: "PageDown", code: "PageDown", vk: 34 },
  space: { key: " ", code: "Space", vk: 32, text: " " },
};

/** A pointer and a keyboard for a browser, through DevTools. `page` gives a connection to the front tab (closed after each input: inputs are rare next to frames). */
export function createCdpInput(page: () => Promise<Cdp>): Input {
  let at: Pointer = { x: 0, y: 0 };
  let buttons = 0;
  const BUTTON: Record<number, { name: string; bit: number }> = {
    1: { name: "left", bit: 1 },
    2: { name: "middle", bit: 4 },
    3: { name: "right", bit: 2 },
  };
  return {
    async call(req) {
      const c = await page();
      try {
        const op = String(req["op"]);
        if (op === "move") {
          at = { x: Number(req["x"]), y: Number(req["y"]) };
          await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, buttons });
        } else if (op === "button") {
          const b = BUTTON[Number(req["n"])];
          if (!b) throw new Error("that button does not exist");
          const down = req["down"] === true;
          buttons = down ? buttons | b.bit : buttons & ~b.bit;
          await c.send("Input.dispatchMouseEvent", {
            type: down ? "mousePressed" : "mouseReleased",
            x: at.x,
            y: at.y,
            button: b.name,
            buttons,
            clickCount: 1,
          });
        } else if (op === "scroll") {
          await c.send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: at.x,
            y: at.y,
            deltaX: Number(req["dx"] ?? 0),
            deltaY: Number(req["dy"] ?? 0),
          });
        } else if (op === "key") {
          const name = String(req["name"]);
          const down = req["down"] === true;
          const k = KEYS[name];
          if (k)
            await c.send("Input.dispatchKeyEvent", {
              type: down ? (k.text ? "keyDown" : "rawKeyDown") : "keyUp",
              key: k.key,
              code: k.code,
              windowsVirtualKeyCode: k.vk,
              nativeVirtualKeyCode: k.vk,
              ...(down && k.text ? { text: k.text } : {}),
            });
          else if (name.length === 1) {
            if (down) await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, text: name });
            else await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: name });
          } else throw new Error(`I do not know the key ${name}`);
        } else if (op === "type") {
          await c.send("Input.insertText", { text: String(req["text"] ?? "") });
        } else if (op === "go") await goTo(c, req["go"] as Go);
        else throw new Error("I do not know that input");
        return at;
      } finally {
        c.close();
      }
    },
  };
}

// ---- the server ------------------------------------------------------------------------------------------------------------------------------------

/** What one ticket opens: the profile's frames and input, and whether a person has the controls. */
export interface ViewOf {
  hub: Hub;
  input: Input;
  /** Open, use or close a tab for the person who has the controls. */
  tab: MakeTabMove;
  takenOver(): boolean;
  /** Something the person did (counts, never what they typed), for the audit. */
  onInput(e: Record<string, unknown>): void;
}

export interface ViewServer {
  /** A ticket for one viewer of one profile, valid for five minutes. `personId` is the person it is for, so the views a person has open can be counted. */
  mint(profileId: string, personId?: string): string;
  /** How many live views (WebSocket, pinged by the relay) of this profile this person has open now. MJPEG views are not counted: they cannot prove they are alive. */
  viewersOf(profileId: string, personId: string): number;
  url(token: string, transport: "mjpeg" | "ws"): string;
  close(): void;
  viewers(): number;
}

export interface ViewDeps {
  port: number;
  /** What makes video of pictures; null sends pictures only. Default: ffmpeg. */
  encoder?: StartEncoder | null;
  address(): string;
  /** The view of a profile, or null when there is none. */
  viewOf(profileId: string): ViewOf | null;
  /** A person's view of a profile opened or closed: what they saw (a takeover later says whether the page was reloaded since). */
  seen?(profileId: string, personId: string): void;
  /** The control line on the same port (control.ts): true when the request was its own and has been answered. */
  control?(req: IncomingMessage, res: ServerResponse): boolean;
  /** The agent DevTools doorway on the same port (agentcdp.ts): true when the request or upgrade was its own and has been answered. */
  agentCdp?: {
    http(req: IncomingMessage, res: ServerResponse, url: URL): boolean;
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): boolean;
  };
}

export function startViewServer(d: ViewDeps): ViewServer {
  const tokens = new Map<string, { exp: number; profileId: string; personId?: string }>();
  let viewers = 0;
  /** The viewers on each page that told a phone's size. */
  const phones = new WeakMap<Hub, Set<object>>();
  const byPerson = new Map<string, number>();
  const count = (key: string | null, d: number): void => {
    if (!key) return;
    const n = (byPerson.get(key) ?? 0) + d;
    if (n > 0) byPerson.set(key, n);
    else byPerson.delete(key);
  };
  const keyOf = (got: { profileId: string; personId?: string }): string | null =>
    got.personId ? `${got.profileId}|${got.personId}` : null;
  const open = (t: string | null): { profileId: string; personId?: string; view: ViewOf } | null => {
    if (!t) return null;
    const e = tokens.get(t);
    if (!e) return null;
    if (e.exp < Date.now()) {
      tokens.delete(t);
      return null;
    }
    const view = d.viewOf(e.profileId);
    return view ? { profileId: e.profileId, ...(e.personId ? { personId: e.personId } : {}), view } : null;
  };

  const server: Server = createServer((req, res) => {
    if (!requestTargetOk(req.url)) {
      res.writeHead(400, { "content-type": "text/plain", connection: "close" }).end("Bad request.\n");
      return;
    }
    if (d.control?.(req, res)) return;
    const url = safeUrl(req.url, "http://browserd");
    if (d.agentCdp?.http(req, res, url)) return;
    if (url.pathname === "/stream") {
      const got = open(url.searchParams.get("t"));
      if (!got) {
        res.writeHead(401, { "content-type": "text/plain" }).end("This view needs a ticket.\n");
        return;
      }
      res.writeHead(200, {
        "content-type": `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
        "cache-control": "no-store",
        connection: "close",
      });
      // an MJPEG view cannot show it is alive (it sends nothing, and a still page sends it no frame that would fill a dead socket), so it never counts as the holder's open view: only a WebSocket
      // view, which the Space's relay pings and closes when it stops answering, keeps a takeover going (second and third looks, 12 Nov)
      viewers += 1;
      if (got.personId) d.seen?.(got.profileId, got.personId);
      const stop = got.view.hub.watch((jpeg) => {
        if (res.writableLength > 2 * 1024 * 1024) return;
        res.write(`--${BOUNDARY}\r\ncontent-type: image/jpeg\r\ncontent-length: ${jpeg.length}\r\n\r\n`);
        res.write(jpeg);
        res.write("\r\n");
      });
      res.once("close", () => {
        stop();
        viewers -= 1;
        if (got.personId) d.seen?.(got.profileId, got.personId);
      });
      return;
    }
    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found.\n");
  });

  server.on("upgrade", (req, socket, head) => {
    // A caller who resets the connection, signed in or not, is an error on this socket: with no listener it ends the process.
    socket.on("error", () => undefined);
    if (!requestTargetOk(req.url)) {
      socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
      return;
    }
    const url = safeUrl(req.url, "http://browserd");
    if (d.agentCdp?.upgrade(req, socket, head, url)) return;
    const got = url.pathname === "/ws" ? open(url.searchParams.get("t")) : null;
    if (!got) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\n");
      return;
    }
    const view = got.view;
    const ws = acceptWebSocket(req, socket, head);
    if (!ws) return;
    viewers += 1;
    count(keyOf(got), 1);
    if (got.personId) d.seen?.(got.profileId, got.personId);
    const feed = createFeed((bytes) => ws.send(bytes), d.encoder === undefined ? ffmpegEncoder : d.encoder);
    const stop = view.hub.watch(
      (jpeg) => feed.picture(jpeg),
      (p) => ws.send(JSON.stringify({ t: "page", ...(view.takenOver() ? p : forWatcher(p)) })),
      (open) => ws.send(JSON.stringify({ t: "tabs", tabs: (view.takenOver() ? tabsAt : tabsForWatcher)(open) })),
    );
    // a view that opens is wide until it says otherwise: a page last shown on a phone goes back when it is opened on a computer. Not while the phone that holds the controls is still here.
    if (!view.takenOver() || !phones.get(view.hub)?.size) void view.hub.setScreen(null);
    let gone = false;
    ws.onClose(() => {
      gone = true;
      const here = phones.get(view.hub);
      if (here?.delete(ws) && here.size === 0) void view.hub.setScreen(null);
      stop();
      feed.close();
      viewers -= 1;
      count(keyOf(got), -1);
      if (got.personId) d.seen?.(got.profileId, got.personId);
    });
    ws.onMessage((data, binary) => {
      if (binary || typeof data !== "string") return;
      const t0 = performance.now();
      let m: {
        t?: string;
        seq?: number;
        x?: number;
        y?: number;
        n?: number;
        name?: string;
        down?: boolean;
        dx?: number;
        dy?: number;
        text?: string;
        to?: string;
        url?: string;
        do?: string;
        id?: string;
        width?: number;
        height?: number;
        w?: number;
      };
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      const seq = typeof m.seq === "number" ? m.seq : 0; // it is written back in the answer, later: only a number goes
      if (m.t === "ping") {
        ws.send(JSON.stringify({ t: "pong", seq }));
        return;
      }
      if (m.t === "view") return feed.view((m as { video?: unknown }).video === true);
      if (m.t === "seen") return feed.seen(Number(m.n));
      if (!view.takenOver()) {
        ws.send(
          JSON.stringify({ t: "refused", seq, reason: "A person has to take over before the view takes input." }),
        );
        return;
      }
      if (m.t === "screen") {
        const screen = screenOf(m);
        if (!screen) return ws.send(JSON.stringify({ t: "refused", seq, reason: "That is not the size of a phone." }));
        phones.set(view.hub, (phones.get(view.hub) ?? new Set()).add(ws));
        void view.hub.setScreen(screen).then(() => ws.send(JSON.stringify({ t: "ack", seq })));
        return;
      }
      let req2: Record<string, unknown> | null = null;
      if (m.t === "move" && Number.isInteger(m.x) && Number.isInteger(m.y)) req2 = { op: "move", x: Math.round(m.x! / view.hub.scale(m.w)), y: Math.round(m.y! / view.hub.scale(m.w)) };
      else if ((m.t === "down" || m.t === "up") && Number.isInteger(m.n))
        req2 = { op: "button", n: m.n, down: m.t === "down" };
      else if (m.t === "key" && typeof m.name === "string" && m.name.length <= 32)
        req2 = { op: "key", name: m.name, down: m.down === true };
      else if (m.t === "scroll") req2 = { op: "scroll", dx: Number(m.dx ?? 0), dy: Number(m.dy ?? 0) };
      else if (m.t === "type" && typeof m.text === "string" && m.text.length <= 2000)
        req2 = { op: "type", text: m.text };
      const go = m.t === "go" ? goOf(m) : null;
      if (go) req2 = { op: "go", go };
      const tab = m.t === "tab" ? tabMoveOf(m) : null;
      if (!req2 && !tab) {
        ws.send(JSON.stringify({ t: "refused", seq, reason: "I do not know that input." }));
        return;
      }
      const done: Promise<Partial<Pointer>> = tab ? view.tab(tab, () => !gone).then(() => ({})) : view.input.call(req2!);
      done.then(
        async (p) => {
          if (go || tab) await view.hub.tellPage();
          // What the person typed is not written down: a count for text, and a key's name only when it is a named key (Enter, Tab), never a letter. An address is typed too: only that they went somewhere.
          const what = tab
            ? { do: tab.do }
            : go
            ? { to: go.to }
            : m.t === "type"
              ? { chars: m.text?.length }
              : m.t === "key"
                ? { down: m.down === true, ...(String(m.name).length > 1 ? { name: m.name } : {}) }
                : (req2 ?? {});
          view.onInput({ type: String(m.t), by: "person", ...what });
          ws.send(
            JSON.stringify({ t: "ack", seq, x: p.x, y: p.y, ms: Math.round((performance.now() - t0) * 100) / 100 }),
          );
        },
        (e: unknown) => {
          ws.send(JSON.stringify({ t: "refused", seq, reason: e instanceof Error ? e.message : "The input failed." }));
        },
      );
    });
  });

  server.listen(d.port, "0.0.0.0");

  return {
    mint(profileId, personId) {
      for (const [t, e] of tokens) if (e.exp < Date.now()) tokens.delete(t);
      const t = randomBytes(24).toString("hex");
      tokens.set(t, { exp: Date.now() + TOKEN_TTL_MS, profileId, ...(personId ? { personId } : {}) });
      return t;
    },
    url: (token, transport) =>
      transport === "ws"
        ? `ws://${d.address()}:${d.port}/ws?t=${token}`
        : `http://${d.address()}:${d.port}/stream?t=${token}`,
    close() {
      server.close();
    },
    viewers: () => viewers,
    viewersOf: (profileId, personId) => byPerson.get(`${profileId}|${personId}`) ?? 0,
  };
}
