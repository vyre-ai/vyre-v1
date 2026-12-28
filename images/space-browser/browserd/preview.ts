// An agent's look at a page it made itself (beta 22; guard's conditions 7kh57vf7). One throwaway browser per agent and job, never the agent's own: no sign-ins, no extension, no Vault channel, and no
// way to any network (a proxy that answers nothing). The only page it can show is the one handed in with the call, served over the DevTools pipe under an address that does not exist. It is closed and
// its folder deleted when the job ends, when a new page is handed in, and after quiet minutes.
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { badInput, notFound, unavailable } from "../../agent-computer/agentd/errors.ts";
import type { Cdp } from "../../agent-computer/agentd/cdp.ts";
import type { Chrome, ChromeState } from "../../agent-computer/agentd/chrome.ts";
import { wallNow } from "./profiles.ts";
import type { LaunchFn } from "./profiles.ts";

export const PREVIEW_ORIGIN = "https://preview.invalid";
/** Both blocks of guard's condition 2 that belong to the browser. `<-loopback>` matters: without it 127.0.0.1, which every profile in the service shares, is reached past the dead proxy. */
export const NO_NETWORK_FLAGS: readonly string[] = [
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=<-loopback>",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];
/** What may be done on the page. Nothing that sends, calls an address, reads another tab or types a saved key. */
const TOOLS = new Set(
  ["open", "snapshot", "act", "click", "type", "fill", "screenshot", "console", "wait", "size", "state", "inspect", "eval"].map((t) => `chrome_${t}`),
);
const MAX_FILES = 500;
const MAX_BYTES = 8 * 1024 * 1024;
const IDLE_MS = 10 * 60_000;
const MAX_OPEN = 3;
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", txt: "text/plain; charset=utf-8", wasm: "application/wasm",
};

/** The page's folder: path inside it (no leading slash) to base64 bytes. */
export type PreviewFiles = Record<string, string>;

interface Look {
  chrome: Chrome;
  dir: string;
  tabId: string;
  /** The session that serves the page; it lives as long as the browser. */
  server: Cdp;
  state: ChromeState;
  used: number;
}

export interface Previews {
  /** One piece of one file of a page on its way here: a call to the browser holds far less than a page. A new `upload` drops the one before. */
  put(key: string, upload: string, name: string, data: string): void;
  /** `entry` with `files`, or with the `upload` that brought them, starts a fresh browser for this key and shows the page; without, the call acts on the page already shown. */
  tool(a: { key: string; tool: string; args: Record<string, unknown>; files?: PreviewFiles; upload?: string; entry?: string }): Promise<Record<string, unknown>>;
  end(key: string): Promise<void>;
  /** Close what has been quiet too long. */
  sweep(): Promise<void>;
  endAll(): Promise<void>;
}

const urlOf = (path: string): string => `${PREVIEW_ORIGIN}/${path.split("/").map(encodeURIComponent).join("/")}`;

function checkFiles(files: PreviewFiles, entry: string): void {
  const names = Object.keys(files);
  if (names.length > MAX_FILES) throw badInput(`That folder has ${names.length} files; a page folder may have ${MAX_FILES}. Put the page in a folder of its own.`);
  let bytes = 0;
  for (const n of names) bytes += Math.floor((files[n]!.length * 3) / 4);
  if (bytes > MAX_BYTES) throw badInput("That folder is too big. Put the page in a folder of its own.");
  if (!Object.hasOwn(files, entry)) throw notFound("That page is not in the folder.");
}

/** Answers every request of the page: a file of the folder, or nothing. Nothing is ever passed on to a network. */
export async function serve(c: Cdp, files: PreviewFiles, log: (m: string) => void): Promise<void> {
  c.on("Fetch.requestPaused", (e) => {
    const requestId = e["requestId"];
    const request = e["request"] as { url?: string; method?: string } | undefined;
    let path: string | null = null;
    try {
      const u = new URL(String(request?.url ?? ""));
      if (u.origin === PREVIEW_ORIGIN) path = decodeURIComponent(u.pathname.slice(1));
    } catch {
      path = null;
    }
    const answer =
      path === null
        ? c.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
        : Object.hasOwn(files, path) && request?.method === "GET"
          ? c.send("Fetch.fulfillRequest", {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: "content-type", value: TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream" }],
              body: files[path],
            })
          : c.send("Fetch.fulfillRequest", { requestId, responseCode: 404, responseHeaders: [], body: "" });
    // the page or the browser went while it asked: there is nobody to answer
    answer.catch((e: unknown) => log(`preview: a request was left unanswered: ${e instanceof Error ? e.message : String(e)}`));
  });
  await c.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
}

export function createPreviews(o: { launch: LaunchFn; log: (m: string) => void; now?: () => number; flags?: readonly string[]; root?: string; remove?: (dir: string) => Promise<void> }): Previews {
  const now = o.now ?? wallNow;
  const remove = o.remove ?? ((dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const looks = new Map<string, Look>();
  const opening = new Map<string, Promise<unknown>>();
  let starting = 0; // browsers being started count toward the limit too
  const staged = new Map<string, { upload: string; files: PreviewFiles; count: number; chars: number; used: number }>();

  function put(key: string, upload: string, name: string, data: string): void {
    let s = staged.get(key);
    if (s?.upload !== upload) {
      s = { upload, files: Object.create(null) as PreviewFiles, count: 0, chars: 0, used: now() };
      staged.delete(key);
      while (staged.size >= MAX_OPEN) staged.delete(staged.keys().next().value!);
      staged.set(key, s);
    }
    if (!Object.hasOwn(s.files, name)) s.count++;
    s.chars += data.length;
    if (s.count > MAX_FILES || s.chars > (MAX_BYTES * 4) / 3 + MAX_FILES * 4) {
      staged.delete(key);
      throw badInput(s.count > MAX_FILES ? `A page folder may have ${MAX_FILES} files.` : "That folder is too big. Put the page in a folder of its own.");
    }
    s.files[name] = (s.files[name] ?? "") + data;
    s.used = now();
  }

  // the folder goes only after the browser has gone: Chromium writes to it while it closes. A folder that will not go never stops the next look.
  async function drop(chrome: Chrome, dir: string): Promise<void> {
    try {
      await chrome.shutdown();
    } catch (e) {
      o.log(`preview: a browser did not close by itself: ${String(e).slice(0, 200)}`);
    }
    chrome.stop();
    try {
      await remove(dir);
    } catch (e) {
      o.log(`preview: a browser folder was left behind: ${String(e).slice(0, 200)}`);
    }
  }

  async function close(key: string): Promise<void> {
    staged.delete(key);
    const look = looks.get(key);
    if (!look) return;
    looks.delete(key);
    await drop(look.chrome, look.dir);
  }

  // a close that arrives while the page is still opening waits for it, so no browser is left behind
  async function end(key: string): Promise<void> {
    await opening.get(key)?.catch((e: unknown) => o.log(`preview: the page being closed did not open: ${String(e).slice(0, 200)}`));
    await close(key);
  }

  async function start(key: string, files: PreviewFiles, entry: string): Promise<Record<string, unknown>> {
    checkFiles(files, entry);
    await close(key);
    while (looks.size + starting >= MAX_OPEN) {
      if (looks.size === 0) throw unavailable("Too many pages are being opened at once. Try again in a moment.");
      const oldest = [...looks].sort((a, b) => a[1].used - b[1].used)[0]!;
      await close(oldest[0]);
    }
    const dir = mkdtempSync(join(o.root ?? tmpdir(), "vyre-preview-"));
    const chrome = o.launch(dir, null, o.log, { pipe: true, flags: [...(o.flags ?? []), ...NO_NETWORK_FLAGS] });
    starting++;
    let counted = true;
    const count = (): void => {
      if (counted) starting--;
      counted = false;
    };
    try {
      await chrome.ready();
      const state: ChromeState = { stopped: false, tabLimit: 1 };
      const blank = await chrome.tool("chrome_open", { url: "about:blank" }, state);
      const tabId = String(blank["tabId"] ?? (await chrome.tabs())[0]?.id ?? "");
      const server = await chrome.attach(tabId);
      await serve(server, files, o.log);
      const look: Look = { chrome, dir, tabId, server, state, used: now() };
      looks.set(key, look);
      count();
      return await chrome.tool("chrome_open", { tabId, url: urlOf(entry) }, state);
    } catch (e) {
      looks.delete(key);
      await drop(chrome, dir);
      count();
      throw e;
    }
  }

  return {
    put,
    async tool(a) {
      if (!TOOLS.has(a.tool)) throw badInput(`${a.tool} does not work on a preview of your own page. Use chrome_open with a web address to leave the preview.`);
      // a saved key is never typed into a page the agent wrote: it could read it back (guard's condition 3)
      if (/#[A-Za-z0-9_-]+\.[A-Za-z0-9_]+/.test(JSON.stringify(a.args, (k, v: unknown) => (k === "selector" ? undefined : v)))) throw badInput("Saved sign-ins are never filled into a preview of your own page. Type a made-up value.");
      let files = a.files;
      if (a.upload !== undefined) {
        const s = staged.get(a.key);
        if (s?.upload !== a.upload) throw notFound("The page did not arrive whole. Open it again with chrome_open.");
        files = s.files;
        staged.delete(a.key);
      }
      if (files !== undefined && a.entry !== undefined) {
        // one start at a time per agent, so two calls never leave a browser nobody owns
        const before = opening.get(a.key) ?? Promise.resolve();
        const run = () => start(a.key, files!, a.entry!);
        const next = before.then(run, run);
        opening.set(a.key, next);
        try {
          return await next;
        } finally {
          if (opening.get(a.key) === next) opening.delete(a.key);
        }
      }
      const look = looks.get(a.key);
      if (!look) throw notFound("No page of yours is open for preview. Open it again with chrome_open.");
      if (a.tool === "chrome_open") throw badInput("Give chrome_open the page file again to reload it.");
      look.used = now();
      // a press on this page sends, pays and deletes nothing (it has no network), so nothing is held for a person's yes
      const { judgeOnly: _judge, ...args } = a.args;
      return look.chrome.tool(a.tool, { ...args, tabId: look.tabId, cleared: "pay" }, look.state);
    },
    end,
    async sweep() {
      for (const [key, s] of [...staged]) if (now() - s.used > IDLE_MS) staged.delete(key);
      for (const [key, look] of [...looks]) if (now() - look.used > IDLE_MS) await close(key);
    },
    async endAll() {
      for (const key of new Set([...looks.keys(), ...opening.keys()])) await end(key);
    },
  };
}
