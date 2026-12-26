// A stand-in browser behind the real view server: tabs with a history, as DevTools shows them, and viewers on a real socket. For sbrowser.page.test.ts and sbrowser.tabs.test.ts.
import net from "node:net";
import type { TestContext } from "node:test";
import { AgentError } from "../../../images/agent-computer/agentd/errors.ts";
import type { Cdp } from "../../../images/agent-computer/agentd/cdp.ts";
import { createTabMoves } from "../../../images/space-browser/browserd/tabs.ts";
import { createCdpInput, createScreencastHub, startViewServer } from "../../../images/space-browser/browserd/view.ts";

export const START = "http://127.0.0.1:7004/start";
export type Msg = { t: string; seq?: number; reason?: string; url?: string; back?: boolean; forward?: boolean; tabs?: Array<{ id: string; title: string; front: boolean }> };

/** One tab with a history, as Chrome keeps it, behind any number of DevTools connections. */
function tabWith(urls: string[], at = urls.length - 1) {
  const conns = new Set<Map<string, Array<(p: Record<string, unknown>) => void>>>();
  const tab = { entries: urls.map((url, id) => ({ id, url })), at, sent: [] as Array<[string, Record<string, unknown>]>, slow: false, late: false, unready: 0, fail: null as Error | null, stuck: "" };
  const tell = (event: string, p: Record<string, unknown>): void => conns.forEach((c) => c.get(event)?.forEach((f) => f(p)));
  const moved = (): void => tell("Page.frameNavigated", { frame: { id: "main" } });
  const land = (url: string): void => {
    tab.entries = [...tab.entries.slice(0, tab.at + 1), { id: tab.entries.length + 100, url }];
    tab.at = tab.entries.length - 1;
  };
  const connect = async (): Promise<Cdp> => {
    const on = new Map<string, Array<(p: Record<string, unknown>) => void>>();
    conns.add(on);
    return {
      async send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        if (method === "Page.getNavigationHistory" && tab.late) for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
        if (method === "Page.getNavigationHistory" && tab.unready > 0) {
          tab.unready -= 1; // Chrome, for a moment after a page change
          throw new AgentError("bad_input", "the browser refused: Not attached to an active page");
        }
        if (method === "Page.getNavigationHistory") return { currentIndex: tab.at, entries: tab.entries } as T;
        if (method === tab.stuck) return new Promise<T>(() => undefined); // Chrome never answers
        if (method === "Page.captureScreenshot") return { data: "" } as T;
        if (!["Page.enable", "Page.startScreencast"].includes(method)) tab.sent.push([method, params]);
        if (tab.fail) throw tab.fail;
        if (method === "Page.navigate") {
          land(String(params["url"]));
          moved();
          if (tab.slow) throw new AgentError("timeout", "Page.navigate took longer than 10 seconds");
        }
        if (method === "Page.navigateToHistoryEntry") {
          tab.at = tab.entries.findIndex((e) => e.id === params["entryId"]);
          moved();
        }
        return {} as T;
      },
      on: (event, f) => void on.set(event, [...(on.get(event) ?? []), f]),
      close: () => void conns.delete(on),
    };
  };
  return { tab, connect, land, moved, tell };
}

/** A port nothing listens on now, asked of the system. One picked by chance was sometimes another program's. */
export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((ok, no) => s.once("error", no).listen(0, "0.0.0.0", ok));
  const { port } = s.address() as net.AddressInfo;
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}

/** `open` is what the browser has open, the front one first; `tool` answers chrome_tabs as the browser service does. */
export async function world(t: TestContext, urls: string[], at?: number) {
  const b = tabWith(urls, at);
  const now = (): string => b.tab.entries[b.tab.at]!.url;
  const w = {
    ...b,
    taken: true,
    /** The time at the controls that runs now: another object when somebody takes them again. */
    turn: {} as object,
    /** While it is set, the browser does not finish a step. */
    gate: null as Promise<void> | null,
    log: [] as Record<string, unknown>[],
    open: [{ id: "one", url: now(), title: "" }],
    calls: [] as string[],
    limit: 10,
    slowTool: false,
  };
  const tool = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const { action, tabId } = args as { action: string; tabId?: string };
    w.calls.push([action, tabId ?? args["url"]].filter(Boolean).join(" "));
    await w.gate;
    if (w.slowTool) for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    const it = w.open.find((x) => x.id === tabId);
    if ((action === "use" || action === "close") && !it) throw new AgentError("not_found", `There is no tab ${tabId}.`);
    if (action === "new") {
      if (w.open.length >= w.limit) throw new AgentError("bad_input", `This computer has ${w.open.length} tabs open, which is its limit. Close one first.`);
      w.open = [{ id: `new${w.calls.length}`, url: String(args["url"]), title: "" }, ...w.open];
    }
    if (action === "close") w.open = w.open.filter((x) => x !== it);
    if (action === "use") w.open = [it!, ...w.open.filter((x) => x !== it)];
    return { tabs: w.open.map((x) => ({ tabId: x.id, url: x.url, title: x.title })) };
  };
  const hub = createScreencastHub({ chrome: () => ({ tabs: async () => w.open.map((x) => ({ ...x })), attach: b.connect }), wake: async () => undefined, lingerMs: 0 });
  const tab = createTabMoves({ tool, turn: () => (w.taken ? w.turn : null), start: () => START });
  const port = await freePort();
  const views = startViewServer({ port, address: () => "127.0.0.1", viewOf: () => ({ hub, tab, input: createCdpInput(b.connect), takenOver: () => w.taken, onInput: (e) => void w.log.push(e) }) });
  t.after(() => views.close());
  const watch = async () => {
    const ws = new WebSocket(views.url(views.mint("agt_dex", "usr_dana"), "ws"));
    ws.binaryType = "arraybuffer";
    const msgs: Msg[] = [];
    const waiting: Array<() => void> = [];
    ws.addEventListener("message", (ev: MessageEvent) => {
      if (typeof ev.data !== "string") return;
      msgs.push(JSON.parse(ev.data) as Msg);
      waiting.splice(0).forEach((f) => f());
    });
    t.after(() => ws.close());
    await new Promise<void>((ok, no) => {
      ws.addEventListener("open", () => ok());
      ws.addEventListener("error", () => no(new Error("no socket")));
    });
    const until = async (f: () => Msg | undefined, what: string): Promise<Msg> => {
      const late = AbortSignal.timeout(3000);
      for (;;) {
        const got = f();
        if (got) return got;
        await new Promise<void>((ok, no) => {
          waiting.push(ok);
          late.addEventListener("abort", () => no(new Error(`no ${what}: ${JSON.stringify(msgs)}`)));
        });
      }
    };
    let seq = 0;
    return {
      ws,
      msgs,
      until,
      tabs: (f: (ids: string[]) => boolean) => until(() => msgs.findLast((m) => m.t === "tabs" && f(m.tabs!.map((x) => x.id))), "tabs"),
      page: (url: string) => until(() => msgs.findLast((m) => m.t === "page" && m.url === url), `page ${url}`),
      ask: (m: Record<string, unknown>) => {
        const mine = ++seq;
        ws.send(JSON.stringify({ ...m, seq: mine }));
        return until(() => msgs.find((x) => x.seq === mine && x.t !== "page"), `answer to ${JSON.stringify(m)}`);
      },
    };
  };
  return Object.assign(w, { watch, hub, views });
}
