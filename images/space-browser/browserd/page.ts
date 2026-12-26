// Where the front tab of a Space browser profile is, and the four ways a person who has the controls moves it: go to an address, back, forward, reload. The live view (view.ts) carries both.
//   viewer -> view   {t:"go",to:"url",url,seq} {t:"go",to:"back"|"forward"|"reload",seq}
//   view -> viewer   {t:"page",url,back,forward}   when a view opens and whenever the page goes somewhere
import type { Cdp } from "../../agent-computer/agentd/cdp.ts";
import { AgentError, sleep } from "../../agent-computer/agentd/errors.ts";

/** The page in front: "" for an address that is nobody's business or no web page (the start page, a file, an empty tab), and whether there is a page before and after it. */
export interface PageAt {
  url: string;
  back: boolean;
  forward: boolean;
}
export type Go = { to: "back" | "forward" | "reload" } | { to: "url"; url: string };

const MAX_ADDRESS = 2000;
/** A slow site goes on loading after this; the person sees it in the picture. */
const GO_MS = 10_000;

interface History {
  currentIndex: number;
  entries: Array<{ id: number; url: string }>;
}
/** For a moment after a page change Chrome refuses this question ("Not attached to an active page"), about one time in six: it is asked again until this long after. */
const READY_MS = 2000;
const AGAIN_MS = 25;
async function historyOf(c: Cdp): Promise<History> {
  for (let waited = 0; ; waited += AGAIN_MS) {
    try {
      return await c.send<History>("Page.getNavigationHistory");
    } catch (e) {
      // a tab that is gone is "unavailable": that one does not come back
      if (!(e instanceof AgentError && e.code === "bad_input") || waited >= READY_MS) throw e;
      await sleep(AGAIN_MS);
    }
  }
}

/** The start page of this service (start.ts, on loopback in the same container). */
const startUrl = (): string => `http://127.0.0.1:${Number(process.env["VYRE_START_PORT"]) || 7004}/start`;

/** A web address as it may be shown: without a name and password in it. Null for anything that is not http or https. */
function webAddress(raw: string): URL | null {
  if (raw.length > MAX_ADDRESS || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u;
}

/** An address as a viewer may read it, "" when it has none to show. */
export function shown(raw: string): string {
  const u = webAddress(raw);
  if (!u || `${u.origin}${u.pathname}` === startUrl()) return "";
  u.username = "";
  u.password = "";
  return u.href;
}

/** What somebody who only watches may read: the site and the path. The rest of an address can carry a key or what was searched for. */
export function forWatcher(p: PageAt): PageAt {
  return { ...p, url: p.url.split(/[?#]/)[0]! };
}

/** The move in a viewer's message, or null when it is none. */
export function goOf(m: { to?: unknown; url?: unknown }): Go | null {
  if (m.to === "back" || m.to === "forward" || m.to === "reload") return { to: m.to };
  const u = m.to === "url" && typeof m.url === "string" ? webAddress(m.url) : null;
  return u ? { to: "url", url: u.href } : null;
}

/** Move the page. Resolves once the browser has set off; with no page before or after it nothing happens. */
export async function goTo(c: Cdp, g: Go): Promise<void> {
  try {
    if (g.to === "url") await c.send("Page.navigate", { url: g.url }, GO_MS); // a site that can not be reached shows the browser's own page about it
    else if (g.to === "reload") await c.send("Page.reload", {}, GO_MS);
    else {
      const h = await historyOf(c);
      const next = h.entries[h.currentIndex + (g.to === "back" ? -1 : 1)];
      if (next) await c.send("Page.navigateToHistoryEntry", { entryId: next.id }, GO_MS);
    }
  } catch (e) {
    if (!(e instanceof AgentError && e.code === "timeout")) throw e;
  }
}

/** Tell where the page of this connection is, now and after every move. One question at a time: moves that come while it is asked are answered by one more. `read` resolves once it has been told. */
export function followPage(c: Cdp, tell: (p: PageAt) => void, log: (m: string) => void): { read(): Promise<void> } {
  let asked: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const once = async (): Promise<void> => {
    try {
      const h = await historyOf(c);
      tell({ url: shown(h.entries[h.currentIndex]?.url ?? ""), back: h.currentIndex > 0, forward: h.currentIndex < h.entries.length - 1 });
    } catch (e) {
      // the tab closed or changed: the hub attaches to the next one, which is read then
      log(`page not read: ${e instanceof Error ? e.message : "failed"}`);
    } finally {
      asked = null;
    }
  };
  const read = (): Promise<void> => {
    if (!asked) return (asked = once());
    return (next ??= asked.then(() => {
      next = null;
      return read();
    }));
  };
  c.on("Page.frameNavigated", (p) => {
    if (!(p["frame"] as { parentId?: string } | undefined)?.parentId) void read();
  });
  c.on("Page.navigatedWithinDocument", () => void read());
  return { read };
}
