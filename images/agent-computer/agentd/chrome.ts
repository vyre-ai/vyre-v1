// The browser of the agent computer: Chromium on the Xvfb display with its profile on the profile disk, driven over the DevTools Protocol (cdp.ts). The tools here are the Chrome tools of
// modules/computers (handlers/tools/chrome.ts) that agentd answers itself: open, tabs, state, status, snapshot with refs, click, type, fill, act, wait, screenshot, eval, plan, stop, resume, send.
// What it does not answer yet (none now) and a #Handle.field is filled by main.ts from the host (vault.ts).
//
// Outward acts are held, not done: a click on something that sends, posts, pays or deletes answers with a heldId, and only chrome_send (behind the Gate) does it.
import { createPointerNote, labelOf } from "./pointer.ts";
import type { LabelInput } from "./pointer.ts";
import { extensionStatus } from "./extension-state.ts";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { connectCdp, connectPipe } from "./cdp.ts";
import type { Cdp, CdpPipe, CdpTap } from "./cdp.ts";
import { AgentError, badInput, notFound, paused, sleep, unavailable } from "./errors.ts";
import { browserBounds } from "./desktop.ts";
import type { Screen } from "./x11.ts";
import { judgeFacts, PAGE_FACTS } from "./judge.js";
import type { Facts, Verdict } from "./judge.js";
import { evalIsolated, runMain } from "./eval-world.js";
import { uploadAnswer, uploadScript } from "./upload.ts";

/** Rank of an act: what the door cleared for this call must be at least what the page says the act is. */
const RANK: Record<string, number> = { none: 0, send: 1, delete: 2, pay: 3 };
const NONE: Verdict = { act: "none", kind: "none", why: "", cantTell: false };

const DEFAULT_PORT = 9222;
/** The facts of the element an act is about, read inside the page by judge.js: a ref, the element with focus (a typed Return), or the point a click lands on. */
type Aim = { ref: string } | { active: true } | { x: number; y: number };
const aimExpression = (a: Aim): string =>
  "ref" in a
    ? `document.querySelector('[data-vyre-ref=${JSON.stringify(a.ref)}]')`
    : "active" in a
      ? `(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a && a !== document.body ? a : null; })()`
      : `(() => { const e = document.elementFromPoint(${Number(a.x)}, ${Number(a.y)}); return e ? (e.closest("a,button,input,select,textarea,summary,label,[role=button],[role=link],[onclick]") || e) : null; })()`;
const HOLD_TTL_MS = 15 * 60_000;

export interface ChromeState {
  /** Pause the browser tools (Esc, or a person at the controls). */
  stopped: boolean;
  tabLimit: number;
}

interface Target {
  id: string;
  type: string;
  url: string;
  title: string;
  webSocketDebuggerUrl?: string;
}
interface Held {
  run: () => Promise<void>;
  what: string;
  at: number;
}

export type { Pointer } from "./pointer.ts";

export interface Chrome {
  /** The agent's last action on a page, or null when it has not acted since this browser started. */
  pointer?(): import("./pointer.ts").Pointer | null;
  ready(): Promise<void>;
  alive(): boolean;
  /** The DevTools port of this browser on 127.0.0.1, or null when it talks over its pipe and opens no port. */
  readonly port: number | null;
  /** The page tabs, the front one first. */
  tabs(): Promise<Target[]>;
  /** The tab a call that names none works in, when it is not simply the front one. */
  current?(): string | null;
  /** The browser target itself (Browser.*, Storage.*, Target.*). Close it when done. */
  browser(): Promise<Cdp>;
  /** A raw DevTools stream for an agent's own CDP client over the same pipe, or null when this browser opened a port or is not running. */
  tap?(): CdpTap | null;
  /** A connection to one tab by id. Close it when done. */
  attach(targetId: string): Promise<Cdp>;
  tool(name: string, args: Record<string, unknown>, state: ChromeState): Promise<Record<string, unknown>>;
  /** For sessions and sign-out: a connection to any page target. */
  page(): Promise<Cdp>;
  heldIds(): string[];
  /** Is Vyre for Chrome loaded: the flag it was started with, and its running workers. */
  extension(): Promise<{ configured: boolean; workers: number; state?: "running" | "asleep" | "missing" }>;
  stop(): void;
  /** Close the browser the way a person does (Browser.close), so cookies and local storage are written to the profile folder, then stop it if it is still there after a few seconds. */
  shutdown(): Promise<void>;
}

async function fetchJson<T>(base: string, path: string, method = "GET"): Promise<T> {
  const r = await fetch(`${base}${path}`, { method });
  if (!r.ok) throw unavailable(`the browser answered ${r.status} to ${path}`);
  const text = await r.text();
  // /json/activate and /json/close answer a plain sentence ("Target activated", "Target is closing"), not JSON
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    return {} as T;
  }
}

/** How the browser is started. The agent computer uses the defaults (a window on its Xvfb screen, port 9222). The Space browser (images/space-browser) runs one headless Chromium per profile, each on its own port. */
export interface ChromeOptions {
  /** DevTools port. Default 9222. */
  port?: number;
  /** Run without a screen (headless=new). Needs no `screen`. */
  headless?: boolean;
  /** Window size when headless. Default 1280x800. */
  size?: { width: number; height: number };
  /** Extra command line flags. */
  flags?: readonly string[];
  /** Extra environment for the browser process (for example the profile's bridge folder). */
  env?: Record<string, string>;
  /**
   * Talk to the browser over --remote-debugging-pipe and open no DevTools port. The Space browser runs one browser per agent in one container, so a port on 127.0.0.1 would let one agent's pages open
   * another agent's DevTools; a pipe is held only by this process. `port` is ignored.
   */
  pipe?: boolean;
}

export function launchChrome(
  screen: Screen | null,
  profileDir: string,
  extensionDir: string | null,
  log: (m: string) => void,
  opts: ChromeOptions = {},
): Chrome {
  const PIPE = opts.pipe === true;
  const PORT = opts.port ?? DEFAULT_PORT;
  const BASE = `http://127.0.0.1:${PORT}`;
  const getJson = <T>(path: string, method = "GET"): Promise<T> => fetchJson<T>(BASE, path, method);
  let pipe: CdpPipe | null = null;
  // over the pipe there is no /json/list, which lists the front tab first: the order is kept here, the newest tab and the one last brought forward first, as Chrome does
  const order: string[] = [];
  const toFront = (id: string): void => {
    const i = order.indexOf(id);
    if (i >= 0) order.splice(i, 1);
    order.unshift(id);
  };
  const needPipe = (): CdpPipe => {
    if (!pipe || pipe.closed()) throw unavailable("the browser is not running");
    return pipe;
  };
  let proc: ChildProcess | null = null;
  let up: Promise<void> | null = null;
  let active: string | null = null;
  const held = new Map<string, Held>();
  let heldN = 0;
  // The page size each tab was asked to wear, so every fresh connection to the tab puts it back.
  const sizes = new Map<string, { width: number; height: number; zoom: number }>();

  const start = (): Promise<void> => {
    if (up) return up;
    up = (async () => {
      for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
        try {
          rmSync(join(profileDir, f), { force: true });
        } catch {
          /* not there */
        }
      }
      const headless = opts.headless === true || screen === null;
      const bounds = headless
        ? { x: 0, y: 0, width: opts.size?.width ?? 1280, height: opts.size?.height ?? 800 }
        : browserBounds(screen);
      const args = [
        ...(headless ? ["--headless=new"] : []),
        "--disable-dev-shm-usage",
        "--disable-gpu",
        `--user-data-dir=${profileDir}`,
        ...(PIPE
          ? ["--remote-debugging-pipe"]
          : [`--remote-debugging-port=${PORT}`, "--remote-debugging-address=127.0.0.1"]),
        `--window-position=${bounds.x},${bounds.y}`,
        `--window-size=${bounds.width},${bounds.height}`,
        ...(opts.flags ?? []),
        "--no-first-run",
        "--no-default-browser-check",
        "--password-store=basic",
        "--disable-features=Translate,MediaRouter,Vulkan",
        ...(extensionDir && existsSync(join(extensionDir, "manifest.json"))
          ? [`--load-extension=${extensionDir}`]
          : []),
        "about:blank",
      ];
      const p = spawn("chromium", args, {
        env: { ...process.env, ...(screen && !headless ? { DISPLAY: screen.display } : {}), ...(opts.env ?? {}) },
        stdio: PIPE ? ["ignore", "ignore", "pipe", "pipe", "pipe"] : ["ignore", "ignore", "pipe"],
      });
      proc = p;
      p.stderr!.on("data", (c: Buffer) => {
        const t = c.toString("utf8").trim();
        if (/error|fatal/i.test(t)) log(`chromium: ${t.slice(0, 300)}`);
      });
      p.on("exit", () => {
        if (proc === p) {
          proc = null;
          pipe = null;
          order.length = 0;
        }
        up = null;
      });
      // a process that could not be made (EAGAIN: the container's process cap is reached) is this start's failure, never an unhandled error that ends the program holding every other browser
      let spawnError: Error | null = null;
      p.on("error", (e) => {
        spawnError = e;
        if (proc === p) {
          proc = null;
          pipe = null;
        }
        up = null;
        log(`chromium: ${e.message.slice(0, 200)}`);
      });
      if (PIPE) {
        // fd 3 is what the browser reads, fd 4 what it writes
        const conn = connectPipe(p.stdio[3] as NodeJS.WritableStream, p.stdio[4] as NodeJS.ReadableStream);
        pipe = conn;
        conn.onBrowser("Target.targetCreated", (e) => {
          const t = e["targetInfo"] as { targetId?: string; type?: string } | undefined;
          if (t?.type === "page" && t.targetId) toFront(t.targetId);
        });
        conn.onBrowser("Target.targetDestroyed", (e) => {
          const id = String(e["targetId"]);
          const i = order.indexOf(id);
          if (i >= 0) order.splice(i, 1);
          sizes.delete(id);
        });
      }
      for (let i = 0; i < 300; i++) {
        if (spawnError)
          throw unavailable(`the browser could not be started: ${(spawnError as Error).message.slice(0, 120)}`);
        if (p.exitCode !== null) throw unavailable("the browser exited while starting");
        try {
          if (PIPE) {
            await needPipe().browser.send("Target.setDiscoverTargets", { discover: true }, 1000);
            return;
          }
          await getJson("/json/version");
          return;
        } catch {
          await sleep(100);
        }
      }
      throw unavailable("the browser did not start in 30 seconds");
    })();
    up.catch(() => {
      up = null;
    });
    return up;
  };

  // What a tab logged, from the first time a tool touched it: console messages and network requests. Kept small; the oldest go first.
  interface Log {
    console: Array<{ level: string; text: string; at: number }>;
    net: Array<{ id: string; url: string; method: string; status?: number; type?: string; at: number }>;
    conn: Cdp;
  }
  const logs = new Map<string, Log>();
  const watch = async (t: Target): Promise<Log> => {
    const have = logs.get(t.id);
    if (have) return have;
    const conn = await connect(t);
    const log: Log = { console: [], net: [], conn };
    logs.set(t.id, log);
    conn.on("Runtime.consoleAPICalled", (p) => {
      const args = (p["args"] as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
      log.console.push({
        level: String(p["type"]),
        text: args
          .map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? "")))
          .join(" ")
          .slice(0, 2000),
        at: Date.now(),
      });
      if (log.console.length > 500) log.console.shift();
    });
    conn.on("Network.requestWillBeSent", (p) => {
      const r = p["request"] as { url: string; method: string };
      log.net.push({
        id: String(p["requestId"]),
        url: r.url.slice(0, 2000),
        method: r.method,
        type: String(p["type"] ?? ""),
        at: Date.now(),
      });
      if (log.net.length > 500) log.net.shift();
    });
    conn.on("Network.responseReceived", (p) => {
      const e = log.net.find((x) => x.id === p["requestId"]);
      if (e) e.status = (p["response"] as { status: number }).status;
    });
    await conn.send("Runtime.enable");
    await conn.send("Network.enable");
    return log;
  };

  const allTargets = async (): Promise<Target[]> => {
    if (!PIPE) return getJson<Target[]>("/json/list");
    const r = await needPipe().browser.send<{
      targetInfos?: Array<{ targetId: string; type: string; url: string; title: string }>;
    }>("Target.getTargets");
    const rows = (r.targetInfos ?? []).map((t) => ({ id: t.targetId, type: t.type, url: t.url, title: t.title }));
    const rank = (id: string): number => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    return rows.sort((a, b) => rank(a.id) - rank(b.id));
  };
  const targets = async (): Promise<Target[]> => (await allTargets()).filter((t) => t.type === "page");
  /** A new tab on a page, brought to the front. */
  const newTab = async (url: string): Promise<Target> => {
    if (!PIPE) return getJson<Target>(`/json/new?${encodeURIComponent(url)}`, "PUT");
    const r = await needPipe().browser.send<{ targetId: string }>("Target.createTarget", { url });
    toFront(r.targetId);
    return { id: r.targetId, type: "page", url, title: "" };
  };
  const activate = async (id: string): Promise<void> => {
    if (!PIPE) {
      await getJson(`/json/activate/${id}`);
      return;
    }
    await needPipe().browser.send("Target.activateTarget", { targetId: id });
    toFront(id);
  };
  const closeTab = async (id: string): Promise<void> => {
    if (!PIPE) {
      await getJson(`/json/close/${id}`);
      return;
    }
    await needPipe().browser.send("Target.closeTarget", { targetId: id });
  };
  const browserConn = async (): Promise<Cdp> => {
    if (PIPE) return needPipe().browser;
    const v = await getJson<{ webSocketDebuggerUrl?: string }>("/json/version");
    if (!v.webSocketDebuggerUrl) throw unavailable("the browser gave no DevTools address");
    return connectCdp(v.webSocketDebuggerUrl, 3000);
  };
  const pick = async (tabId: unknown): Promise<Target> => {
    const all = await targets();
    const id = typeof tabId === "string" && tabId !== "" ? tabId : (active ?? all[0]?.id);
    const t = all.find((x) => x.id === id) ?? (typeof tabId === "string" && tabId !== "" ? undefined : all[0]);
    if (!t)
      throw notFound(typeof tabId === "string" && tabId !== "" ? `There is no tab ${tabId}.` : "There is no open tab.");
    return t;
  };
  const connect = async (t: Target): Promise<Cdp> => {
    if (PIPE) return needPipe().attach(t.id);
    if (!t.webSocketDebuggerUrl) throw unavailable("that tab cannot be controlled");
    return connectCdp(t.webSocketDebuggerUrl);
  };
  const applySize = async (c: Cdp, id: string): Promise<void> => {
    const z = sizes.get(id);
    if (!z) return;
    await c.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round((z.width * 100) / z.zoom),
      height: Math.round((z.height * 100) / z.zoom),
      deviceScaleFactor: z.zoom / 100,
      mobile: false,
    });
  };
  const sized = async (t: Target): Promise<Cdp> => {
    const c = await connect(t);
    try {
      await applySize(c, t.id);
      return c;
    } catch (e) {
      c.close();
      throw e;
    }
  };
  /** `again`: the step only reads (or navigates to an address, which is the same done twice), so it may be done once more on the tab in front when the one it began on went. An act (a click, typed text, a
   * script) is never repeated: it may have happened on the tab that went, and doing it again could do it twice. */
  const withTab = async <T>(tabId: unknown, f: (c: Cdp, t: Target) => Promise<T>, again = false): Promise<T> => {
    let t = await pick(tabId);
    let c: Cdp;
    // the front tab can close between the list and the attach (a browser that brought back its tabs closes its blank first one): the next one is taken, unless the call named that tab
    try {
      c = await sized(t);
    } catch (e) {
      if (
        !(typeof tabId !== "string" || tabId === "") ||
        !/No target with given id/i.test(e instanceof Error ? e.message : "")
      )
        throw e;
      if (active === t.id) active = null;
      await sleep(100);
      t = await pick(undefined);
      c = await sized(t);
    }
    await watch(t).catch(() => undefined);
    try {
      return await f(c, t);
    } catch (e) {
      // the front tab went while the step worked on it (a browser that just started brings back its tabs and closes its blank one): a read, or going to an address, that named no tab is done once more on
      // the tab in front now; an act is not (it may have happened before the tab went), and its error says what failed
      if (
        !again ||
        (typeof tabId === "string" && tabId !== "") ||
        !/Session with given id not found|No target with given id/i.test(e instanceof Error ? e.message : "")
      )
        throw e;
      c.close();
      await sleep(150);
      if (active === t.id) active = null;
      const t2 = await pick(undefined);
      const c2 = await sized(t2);
      try {
        return await f(c2, t2);
      } finally {
        c2.close();
      }
    } finally {
      c.close();
    }
  };

  const evalIn = async <T>(c: Cdp, expression: string): Promise<T> => {
    const r = await c.send<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails)
      throw badInput(
        `the page raised: ${(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "an error").slice(0, 300)}`,
      );
    return r.result?.value as T;
  };

  /** The element of a ref, scrolled into view, with where its middle is, and whether acting on it would send something out. */
  // the agent's last action, for the desk's cursor: the element a tool chose (locate) and the point it pressed (mouse); browserd reads it (pointer)
  const seen = createPointerNote();
  const locate = async (
    c: Cdp,
    ref: string,
    how: "press" | "enter" = "press",
  ): Promise<{ x: number; y: number; outward: boolean; label: string; verdict: Verdict; facts: Facts }> => {
    const r = await evalIn<{
      x: number;
      y: number;
      outward: boolean;
      label: string;
      bx: number;
      by: number;
      bw: number;
      bh: number;
      raw: LabelInput;
    } | null>(
      c,
      `(() => {
      const el = document.querySelector('[data-vyre-ref=${JSON.stringify(ref)}]');
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const b = el.getBoundingClientRect();
      const label = (el.getAttribute("aria-label") || el.innerText || el.value || el.title || el.name || "").trim().slice(0, 120);
      const raw = { tag: el.tagName || "", type: el.getAttribute("type") || "", aria: el.getAttribute("aria-label") || "", text: el.innerText || "", value: typeof el.value === "string" ? el.value : "", title: el.title || "", name: el.getAttribute("name") || "", placeholder: el.getAttribute("placeholder") || "", id: el.id || "", autocomplete: el.getAttribute("autocomplete") || "", editable: el.isContentEditable === true, role: el.getAttribute("role") || "" };
      const form = el.closest("form");
      const text = label + " " + (el.getAttribute("type") || "") + " " + (el.getAttribute("name") || "") + " " + (form ? (form.getAttribute("aria-label") || "") : "");
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), bx: Math.round(b.left), by: Math.round(b.top), bw: Math.round(b.width), bh: Math.round(b.height), outward: false, label, raw };
    })()`,
    );
    if (!r) throw notFound(`There is no element ${ref} on this page. Take a new snapshot.`);
    // the name is made here from what the page said, never from a field's value (pointer.ts labelOf); the page's own label stays only inside the page for the outward test
    const safe = labelOf(r.raw);
    seen.chose({ x: r.bx, y: r.by, w: r.bw, h: r.bh, label: safe });
    // what this act is is judged from the element's facts (judge.js), never from the words around it, and never by a model
    const facts = await evalIn<Facts>(c, `(${PAGE_FACTS})(${aimExpression({ ref })})`);
    const verdict = judgeFacts(facts, how);
    return { x: r.x, y: r.y, outward: verdict.act !== "none", label: safe, verdict, facts };
  };
  /** The page's address facts only (origin, path, whether anyone is signed in), for an act that is not about one element. */
  const ident = (c: Cdp): Promise<Facts> => evalIn<Facts>(c, `(${PAGE_FACTS})(null)`);
  /** The facts and the judgement of what a click at a point, or a Return in the field with focus, would do. */
  const judgeAim = async (c: Cdp, aim: Aim, how: "press" | "enter"): Promise<{ verdict: Verdict; facts: Facts }> => {
    const facts = await evalIn<Facts>(c, `(${PAGE_FACTS})(${aimExpression(aim)})`);
    return { verdict: judgeFacts(facts, how), facts };
  };
  /** What an act answers when it is only being judged, or when the door cleared less than the page says it is. Null: go ahead. */
  const stopFor = (args: Record<string, unknown>, v: Verdict, f: Facts): Record<string, unknown> | null => {
    const about = { act: v.act, kind: v.kind, why: v.why, cantTell: v.cantTell, origin: f.origin, path: f.path, stable: f.stable, signedIn: f.signedIn };
    if (args["judgeOnly"] === true) return { judged: true, ...about };
    const cleared = typeof args["cleared"] === "string" ? args["cleared"] : undefined;
    // no door in front (a direct caller): the old way, the act is held here for chrome_send
    if (cleared === undefined) return null;
    if ((RANK[v.act] ?? 0) > (RANK[cleared] ?? 0))
      return { ok: false, changed: true, ...about, why: `The page changed since it was looked at: ${v.why}. Look at the page again.` };
    return null;
  };

  const mouse = async (c: Cdp, x: number, y: number, button = "left", count = 1): Promise<void> => {
    seen.at(x, y);
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: count });
    await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: count });
  };
  const key = async (c: Cdp, name: string): Promise<void> => {
    const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
      Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
      Tab: { key: "Tab", code: "Tab", vk: 9 },
      Escape: { key: "Escape", code: "Escape", vk: 27 },
      Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
      ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
      ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
      ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
      ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
      Delete: { key: "Delete", code: "Delete", vk: 46 },
    };
    const k = KEYS[name];
    if (!k) {
      if (name.length === 1) {
        await c.send("Input.insertText", { text: name });
        return;
      }
      throw badInput(
        `I do not know the key ${name}. Use Enter, Tab, Escape, Backspace, Delete, an arrow key or one character.`,
      );
    }
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    await c.send("Input.dispatchKeyEvent", {
      type: k.text ? "keyDown" : "rawKeyDown",
      ...base,
      ...(k.text ? { text: k.text } : {}),
    });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };

  const hold = (what: string, run: () => Promise<void>): string => {
    for (const [id, h] of held) if (Date.now() - h.at > HOLD_TTL_MS) held.delete(id);
    const id = `hld_${Date.now().toString(36)}${(++heldN).toString(36)}`;
    held.set(id, { run, what, at: Date.now() });
    return id;
  };

  const SNAPSHOT = (selector: string, tree: boolean): string => `(() => {
    const root = document.querySelector(${JSON.stringify(selector)}) || document.body;
    if (!${tree}) { const t = (root.innerText || "").replace(/\\n{3,}/g, "\\n\\n"); return { text: t.slice(0, 40000), truncated: t.length > 40000 }; }
    window.__vyreRef = window.__vyreRef || 0;
    const seen = new Set(); const lines = [];
    const visible = (el) => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const nameOf = (el) => (el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText) || el.placeholder || el.alt || el.title || el.innerText || el.value || "").replace(/\\s+/g, " ").trim().slice(0, 80);
    const roleOf = (el) => { const r = el.getAttribute("role"); if (r) return r; const t = el.tagName.toLowerCase();
      if (t === "a") return "link"; if (t === "button") return "button"; if (t === "select") return "combobox"; if (t === "textarea") return "textbox";
      if (t === "input") { const y = (el.type || "text").toLowerCase(); return y === "checkbox" ? "checkbox" : y === "radio" ? "radio" : (y === "submit" || y === "button") ? "button" : "textbox"; }
      if (/^h[1-6]$/.test(t)) return "heading"; return t; };
    const SEL = "a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=true], h1, h2, h3, h4, label";
    for (const el of root.querySelectorAll(SEL)) {
      if (seen.has(el) || !visible(el)) continue; seen.add(el);
      const role = roleOf(el); let ref = "";
      if (role !== "heading" && el.tagName !== "LABEL") { ref = el.getAttribute("data-vyre-ref") || ("e" + (++window.__vyreRef)); el.setAttribute("data-vyre-ref", ref); }
      else if (el.tagName === "LABEL") continue;
      const extra = el.tagName === "A" ? " href=" + (el.getAttribute("href") || "") : (el.value && el.type !== "password" ? " value=" + JSON.stringify(String(el.value).slice(0, 60)) : "") + (el.checked ? " checked" : "");
      lines.push("- " + role + ' "' + nameOf(el) + '"' + (ref ? " [ref=" + ref + "]" : "") + extra);
      if (lines.length >= 600) break;
    }
    return { text: lines.join("\\n"), truncated: lines.length >= 600 };
  })()`;

  const waitFor = async (c: Cdp, until: string, value: string | undefined, timeoutMs: number): Promise<number> => {
    const t0 = Date.now();
    if (until === "time") {
      await sleep(Number(value));
      return Date.now() - t0;
    }
    for (;;) {
      let ok = false;
      if (until === "load" || until === "network_idle")
        ok = (await evalIn<string>(c, "document.readyState")) === "complete";
      else if (until === "text")
        ok = await evalIn<boolean>(
          c,
          `(document.body && document.body.innerText || "").includes(${JSON.stringify(value ?? "")})`,
        );
      else if (until === "selector")
        ok = await evalIn<boolean>(c, `!!document.querySelector(${JSON.stringify(value ?? "")})`);
      else throw badInput(`I cannot wait for ${until}.`);
      if (ok) {
        if (until === "network_idle") await sleep(500);
        return Date.now() - t0;
      }
      if (Date.now() - t0 > timeoutMs)
        throw new AgentError("timeout", `Waited ${Math.round(timeoutMs / 1000)} seconds for ${until}.`);
      await sleep(until === "load" ? 50 : 150);
    }
  };

  const pngSize = (b: Buffer): { width: number; height: number } => ({
    width: b.readUInt32BE(16),
    height: b.readUInt32BE(20),
  });

  async function tool(
    name: string,
    args: Record<string, unknown>,
    state: ChromeState,
  ): Promise<Record<string, unknown>> {
    if (name === "chrome_status")
      return { connected: proc !== null && proc.exitCode === null, paused: state.stopped, held: [...held.keys()] };
    if (name === "chrome_stop") {
      state.stopped = true;
      return { stopped: true };
    }
    if (name === "chrome_resume") {
      const was = state.stopped;
      state.stopped = false;
      return { resumed: was };
    }
    if (state.stopped) throw paused("The browser is stopped. Resume it first.");
    if (name === "chrome_plan") return { ok: true };
    // What an act is, asked without doing it: the same code path as the act, stopped before it reaches the page. Its own name, so a browser that does not know it refuses and nothing is done.
    if (name === "chrome_judge") {
      const inner = typeof args["tool"] === "string" ? args["tool"] : "";
      if (!["chrome_act", "chrome_click", "chrome_type", "chrome_fill", "chrome_eval", "chrome_eval_net"].includes(inner))
        throw badInput(`${inner || "that"} is not an act this browser can judge.`);
      const inside = typeof args["args"] === "object" && args["args"] !== null ? (args["args"] as Record<string, unknown>) : {};
      return tool(inner, { ...inside, judgeOnly: true }, state);
    }
    seen.during(name);
    await start();
    const s = (k: string): string | undefined => (typeof args[k] === "string" ? (args[k] as string) : undefined);
    const tabId = s("tabId");
    /** Only for a caller with no door in front (no `cleared`): the act waits here for chrome_send, then runs once with exactly the clearance the page asked for. */
    const holdAct = (what: string, verdict: Verdict): string =>
      hold(what, async () => {
        await tool(name, { ...args, cleared: verdict.act }, state);
      });

    switch (name) {
      case "chrome_open": {
        const url = s("url") ?? "";
        const all = await targets();
        const wantNew = args["newTab"] === true || all.length === 0;
        if (wantNew && all.length >= state.tabLimit)
          throw badInput(`This computer has ${all.length} tabs open, which is its limit. Close one first.`);
        if (wantNew) {
          const t = await newTab(url);
          active = t.id;
          const out = await withTab(t.id, async (c) => {
            await waitFor(c, "load", undefined, 30_000).catch(() => 0);
            return { url: await evalIn<string>(c, "location.href"), title: await evalIn<string>(c, "document.title") };
          });
          return { tabId: t.id, ...out };
        }
        return withTab(
          tabId,
          async (c, t) => {
            active = t.id;
            if (PIPE) toFront(t.id);
            await c.send("Page.enable");
            // the page's own load event, not a fixed pause and a poll: the answer comes the moment the page has loaded (the old way slept 100 ms, then looked every 150 ms). The wait has one deadline of 30 s for the
            // event and the readyState look together, so a page that never fires load (a hung subresource, a long poll) costs no more than before. A navigation with no new document (the same page with a new
            // fragment), a download, a refusal and a navigation that is replaced mid-wait have no load event to wait for or may never get one: they fall through to the readyState look, which settles them. An event
            // from the document that was there before is ignored (only a load after the navigation answered counts); the connection is this call's own, so its handler goes with it.
            const until = Date.now() + 30_000;
            let armed = false;
            let onLoad: () => void = () => undefined;
            const loaded = new Promise<void>((done) => {
              onLoad = done;
            });
            c.on("Page.loadEventFired", () => {
              if (armed) onLoad();
            });
            const nav = await c.send<{ loaderId?: string; errorText?: string }>("Page.navigate", { url });
            armed = true;
            if (typeof nav.loaderId === "string" && nav.errorText === undefined) {
              let timer: ReturnType<typeof setTimeout> | undefined;
              await Promise.race([
                loaded,
                new Promise<void>((done) => {
                  timer = setTimeout(done, Math.max(0, until - Date.now()));
                }),
              ]);
              if (timer !== undefined) clearTimeout(timer);
            }
            await waitFor(c, "load", undefined, Math.max(1, until - Date.now())).catch(() => 0);
            return {
              tabId: t.id,
              url: await evalIn<string>(c, "location.href"),
              title: await evalIn<string>(c, "document.title"),
            };
          },
          true,
        );
      }
      case "chrome_size": {
        const reset = args["reset"] === true;
        const keys = ["width", "height", "zoom"] as const;
        const given = keys.filter((k) => args[k] !== undefined && args[k] !== null);
        if (reset) {
          if (given.length) throw badInput("To reset, leave out width, height and zoom.");
        } else {
          if (!given.length) throw badInput("Give a width, a height, or a zoom, or reset to go back.");
          for (const k of given) {
            const v = args[k];
            if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v))
              throw badInput(`${k} must be a whole number.`);
            const [lo, hi] = k === "zoom" ? [25, 500] : [200, 4000];
            if (v < lo || v > hi) throw badInput(`Use ${k} from ${lo} to ${hi}.`);
          }
        }
        return withTab(tabId, async (c, t) => {
          if (reset) {
            await c.send("Emulation.clearDeviceMetricsOverride");
            sizes.delete(t.id);
            const v = await evalIn<{ width: number; height: number }>(
              c,
              "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r({ width: innerWidth, height: innerHeight }))))",
            );
            return { width: Math.round(v.width), height: Math.round(v.height), zoom: 100 };
          }
          const prev = sizes.get(t.id) ?? { width: 1280, height: 800, zoom: 100 };
          const next = { ...prev };
          for (const k of given) next[k] = args[k] as number;
          sizes.set(t.id, next);
          await applySize(c, t.id);
          return next;
        });
      }
      case "chrome_tabs": {
        const action = s("action") ?? "list";
        if (action === "use") {
          const t = await pick(tabId);
          await activate(t.id);
          active = t.id;
        } else if (action === "close") {
          const t = await pick(tabId);
          await closeTab(t.id);
          sizes.delete(t.id);
          if (active === t.id) active = null;
        } else if (action === "new") {
          const all = await targets();
          if (all.length >= state.tabLimit)
            throw badInput(`This computer has ${all.length} tabs open, which is its limit. Close one first.`);
          const t = await newTab(s("url") ?? "about:blank");
          active = t.id;
        } else if (action === "find") {
          // the tabs this computer already has open for a site (the same words as in the person's Chrome)
          const host = (s("site") ?? "")
            .trim()
            .toLowerCase()
            .replace(/^[a-z]+:\/\//, "")
            .split(/[/?#]/)[0]!
            .replace(/:\d+$/, "")
            .replace(/^www\./, "");
          if (host === "") throw badInput("Name the site to find a tab for.");
          const all = await targets();
          const own = (u: string): boolean => {
            try {
              const h = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
              return h === host || h.endsWith(`.${host}`);
            } catch {
              return false;
            }
          };
          return {
            tabs: all
              .filter((t) => own(t.url))
              .slice(0, 10)
              .map((t) => ({ tabId: t.id, url: t.url, title: t.title, active: t.id === (active ?? all[0]?.id) })),
          };
        } else if (action !== "list") throw badInput(`I cannot ${action} tabs.`);
        await sleep(action === "list" ? 0 : 150);
        const all = await targets();
        return {
          tabs: all.map((t) => ({ tabId: t.id, url: t.url, title: t.title, active: t.id === (active ?? all[0]?.id) })),
        };
      }
      case "chrome_state":
        return withTab(
          tabId,
          async (c) => ({
            url: await evalIn<string>(c, "location.href"),
            title: await evalIn<string>(c, "document.title"),
            loading: (await evalIn<string>(c, "document.readyState")) !== "complete",
          }),
          true,
        );
      case "chrome_snapshot": {
        const tree = (s("format") ?? "tree") === "tree";
        return withTab(
          tabId,
          async (c) => {
            const r = await evalIn<{ text: string; truncated: boolean }>(c, SNAPSHOT(s("selector") ?? "body", tree));
            return {
              url: await evalIn<string>(c, "location.href"),
              title: await evalIn<string>(c, "document.title"),
              tree: r.text,
              truncated: r.truncated,
            };
          },
          true,
        );
      }
      case "chrome_screenshot":
        return withTab(
          tabId,
          async (c) => {
            const params: Record<string, unknown> = { format: "png" };
            let page: { pageWidth: number; pageHeight: number } | null = null;
            if (typeof args["ref"] === "string") {
              const r = await evalIn<{ x: number; y: number; width: number; height: number } | null>(
                c,
                `(() => { const el = document.querySelector('[data-vyre-ref=${JSON.stringify(args["ref"])}]'); if (!el) return null; el.scrollIntoView({block:"center"}); const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }; })()`,
              );
              if (!r) throw notFound(`There is no element ${String(args["ref"])} on this page.`);
              params["clip"] = { ...r, scale: 1 };
              params["captureBeyondViewport"] = true;
            } else if (args["fullPage"] === true) {
              const m = await c.send<{
                cssContentSize?: { width: number; height: number };
                contentSize?: { width: number; height: number };
              }>("Page.getLayoutMetrics");
              const size = m.cssContentSize ?? m.contentSize;
              if (size) {
                const pageWidth = Math.max(1, Math.round(size.width));
                const pageHeight = Math.max(1, Math.round(size.height));
                const asked =
                  typeof args["fromPx"] === "number" && Number.isFinite(args["fromPx"]) ? args["fromPx"] : 0;
                const fromPx = Math.max(0, Math.min(Math.round(asked), pageHeight - 1));
                page = { pageWidth, pageHeight };
                params["clip"] = {
                  x: 0,
                  y: fromPx,
                  width: pageWidth,
                  height: Math.min(16_000, pageHeight - fromPx),
                  scale: 1,
                };
                params["captureBeyondViewport"] = true;
              }
            }
            const shot = await c.send<{ data: string }>("Page.captureScreenshot", params);
            const png = Buffer.from(shot.data, "base64");
            return { png: shot.data, ...pngSize(png), ...(page ?? {}) };
          },
          true,
        );
      // The plain script: an isolated world with the network and navigation taken away (eval-world.js). It is not an act on the world, so it is not held.
      case "chrome_eval":
        return withTab(tabId, async (c) => {
          const about = args["judgeOnly"] === true ? await ident(c) : null;
          if (about) return { judged: true, act: "none", kind: "none", why: "a plain script has no way out", cantTell: false, ...about };
          const r = await evalIsolated((m: string, p?: object) => c.send<unknown>(m, p as Record<string, unknown>), s("expression") ?? "");
          if (r.exceptionDetails)
            throw badInput(
              `the page raised: ${(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "an error").slice(0, 300)}`,
            );
          const v = r.result?.value;
          return { result: v === undefined ? null : v };
        });
      // The script with the network, in the page's own world. The door holds it for a person unless a rule covers it; it is never reached any other way.
      case "chrome_eval_net":
        return withTab(tabId, async (c) => {
          const about = args["judgeOnly"] === true ? await ident(c) : null;
          if (about) return { judged: true, act: "send", kind: "script", why: "a script with the network can post from the page", cantTell: false, ...about };
          const r = await runMain((m: string, p?: object) => c.send<unknown>(m, p as Record<string, unknown>), s("expression") ?? "");
          if (r.exceptionDetails)
            throw badInput(
              `the page raised: ${(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "an error").slice(0, 300)}`,
            );
          const v = r.result?.value;
          return { result: v === undefined ? null : v };
        });
      case "chrome_wait":
        return withTab(tabId, async (c) => ({
          ok: true,
          waitedMs: await waitFor(
            c,
            s("until") ?? "load",
            s("value"),
            typeof args["timeoutMs"] === "number" ? args["timeoutMs"] : 30_000,
          ),
        }));
      case "chrome_click":
        return withTab(tabId, async (c) => {
          const button = s("button") === "right" ? "right" : s("button") === "middle" ? "middle" : "left";
          let x = Number(args["x"]);
          let y = Number(args["y"]);
          let label = "the page";
          let verdict: Verdict;
          let facts: Facts;
          if (typeof args["ref"] === "string") {
            const l = await locate(c, args["ref"]);
            ({ x, y, label, verdict, facts } = l);
          } else {
            // a click at a point is judged by what is at that point, the same as a click on a ref
            ({ verdict, facts } = await judgeAim(c, { x, y }, "press"));
          }
          const stop = stopFor(args, verdict, facts);
          if (stop) return stop;
          if (verdict.act !== "none" && args["cleared"] === undefined)
            return { ok: true, heldId: holdAct(`Click "${label}"`, verdict) };
          await mouse(c, x, y, button);
          return { ok: true };
        });
      case "chrome_upload":
        return withTab(tabId, async (c) => uploadAnswer(args, await evalIn(c, uploadScript(args))));
      case "chrome_type": {
        return withTab(tabId, async (c) => {
          const submit = args["submit"] === true;
          // typing text sends nothing; a Return in a field is judged by its form. The field is judged before anything is typed, so a changed page stops the act whole.
          let verdict: Verdict = NONE;
          let facts: Facts;
          let at: { x: number; y: number } | null = null;
          if (typeof args["ref"] === "string") {
            const l = await locate(c, args["ref"], submit ? "enter" : "press");
            at = l;
            facts = l.facts;
            if (submit) verdict = l.verdict;
          } else {
            const j = await judgeAim(c, { active: true }, "enter");
            facts = j.facts;
            if (submit) verdict = j.verdict;
          }
          const stop = stopFor(args, verdict, facts);
          if (stop) return stop;
          // a submit that is held holds the whole act (the text and the Return), so a release types once
          if (verdict.act !== "none" && args["cleared"] === undefined)
            return { ok: true, heldId: holdAct("Type and press Enter in a field that sends something", verdict) };
          if (at) await mouse(c, at.x, at.y);
          await c.send("Input.insertText", { text: s("text") ?? "" });
          if (submit) await key(c, "Enter");
          return { ok: true };
        });
      }
      case "chrome_fill": {
        const fields = Array.isArray(args["fields"]) ? (args["fields"] as Array<{ ref: string; value: string }>) : [];
        return withTab(tabId, async (c) => {
          if (args["judgeOnly"] === true || typeof args["cleared"] === "string") {
            // filling a field is editing, not sending: the answer is none, with the page facts the repeat key is made from
            const first = fields[0] ? (await locate(c, fields[0].ref)).facts : await ident(c);
            const stop = stopFor(args, NONE, first);
            if (stop) return stop;
          }
          let n = 0;
          for (const f of fields) {
            const l = await locate(c, f.ref);
            await mouse(c, l.x, l.y);
            await evalIn(
              c,
              `(() => { const el = document.querySelector('[data-vyre-ref=${JSON.stringify(f.ref)}]'); if (el && el.select) el.select(); })()`,
            );
            await c.send("Input.insertText", { text: f.value });
            n += 1;
          }
          return { ok: true, filled: n };
        });
      }
      case "chrome_act": {
        const action = s("action") ?? "";
        return withTab(tabId, async (c) => {
          const ref = s("ref");
          const l = ref ? await locate(c, ref) : null;
          // what the act is: a click or a double click, a check or a select on the element (its own handlers may send), and a Return or Space on whatever has focus
          let verdict: Verdict = NONE;
          let facts: Facts;
          if (action === "press") {
            const j = await judgeAim(c, { active: true }, "enter");
            facts = j.facts;
            const k = (s("value") ?? "").toLowerCase();
            const isEnter = k === "enter" || k === "return";
            const isSpace = k === " " || k === "space";
            if (isEnter) verdict = j.facts.passiveKind ? j.verdict : judgeFacts(j.facts, "press");
            else if (isSpace && !j.facts.passiveKind) verdict = judgeFacts(j.facts, "press");
          } else if (l) {
            facts = l.facts;
            if (action === "click" || action === "double_click" || action === "check" || action === "uncheck" || action === "select")
              verdict = l.verdict;
          } else facts = await ident(c);
          const stop = stopFor(args, verdict, facts);
          if (stop) return stop;
          if (verdict.act !== "none" && args["cleared"] === undefined)
            return { ok: true, heldId: holdAct(`${action} ${l ? `"${l.label}"` : s("value") ?? ""}`.trim(), verdict) };
          if (action === "click" && l) await mouse(c, l.x, l.y);
          else if (action === "double_click" && l) await mouse(c, l.x, l.y, "left", 2);
          else if (action === "hover" && l)
            await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: l.x, y: l.y });
          else if (action === "focus" && ref)
            await evalIn(c, `document.querySelector('[data-vyre-ref=${JSON.stringify(ref)}]').focus()`);
          else if (action === "press") await key(c, s("value") ?? "");
          else if ((action === "check" || action === "uncheck") && ref)
            await evalIn(
              c,
              `(() => { const el = document.querySelector('[data-vyre-ref=${JSON.stringify(ref)}]'); if (el.checked !== ${action === "check"}) el.click(); })()`,
            );
          else if (action === "select" && ref)
            await evalIn(
              c,
              `(() => { const el = document.querySelector('[data-vyre-ref=${JSON.stringify(ref)}]'); el.value = ${JSON.stringify(s("value") ?? "")}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`,
            );
          else if (action === "scroll") await evalIn(c, `window.scrollBy(0, ${Number(s("value")) || 600})`);
          else throw badInput(`I cannot ${action}${ref ? "" : " without an element"}.`);
          return { ok: true };
        });
      }
      case "chrome_console": {
        const t = await pick(tabId);
        const log = await watch(t);
        const level = s("level");
        const limit = typeof args["limit"] === "number" ? Math.max(1, Math.min(args["limit"], 500)) : 100;
        return { messages: log.console.filter((m) => !level || m.level === level).slice(-limit) };
      }
      case "chrome_net": {
        const t = await pick(tabId);
        const log = await watch(t);
        const filter = s("filter");
        const limit = typeof args["limit"] === "number" ? Math.max(1, Math.min(args["limit"], 500)) : 100;
        const rows = log.net.filter((r) => !filter || r.url.includes(filter)).slice(-limit);
        const requests = [];
        for (const r of rows) {
          const row: Record<string, unknown> = {
            url: r.url,
            method: r.method,
            ...(r.status !== undefined ? { status: r.status } : {}),
            type: r.type,
            at: r.at,
          };
          if (args["bodies"] === true && r.status !== undefined) {
            try {
              const b = await log.conn.send<{ body: string; base64Encoded: boolean }>(
                "Network.getResponseBody",
                { requestId: r.id },
                5000,
              );
              if (!b.base64Encoded) row["body"] = b.body.slice(0, 20_000);
            } catch {
              /* gone from the browser's cache */
            }
          }
          requests.push(row);
        }
        return { requests };
      }
      case "chrome_inspect":
        return withTab(tabId, async (c) => {
          const r = await evalIn<Record<string, unknown> | null>(
            c,
            `(() => {
            const el = document.querySelector('[data-vyre-ref=${JSON.stringify(s("ref") ?? "")}]');
            if (!el) return null;
            const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
            const attrs = {}; for (const a of el.attributes) if (a.name !== "data-vyre-ref" && a.name !== "value" || el.type !== "password") attrs[a.name] = el.type === "password" && a.name === "value" ? "" : a.value.slice(0, 300);
            return { tag: el.tagName.toLowerCase(), id: el.id, classes: [...el.classList], text: (el.innerText || "").slice(0, 500), attributes: attrs, rect: { x: b.left, y: b.top, width: b.width, height: b.height },
              visible: b.width > 0 && b.height > 0 && cs.visibility !== "hidden" && cs.display !== "none", styles: { color: cs.color, background: cs.backgroundColor, display: cs.display, position: cs.position, fontSize: cs.fontSize } };
          })()`,
          );
          if (!r) throw notFound(`There is no element ${s("ref") ?? ""} on this page. Take a new snapshot.`);
          return { element: r };
        });
      case "chrome_sources": {
        const t = await pick(tabId);
        const log = await watch(t);
        const scripts = await withTab(tabId, (c) =>
          evalIn<string[]>(c, "[...document.scripts].map((x) => x.src).filter(Boolean)"),
        );
        const endpoints = [
          ...new Set(
            log.net
              .filter((r) => r.type === "XHR" || r.type === "Fetch")
              .map((r) => `${r.method} ${r.url.split("?")[0]}`),
          ),
        ].slice(0, 200);
        return { scripts, endpoints };
      }
      case "chrome_api":
        return withTab(tabId, async (c) => {
          const r = await evalIn<{ status: number; headers: Record<string, string>; body: unknown }>(
            c,
            `(async () => {
            const init = { method: ${JSON.stringify(s("method") ?? "GET")}, credentials: "include", headers: ${JSON.stringify(args["headers"] ?? {})} };
            const body = ${JSON.stringify(args["body"] ?? null)};
            if (body !== null) { init.body = typeof body === "string" ? body : JSON.stringify(body); if (typeof body !== "string" && !Object.keys(init.headers).some((k) => k.toLowerCase() === "content-type")) init.headers["content-type"] = "application/json"; }
            const res = await fetch(${JSON.stringify(s("url") ?? "")}, init);
            const text = await res.text(); let parsed = text; try { parsed = JSON.parse(text); } catch {}
            const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
            return { status: res.status, headers, body: typeof parsed === "string" ? parsed.slice(0, 200000) : parsed };
          })()`,
          );
          return { status: r.status, headers: r.headers, body: r.body };
        });
      case "chrome_send": {
        const id = s("heldId") ?? "";
        const h = held.get(id);
        if (!h) throw notFound(`Nothing is held under ${id}. It may have expired.`);
        held.delete(id);
        await h.run();
        return { sent: true };
      }
      default:
        throw badInput(`${name} is not a browser tool of this computer.`);
    }
  }

  return {
    port: PIPE ? null : PORT,
    tap: () => (PIPE && pipe !== null && !pipe.closed() ? pipe.tap() : null),
    ready: start,
    alive: () => proc !== null && proc.exitCode === null,
    tabs: async () => {
      try {
        return await targets();
      } catch {
        return [];
      }
    },
    browser: async () => {
      await start();
      return browserConn();
    },
    attach: async (targetId) => {
      await start();
      return connect({
        id: targetId,
        type: "page",
        url: "",
        title: "",
        ...(PIPE ? {} : { webSocketDebuggerUrl: `ws://127.0.0.1:${PORT}/devtools/page/${targetId}` }),
      });
    },
    tool,
    page: async () => {
      await start();
      return connect(await pick(undefined));
    },
    heldIds: () => [...held.keys()],
    current: () => active,
    pointer: () => seen.get(),
    extension: async () => {
      let workers = 0;
      try {
        workers = (await allTargets()).filter((t) => t.url.startsWith("chrome-extension://")).length;
      } catch {
        /* the browser is not up */
      }
      return extensionStatus(extensionDir !== null && existsSync(join(extensionDir, "manifest.json")), workers);
    },
    stop() {
      proc?.kill("SIGTERM");
    },
    async shutdown() {
      const p = proc;
      if (!p || p.exitCode !== null) return;
      try {
        const c = await browserConn();
        await c.send("Browser.close", {}, 3000).catch(() => undefined);
        c.close();
      } catch {
        /* not answering: it is stopped below */
      }
      for (let i = 0; i < 50 && p.exitCode === null; i++) await sleep(100);
      if (p.exitCode === null) p.kill("SIGTERM");
    },
  };
}
