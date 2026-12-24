// Single tabs of a profile's browser, by rule and without a model: the same rules and numbers as apps/chrome/src/agent/tidy.js has for the person's own Chrome. Only a tab the agent opened itself
// (chrome_open, chrome_tabs new) is ever touched. Never: the tab in front or the one the agent is on, anything while the profile is busy, watched or taken over, or holds a send, and a page with
// something typed in a form. DevTools has no pinned tabs and no discard: a sleeping tab is frozen (its scripts stop, its address and page stay).
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Cdp } from "../../agent-computer/agentd/cdp.ts";
import type { Chrome } from "../../agent-computer/agentd/chrome.ts";
import { typedInForm } from "./typed.js";

export const SLEEP_AFTER_MS = 10 * 60_000;
export const CLOSE_AFTER_MS = 24 * 60 * 60_000;
const FILE = "agent-tabs.json";
/** How long a page may take to answer. One that is stuck in a script or behind a dialog is not read, so it stays, and nothing else waits for it. */
const LOOK_MS = 2000;

/** `start`: the start of the browser the id belongs to; a tab id means nothing under another. `visible`: the page showed as visible when it was frozen, so waking has to show it again. */
interface Row {
  id: string;
  url: string;
  used: number;
  start: string;
  asleep: boolean;
  visible: boolean;
  title?: string;
  /** The chat the agent last used it in. */
  thread?: string;
}

/** Why a tab is not closed for now. */
export type Stays = "watched" | "typed" | "in_front" | "busy" | "held";

/** One tab the agent opened, as `list` says it: `stays` or `closesAt`. A browser that is not running cannot say why one stays, so it gives `closesAt` only. */
export interface AgentTab {
  id: string;
  url: string;
  title: string;
  used: number;
  thread?: string;
  stays?: Stays;
  closesAt?: number;
}

/** What tidying reads of a profile (profiles.ts Profile has all of it). */
export interface TidyProfile {
  readonly id: string;
  readonly dir: string;
  chrome: Chrome | null;
  startId: string;
}

export interface TabTidy {
  /** The tab ids before a call, for `note`. */
  ids(p: TidyProfile): Promise<Set<string>>;
  /** After a tool call: remembers a tab the call opened, and that the tab it worked in was used. */
  note(p: TidyProfile, before: Set<string>, call: { tool: string; args: Record<string, unknown>; out: Record<string, unknown>; thread?: string }): Promise<void>;
  /** The agent's tabs, by the same rules `pass` follows. Changes nothing and starts nothing; `kept` is why the whole profile is left alone now, if it is. */
  list(p: TidyProfile, kept: () => Stays | null): Promise<AgentTab[]>;
  /** One pass. `free` is asked again right before anything is done, since a person or a call can arrive meanwhile. */
  pass(p: TidyProfile, free: () => boolean): Promise<void>;
  /** Wakes one sleeping tab, or all of them, after any pass under way. */
  wake(p: TidyProfile, tabId?: string): Promise<void>;
}

// the walk over frames: a frame whose document cannot be read counts as typed in, since keeping a tab too long costs less than losing what a person wrote
const LOOK = `(() => {
  const check = (document) => (${typedInForm.toString()})();
  // a frame may sit in a web component's shadow root
  const frames = (root) => [...root.querySelectorAll("*")].flatMap((e) => [...(e.matches("iframe, frame") ? [e] : []), ...(e.shadowRoot ? frames(e.shadowRoot) : [])]);
  const typed = (d) => check(d) || frames(d).some((f) => !f.contentDocument || typed(f.contentDocument));
  return { typed: typed(document), visible: document.visibilityState === "visible" };
})()`;

/** A node as DOM.getDocument gives it. */
interface Node {
  nodeName: string;
  backendNodeId: number;
  shadowRootType?: string;
  children?: Node[];
  shadowRoots?: Node[];
  contentDocument?: Node;
}

/** What the walk above cannot reach from inside the page: closed shadow roots, and the frames in them. */
async function typedInClosed(s: Cdp): Promise<boolean> {
  const { root } = await s.send<{ root: Node }>("DOM.getDocument", { depth: -1, pierce: true }, LOOK_MS);
  const todo = [{ node: root, hidden: false }];
  const unread: number[] = [];
  for (const { node, hidden } of todo) {
    for (const child of node.children ?? []) todo.push({ node: child, hidden });
    for (const r of node.shadowRoots ?? []) {
      // the browser's own insides of a field
      if (r.shadowRootType === "user-agent") continue;
      const closed = r.shadowRootType === "closed";
      if (closed) unread.push(r.backendNodeId);
      todo.push({ node: r, hidden: hidden || closed });
    }
    if (node.contentDocument) {
      if (hidden) unread.push(node.contentDocument.backendNodeId);
      todo.push({ node: node.contentDocument, hidden });
    } else if (hidden && (node.nodeName === "IFRAME" || node.nodeName === "FRAME")) return true;
  }
  for (const backendNodeId of unread) {
    const { object } = await s.send<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId }, LOOK_MS);
    const out = await s.send<{ result?: { value?: boolean } }>(
      "Runtime.callFunctionOn",
      { objectId: object.objectId, functionDeclaration: `function () { return (${typedInForm.toString()})(this); }`, returnByValue: true },
      LOOK_MS,
    );
    if (out.result?.value !== false) return true;
  }
  return false;
}

const why = (e: unknown): string => (e instanceof Error ? e.message : "failed");

export function createTabTidy(o: { now: () => number; log: (m: string) => void }): TabTidy {
  // by the profile's own record, so a profile removed and made again starts with none
  const lists = new WeakMap<TidyProfile, Row[]>();
  const written = new WeakMap<TidyProfile, string>();
  const running = new Map<string, Promise<void>>();
  // a close or a freeze under way: all a wake waits for, so a page slow to be read holds up no call
  const acting = new Map<string, Promise<unknown>>();

  function rows(p: TidyProfile): Row[] {
    let list = lists.get(p);
    if (list) return list;
    list = [];
    try {
      const raw: unknown = JSON.parse(readFileSync(join(p.dir, FILE), "utf8"));
      for (const r of Array.isArray(raw) ? (raw as Array<Partial<Row> | null>) : [])
        if (typeof r?.id === "string" && typeof r.url === "string" && typeof r.used === "number" && typeof r.start === "string")
          list.push({
            id: r.id, url: r.url, used: r.used, start: r.start, asleep: r.asleep === true, visible: r.visible === true,
            ...(typeof r.title === "string" ? { title: r.title } : {}),
            ...(typeof r.thread === "string" ? { thread: r.thread } : {}),
          });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") o.log(`agent tabs of ${p.id} not read: ${why(e)}`);
    }
    lists.set(p, list);
    return list;
  }

  function save(p: TidyProfile, list: Row[]): void {
    lists.set(p, list);
    const text = JSON.stringify(list);
    if (written.get(p) === text) return;
    try {
      const file = join(p.dir, FILE);
      writeFileSync(`${file}.tmp`, text);
      renameSync(`${file}.tmp`, file);
      written.set(p, text);
    } catch (e) {
      o.log(`agent tabs of ${p.id} not kept: ${why(e)}`);
    }
  }

  async function onTab<T>(c: Chrome, id: string, f: (s: Cdp) => Promise<T>): Promise<T> {
    const s = await c.attach(id);
    try {
      return await f(s);
    } finally {
      s.close();
    }
  }

  async function onBrowser(c: Chrome, f: (b: Cdp) => Promise<unknown>): Promise<void> {
    const b = await c.browser();
    try {
      await f(b);
    } finally {
      b.close();
    }
  }

  /** Rows matched to the tabs that are open now. After a restart Chrome brings tabs back under new ids: an address is taken only when exactly as many tabs have it as rows do, else they are nobody's. */
  function match(p: TidyProfile, tabs: Array<{ id: string; url: string; title?: string }>): Row[] {
    const list = rows(p);
    const kept: Row[] = [];
    // a tab of an earlier start has a new id, and an address says nothing about whose it is (a person may have the same page open): it is nobody's to close
    for (const r of list) {
      const t = r.start === p.startId ? tabs.find((x) => x.id === r.id) : undefined;
      if (t) kept.push({ ...r, url: t.url, ...(t.title ? { title: t.title } : {}) });
    }
    return kept;
  }

  /** The tabs never touched: the one in front and the one the agent is on. */
  const inFront = (c: Chrome, tabs: Array<{ id: string }>): Array<string | null | undefined> => [tabs[0]?.id, c.current?.()];

  type Seen = { typed?: boolean; visible?: boolean } | undefined;
  async function readPage(s: Cdp): Promise<Seen> {
    const out = await s.send<{ result?: { value?: Seen } }>("Runtime.evaluate", { expression: LOOK, returnByValue: true }, LOOK_MS);
    return out.result?.value;
  }

  const look = (c: Chrome, id: string): Promise<Seen> =>
    onTab(c, id, async (s) => {
      const seen = await readPage(s);
      return seen?.typed === false && (await typedInClosed(s)) ? { ...seen, typed: true } : seen;
    });

  async function one(p: TidyProfile, c: Chrome, r: Row, free: () => boolean): Promise<void> {
    const age = o.now() - r.used;
    const close = age >= CLOSE_AFTER_MS;
    if (!close && (r.asleep || age < SLEEP_AFTER_MS)) return;
    const seen = await look(c, r.id);
    // a call can have come and gone while the page was read
    if (seen?.typed !== false || !free() || c.current?.() === r.id || o.now() - r.used < (close ? CLOSE_AFTER_MS : SLEEP_AFTER_MS)) return;
    const act = async (): Promise<void> => {
      if (close) {
        await onBrowser(c, (b) => b.send("Target.closeTarget", { targetId: r.id }));
        save(p, rows(p).filter((x) => x.id !== r.id));
        return;
      }
      await onTab(c, r.id, (s) => s.send("Page.setWebLifecycleState", { state: "frozen" }, LOOK_MS));
      r.asleep = true;
      r.visible = seen.visible === true;
      save(p, rows(p));
    };
    const done = act();
    acting.set(p.id, done.catch(() => undefined)); // standard-ok: the pass logs the failure, a wake only waits for the end
    await done;
  }

  async function passNow(p: TidyProfile, free: () => boolean): Promise<void> {
    const c = p.chrome;
    if (!c?.alive() || !free() || rows(p).length === 0) return;
    const tabs = await c.tabs();
    // no tabs is what an unreadable list looks like too: nothing is forgotten on it
    if (tabs.length === 0) return;
    save(p, match(p, tabs));
    const left = inFront(c, tabs);
    for (const r of [...rows(p)]) {
      if (left.includes(r.id)) continue;
      try {
        await one(p, c, r, free);
      } catch (e) {
        o.log(`tab of ${p.id} left as it was: ${why(e)}`);
      }
    }
  }

  const shownRow = (r: Row, stays: Stays | undefined): AgentTab => ({
    id: r.id,
    url: r.url,
    title: r.title ?? "",
    used: r.used,
    ...(r.thread ? { thread: r.thread } : {}),
    ...(stays ? { stays } : { closesAt: r.used + CLOSE_AFTER_MS }),
  });

  async function wakeOne(c: Chrome, r: Row): Promise<void> {
    await onTab(c, r.id, (s) => s.send("Page.setWebLifecycleState", { state: "active" }));
    // freezing hid a page that showed; only its window going down and up shows it again
    if (r.visible)
      await onBrowser(c, async (b) => {
        const { windowId } = await b.send<{ windowId?: number }>("Browser.getWindowForTarget", { targetId: r.id });
        for (const windowState of ["minimized", "normal"])
          await b.send("Browser.setWindowBounds", { windowId, bounds: { windowState } });
      });
  }

  return {
    async ids(p) {
      return new Set(((await p.chrome?.tabs()) ?? []).map((t) => t.id));
    },
    async note(p, before, call) {
      const c = p.chrome;
      // an empty `before` is an unreadable list: every tab would look new
      if (!c?.alive() || before.size === 0) return;
      const current = c.current?.() ?? null;
      const list = rows(p);
      const opener = call.tool === "chrome_open" || (call.tool === "chrome_tabs" && call.args["action"] === "new");
      const made = call.tool === "chrome_open" ? call.out["tabId"] : current;
      const worked = typeof call.args["tabId"] === "string" ? call.args["tabId"] : (call.out["tabId"] ?? current);
      const looked = call.tool === "chrome_tabs" && ["list", "find", undefined].includes(call.args["action"] as string | undefined);
      const isNew = opener && typeof made === "string" && !before.has(made);
      const row = list.find((r) => r.id === (isNew ? made : worked) && r.start === p.startId);
      if (!isNew && (!row || looked)) return;
      const tab = (await c.tabs()).find((t) => t.id === (isNew ? made : worked));
      if (tab === undefined) return;
      const seen = { used: o.now(), url: tab.url, ...(tab.title ? { title: tab.title } : {}), ...(call.thread ? { thread: call.thread } : {}) };
      if (row) Object.assign(row, seen);
      else list.push({ id: String(made), start: p.startId, asleep: false, visible: false, ...seen });
      save(p, list);
      // read it now, so the page is listened to before anything is typed on it, and what this call typed is remembered
      if (!row?.asleep) await onTab(c, tab.id, readPage).catch(() => undefined); // standard-ok: a page that cannot be read now is read again by the pass, and stays if it cannot be then
    },
    async list(p, kept) {
      const c = p.chrome?.alive() ? p.chrome : null;
      const tabs = c ? await c.tabs() : [];
      // not running, or a list that cannot be read: what was last known
      if (!c || tabs.length === 0) return rows(p).map((r) => shownRow(r, undefined));
      const front = inFront(c, tabs);
      const out: AgentTab[] = [];
      for (const r of match(p, tabs)) {
        let stays: Stays | undefined = kept() ?? (front.includes(r.id) ? "in_front" : undefined);
        // a sleeping tab was read before it was frozen and cannot have been typed in since; one that cannot be read counts as typed in
        if (!stays && !r.asleep && (await look(c, r.id).catch(() => ({ typed: true })))?.typed !== false) stays = "typed";
        out.push(shownRow(r, stays));
      }
      return out;
    },
    async pass(p, free) {
      if (running.has(p.id)) return;
      const turn = passNow(p, free);
      running.set(p.id, turn);
      try {
        await turn;
      } finally {
        running.delete(p.id);
      }
    },
    async wake(p, tabId) {
      try {
        await acting.get(p.id);
        const c = p.chrome;
        if (!c?.alive()) return;
        for (const r of rows(p)) {
          if (!r.asleep || r.start !== p.startId || (tabId !== undefined && r.id !== tabId)) continue;
          await wakeOne(c, r);
          r.asleep = false;
          save(p, rows(p));
        }
      } catch (e) {
        o.log(`tab of ${p.id} not woken: ${why(e)}`);
      }
    },
  };
}
