// One agent connection's own place in the browser. The browser is one pipe shared with Vyre's tools, so without this an agent could name a tool's session (and lift the wall a
// plain script runs behind), and what it planted would stay after a person took over. Each connection therefore gets its own browser session (Target.attachToBrowserTarget): the
// agent's commands run inside it, it hears only what happens there, and ending it detaches every session, script, binding and request hold made under it. What a script left inside a
// page itself (a listener, a timer) is the page's and stays until the page loads again. agentreach.ts says which targets and script contexts are the web's.
// Answers and events wait for a fresh read of the browser's cookies before they leave, so a value a script has just read is already known as one to hide.
import type { CdpTap } from "../../agent-computer/agentd/cdp.ts";
import { foreignContext, webTarget, webUrl } from "./agentreach.ts";

type Obj = Record<string, unknown>;

/** Commands kept while the session is being made, and messages kept while the cookies are read. Past this the connection ends. */
const MAX_WAITING = 10_000;

export interface LineHooks {
  tap: CdpTap;
  toAgent(msg: Obj): void;
  /** The command asked in `session` is answered with an error there: a client reads an answer in the session it asked in. */
  refuse(id: unknown, session: unknown, message: string): void;
  cookies(result: unknown): void;
  fail(): void;
  end(): void;
  held(): boolean;
  blocked(): boolean;
}

export interface Line {
  send(msg: Obj): void;
  close(): void;
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function createLine(h: LineHooks): Line {
  let root: string | null = null;
  let closed = false;
  const own = new Set<string>();
  /** The line's browser-level sessions: they may not hold requests, which there would mean every request of the browser, Vyre's and the add-on's too. */
  const browsers = new Set<string>();
  /** The target each child session is in, and the session that holds it. */
  const children = new Map<string, { targetId: unknown; parent: string }>();
  /** Sessions the browser made that this line does not give to the agent. */
  const dropped = new Set<string>();
  /** The script contexts each session was told about: a command may name only one of these. */
  const contexts = new Map<string, Set<unknown>>();
  /** Commands whose answer has to be looked at, by session and id. */
  const asked = new Map<string, string>();
  /** A second session of Vyre's own, which only watches where the targets go. */
  let watch: string | null = null;
  let early: Obj[] = [];
  let waiting: Obj[] = [];
  let reading: Obj[] | null = null;

  const forward = (msg: Obj): void => {
    const session = msg["sessionId"];
    if (session !== undefined && (typeof session !== "string" || !own.has(session))) {
      h.refuse(msg["id"], session, "No session with that id on this line.");
      return;
    }
    const params = isObj(msg["params"]) ? msg["params"] : {};
    const method = typeof msg["method"] === "string" ? msg["method"] : "";
    const at = typeof session === "string" ? session : root!;
    if (method.startsWith("Fetch.") && (at === root || browsers.has(at))) {
      h.refuse(msg["id"], session, "Requests can be held in a page's own session only.");
      return;
    }
    // Context numbers are small and can be guessed, and an add-on's script inside a page has one: only a context this session was shown may be named.
    for (const key of ["contextId", "executionContextId", "uniqueContextId"]) {
      if (params[key] !== undefined && !contexts.get(at)?.has(params[key])) {
        h.refuse(msg["id"], session, "No script context with that id on this line.");
        return;
      }
    }
    // Only a session of this line can be let go of: not Vyre's, and not the line's own.
    if (msg["method"] === "Target.detachFromTarget" && (typeof params["sessionId"] !== "string" || params["sessionId"] === root || !own.has(params["sessionId"]))) {
      h.refuse(msg["id"], session, "No session with that id on this line.");
      return;
    }
    if (["Target.getTargets", "Target.getTargetInfo", "Target.attachToTarget", "Target.attachToBrowserTarget", "Page.createIsolatedWorld"].includes(method)) asked.set(`${at} ${String(msg["id"])}`, method);
    if (!h.tap.send({ ...msg, sessionId: at })) h.fail();
  };

  const know = (session: string, id: unknown): void => {
    if (id === undefined) return;
    let set = contexts.get(session);
    if (!set) contexts.set(session, (set = new Set()));
    set.add(id);
  };

  /** Take a session away from the agent: it was never one of this line's to have, or its target went somewhere that is not the web. */
  const drop = (session: string, parent: string, waitingForDebugger: boolean): void => {
    own.delete(session);
    contexts.delete(session);
    children.delete(session);
    // A new target may be holding for its debugger: let it run, or the add-on would stay frozen.
    if (waitingForDebugger) h.tap.send({ id: "vyre:run", method: "Runtime.runIfWaitingForDebugger", params: {}, sessionId: session });
    h.tap.send({ id: "vyre:drop", method: "Target.detachFromTarget", params: { sessionId: session }, sessionId: parent });
  };

  /** What of one message from the browser is the agent's to hear, or null. Also keeps the line's picture of its sessions up to date. */
  const sift = (m: Obj): Obj | null => {
    const id = m["id"];
    const at = typeof m["sessionId"] === "string" ? m["sessionId"] : root!;
    const params = isObj(m["params"]) ? m["params"] : {};
    if (id !== undefined) {
      const method = asked.get(`${at} ${String(id)}`);
      asked.delete(`${at} ${String(id)}`);
      const result = isObj(m["result"]) ? m["result"] : null;
      if (method === undefined || result === null) return m;
      const refused = { id, error: { code: -32000, message: "Only web pages can be reached on this line." }, ...(m["sessionId"] !== undefined ? { sessionId: m["sessionId"] } : {}) };
      const infoOk = (info: unknown): boolean => webTarget(info) || (isObj(info) && info["type"] === "browser");
      if (method === "Target.getTargets") return { ...m, result: { ...result, targetInfos: Array.isArray(result["targetInfos"]) ? result["targetInfos"].filter(infoOk) : [] } };
      if (method === "Target.getTargetInfo") return infoOk(result["targetInfo"]) ? m : refused;
      if (method === "Page.createIsolatedWorld") know(at, result["executionContextId"]);
      if (method === "Target.attachToBrowserTarget" && typeof result["sessionId"] === "string") {
        own.add(result["sessionId"]);
        browsers.add(result["sessionId"]);
      }
      // The browser tells of the new session first (attachedToTarget), so by now it is this line's or it is not.
      if (method === "Target.attachToTarget" && (typeof result["sessionId"] !== "string" || !own.has(result["sessionId"]))) return refused;
      return m;
    }
    const method = m["method"];
    if (method === "Target.attachedToTarget" && typeof params["sessionId"] === "string") {
      const child = params["sessionId"];
      // A browser-level session is the same thing as the one the line itself works in; anything else that is not the web is not the agent's.
      const browser = isObj(params["targetInfo"]) && params["targetInfo"]["type"] === "browser";
      if (browser) browsers.add(child);
      if (!browser && !webTarget(params["targetInfo"])) {
        dropped.add(child);
        drop(child, at, params["waitingForDebugger"] === true);
        return null;
      }
      own.add(child);
      if (!browser) children.set(child, { targetId: (params["targetInfo"] as Obj)["targetId"], parent: at });
    }
    if (method === "Target.detachedFromTarget" && typeof params["sessionId"] === "string") {
      if (dropped.delete(params["sessionId"])) return null;
      own.delete(params["sessionId"]);
      contexts.delete(params["sessionId"]);
      children.delete(params["sessionId"]);
    }
    if ((method === "Target.targetCreated" || method === "Target.targetInfoChanged") && !webTarget(params["targetInfo"])) return null;
    if (method === "Runtime.executionContextCreated") {
      const context = isObj(params["context"]) ? params["context"] : {};
      if (foreignContext(context)) {
        // The page's own context is foreign: the page itself is no longer a web page.
        const child = children.get(at);
        if (child && isObj(context["auxData"]) && context["auxData"]["isDefault"] === true) drop(at, child.parent, false);
        return null;
      }
      know(at, context["id"]);
      know(at, context["uniqueId"]);
    }
    if (method === "Runtime.executionContextDestroyed") {
      contexts.get(at)?.delete(params["executionContextId"]);
      contexts.get(at)?.delete(params["executionContextUniqueId"]);
    }
    if (method === "Runtime.executionContextsCleared") contexts.delete(at);
    // A line printed or an error raised by a context that was not shown carries handles into it.
    const from = method === "Runtime.consoleAPICalled" ? params["executionContextId"] : method === "Runtime.exceptionThrown" && isObj(params["exceptionDetails"]) ? params["exceptionDetails"]["executionContextId"] : undefined;
    if (from !== undefined && !contexts.get(at)?.has(from)) return null;
    return m;
  };

  const read = (): void => {
    if (reading !== null || waiting.length === 0 || closed) return;
    reading = waiting;
    waiting = [];
    if (!h.tap.send({ id: "vyre:cookies", method: "Storage.getCookies", params: {} })) h.fail();
  };

  const stop = h.tap.onMessage((m) => {
    if (closed) return;
    if (h.blocked()) {
      h.end();
      return;
    }
    const id = m["id"];
    if (id === "vyre:root") {
      const session = isObj(m["result"]) ? m["result"]["sessionId"] : undefined;
      if (typeof session !== "string") {
        h.fail();
        return;
      }
      root = session;
      own.add(session);
      if (!h.tap.send({ id: "vyre:watch", method: "Target.attachToBrowserTarget", params: {} })) h.fail();
      return;
    }
    if (id === "vyre:watch") {
      const session = isObj(m["result"]) ? m["result"]["sessionId"] : undefined;
      if (typeof session !== "string" || !h.tap.send({ id: "vyre:discover", method: "Target.setDiscoverTargets", params: { discover: true }, sessionId: session })) {
        h.fail();
        return;
      }
      watch = session;
      const queued = early;
      early = [];
      for (const msg of queued) forward(msg);
      return;
    }
    if (id === "vyre:cookies") {
      // No list of cookies, no way to know what to hide: end the line rather than pass the answers.
      if (m["error"] !== undefined) {
        h.fail();
        return;
      }
      h.cookies(m["result"]);
      const batch = reading ?? [];
      reading = null;
      if (!h.held()) for (const msg of batch) h.toAgent(msg);
      read();
      return;
    }
    if (typeof id === "string" && id.startsWith("vyre:")) return;
    // A page of this line that leaves the web is let go of.
    if (watch !== null && m["sessionId"] === watch) {
      const info = isObj(m["params"]) ? (m["params"] as Obj)["targetInfo"] : undefined;
      if (m["method"] === "Target.targetInfoChanged" && isObj(info) && !webUrl(info["url"])) for (const [s, c] of children) if (c.targetId === info["targetId"]) drop(s, c.parent, false);
      return;
    }
    const session = m["sessionId"];
    // An answer is this line's own by its id. An event is only when it happened in one of this line's sessions.
    if (id === undefined && (typeof session !== "string" || !own.has(session))) return;
    const kept = sift(m);
    if (kept === null) return;
    // While the Vault fills or signs in nothing is passed on.
    if (h.held()) return;
    const out: Obj = { ...kept };
    if (out["sessionId"] === root) delete out["sessionId"];
    if (waiting.length >= MAX_WAITING) {
      h.fail();
      return;
    }
    waiting.push(out);
    read();
  });

  if (!h.tap.send({ id: "vyre:root", method: "Target.attachToBrowserTarget", params: {} })) h.fail();

  return {
    send(msg) {
      if (closed) return;
      if (watch !== null) forward(msg);
      else if (early.length < MAX_WAITING) early.push(msg);
      else h.fail();
    },
    close() {
      if (closed) return;
      closed = true;
      stop();
      if (watch !== null) h.tap.send({ id: "vyre:bye", method: "Target.detachFromTarget", params: { sessionId: watch } });
      if (root !== null) h.tap.send({ id: "vyre:bye", method: "Target.detachFromTarget", params: { sessionId: root } });
    },
  };
}
