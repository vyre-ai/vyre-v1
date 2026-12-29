// The app's answers to Vyre for Chrome (apps/chrome): the bridge operations and capability calls the extension sends over the native host. Every call runs as the person signed in to
// the Vyre app on this computer, in the Space they picked in the extension, with that person's own session for that Space: the desktop shell hands each signed-in session to its
// daemons (apps/desktop/src-tauri/src/chrome.rs link_chrome_space, host/src/routes/team-links.ts), and a call goes to that Space's gateway with that session, exactly as the app's own
// calls do. Nothing here can act as the Space owner or with the daemon's admin token: with nobody signed in, every call is refused with "Sign in to Vyre on this computer".
// One pure module, so the extension's end-to-end tests run it against fakes and the daemon (host/src/daemon/daemon.ts) runs it against the real gateway.
//
// Capability calls are allowed only from the list below (the extension's own list, apps/chrome/src/worker/protocol.js, must match it: a test checks). Bridge operations are built
// from capabilities too:
//
//   hello          the Spaces the person is signed in to here, and the one picked, as the extension's Space switcher shows them
//   space.select   pick one of them
//   whoami         identity.whoami in the picked Space: who the extension acts as
//   agents.list    agents.list, with the Assistant marked and suggested, and each agent that has a computer marked (a watch or a recorded skill runs there when it can)
//   chat.ask       chat.post into the person's one chat with the agent (threads.main), or into the chat named; New thread is chat.start, the page as a web_page block and the selection as a quote; the reply streams back as chat.delta pushes
//   chat.search    chat.search (words) or chat.recent (empty search), one row per chat
//   chat.thread    threads.get and chat.messages.list
//   chat.main      threads.main, then the same as chat.thread: what opening an agent shows
//   goal.brief     goals.get and engine.spend.by_project as this person: one goal for the panel's Overview (not found when this person cannot open it)
//   records.match  search.query for the email addresses and phone numbers on the page, then search.related for the record's chats
//   app.open       answered "not_available" here: the desktop app opens places itself; the extension then opens the web app

export const CHROME_CAPABILITIES = Object.freeze([
  "vault.items.match",
  "vault.login.check",
  "vault.items.list",
  "vault.use",
  "vault.fill",
  "vault.item.put",
  "vault.item.update",
  "vault.folders.list",
  "vault.site_rules.list",
  "vault.site_rules.set",
  "vault.share",
  "notes.clip",
  "skills.mine.add",
  "skills.mine.set",
  "skills.share",
  "engine.models.list",
  "browser.sites.list",
  "automations.watches.list",
  "automations.watches.save",
  "automations.watches.remove",
  "automations.watches.check",
  "automations.watches.report",
]);

/**
 * Two more the extension may call, but only over its own Space socket (lib/chrome-socket.ts decideOwn): approve (tasks.act) or refuse (gate.deny) a send its OWN Chrome holds. Not part of the list above:
 * through the desktop app's native host they are refused like any other capability off the list.
 */
export const CHROME_OWN_DECISIONS = Object.freeze(["tasks.act", "gate.deny"]);

/** Capabilities whose gateway route takes an idempotency key (generated/routes.ts "key"); a test holds this list to the route table. */
export const KEYED = Object.freeze([
  "vault.item.put",
  "vault.share",
  "chat.start",
  "chat.post",
  "threads.main",
  "notes.clip",
  "skills.mine.add",
  "skills.mine.set",
  "skills.share",
  "automations.watches.save",
  "automations.watches.remove",
]);

/** A capability's gateway path: /v1/ and the name with its dots as slashes (the route table's rule). */
export const routeOf = (cap: string): string => `/v1/${cap.split(".").join("/")}`;

/**
 * One capability call to a Space's gateway with the person's own session, the way the app makes it (client/src/gateway createCapCaller, which host may not import).
 * Throws an Error with the gateway's error code; 401 is "auth.unauthenticated".
 */
export async function gatewayCall(
  session: ChromeSession,
  cap: string,
  input: Record<string, unknown>,
  o: { fetch?: typeof fetch; key?: () => string } = {},
): Promise<unknown> {
  const f = o.fetch ?? fetch;
  const body =
    KEYED.includes(cap) && input["idempotencyKey"] === undefined
      ? {
          ...input,
          idempotencyKey: (
            o.key ?? (() => `chr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)
          )(),
        }
      : input;
  let res: Response;
  try {
    res = await f(`${session.address.replace(/\/+$/, "")}${routeOf(cap)}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AppError("offline", `${session.name || "That Space"} did not answer.`);
  }
  let out: any = null;
  try {
    out = await res.json();
  } catch {
    /* the status decides */
  }
  if (res.status >= 400 || (isObject(out) && out["error"] !== undefined)) {
    const e = isObject(out) && isObject(out["error"]) ? out["error"] : {};
    throw new AppError(
      typeof e["code"] === "string" ? e["code"] : res.status === 401 ? "auth.unauthenticated" : "error",
      typeof e["message"] === "string" ? e["message"] : res.status === 401 ? SIGNED_OUT : "Something went wrong.",
    );
  }
  return isObject(out) ? out["data"] : undefined;
}

/** One signed-in session the desktop app handed over: the Space, its address and the person's own session token for it. */
export interface ChromeSession {
  id: string;
  name: string;
  address: string;
  token: string;
}

export interface ChromeAppDeps {
  /** The sessions the person is signed in with on this computer, newest last. Empty when nobody is signed in. */
  sessions: () => ChromeSession[];
  /** One capability call in a Space with that session: the Space's gateway decides access as that person. Throws with the gateway's code. */
  call: (session: ChromeSession, cap: string, input: Record<string, unknown>) => Promise<unknown>;
  /** Push one message to the extension (chromeBridge.push). */
  push: (m: unknown) => void;
  /** Polling for a streamed reply: how often and for how long. */
  pollMs?: number;
  replyTimeoutMs?: number;
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => number;
  /** The app's own version, so the extension can tell when it is running a different one (rc.14 app, rc.22 extension). Left out of hello when unknown. */
  appVersion?: string;
}

class AppError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ChromeAppError";
  }
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => String(v ?? "").slice(0, max);
export const SIGNED_OUT = "Sign in to Vyre on this computer.";

export function createChromeApp(deps: ChromeAppDeps) {
  const pollMs = deps.pollMs ?? 700;
  const replyTimeoutMs = deps.replyTimeoutMs ?? 180_000;
  const setTimer = deps.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const now = deps.now ?? Date.now;
  let picked: string | null = null;
  const whoCache = new Map<string, string>();

  /** The session calls run with: the picked Space's, else the newest. Refused when nobody is signed in. */
  function session(): ChromeSession {
    const all = deps.sessions();
    const s = all.find((x) => x.id === picked) ?? all[all.length - 1];
    if (!s) throw new AppError("signed_out", SIGNED_OUT);
    return s;
  }

  async function call(cap: string, input: Record<string, unknown>): Promise<any> {
    return deps.call(session(), cap, input);
  }

  /** The person this session is, for telling their own messages apart. */
  async function me(): Promise<string> {
    const s = session();
    const key = `${s.id}:${s.token.slice(-8)}`;
    const hit = whoCache.get(key);
    if (hit) return hit;
    const w = await call("identity.whoami", {}).catch(() => null);
    const id = String(w?.principal?.id ?? "");
    if (id) whoCache.set(key, id);
    return id;
  }

  /** Watch a thread for the agent's reply after `afterSeq` and push it as it grows; done when it has stopped changing for a while. */
  function streamReply(threadId: string, turnId: string, afterSeq: number): void {
    const started = now();
    let last = "";
    let still = 0;
    const tick = async (): Promise<void> => {
      try {
        const out = await call("chat.messages.list", { threadId, after: afterSeq, limit: 20 });
        const msgs = (Array.isArray(out?.messages) ? out.messages : []).filter(
          (m: any) => m?.author?.kind === "agent" && m.kind !== "quiet",
        );
        const text = msgs
          .map((m: any) => String(m.body ?? ""))
          .filter(Boolean)
          .join("\n\n");
        if (text && text === last) still++;
        else still = 0;
        if (text !== last) {
          last = text;
          deps.push({ type: "chat.delta", threadId, turnId, text, done: false });
        }
        if (text && still >= 3) {
          deps.push({ type: "chat.delta", threadId, turnId, text, done: true });
          return;
        }
      } catch (e) {
        deps.push({
          type: "chat.delta",
          threadId,
          turnId,
          text: last,
          done: true,
          error: e instanceof Error ? e.message : "The reply could not be read.",
        });
        return;
      }
      if (now() - started > replyTimeoutMs) {
        deps.push({
          type: "chat.delta",
          threadId,
          turnId,
          text: last,
          done: true,
          ...(last ? {} : { error: "No reply yet. It will show in Vyre Chats." }),
        });
        return;
      }
      setTimer(() => {
        void tick();
      }, pollMs);
    };
    setTimer(() => {
      void tick();
    }, pollMs);
  }

  /** The person's one chat with an agent: the Space finds it, or makes it, the same for every door that opens it. */
  async function mainChat(agentId: string): Promise<string> {
    const main = await call("threads.main", { agentId });
    const threadId = String(main?.thread?.threadId ?? "");
    if (!threadId) throw new AppError("internal", "The chat could not be opened.");
    return threadId;
  }

  async function chatAsk(input: Record<string, unknown>) {
    const text = str(input["text"], 20_000).trim();
    if (!text) throw new AppError("validation.bad_input", "Write a message first.");
    const blocks: { type: string; v: number; data: unknown }[] = [];
    const page = isObject(input["page"]) ? input["page"] : null;
    if (page && /^https?:\/\//i.test(String(page["url"] ?? ""))) {
      blocks.push({
        type: "web_page",
        v: 1,
        data: {
          url: str(page["url"], 2000),
          title: str(page["title"], 300),
          text: str(page["text"], 20_000),
          ...(typeof page["shot"] === "string" && page["shot"].startsWith("data:image/") ? { shot: page["shot"] } : {}),
          from: "chrome",
        },
      });
    }
    const sel = isObject(input["selection"]) ? input["selection"] : null;
    if (sel && String(sel["text"] ?? "").trim())
      blocks.push({
        type: "quote",
        v: 1,
        data: { text: str(sel["text"], 4000), url: str(sel["url"], 2000), from: "chrome" },
      });
    const screen = page ? { place: "chrome", title: str(page["title"], 300) } : undefined;
    const model = typeof input["model"] === "string" && input["model"].includes("/") ? input["model"] : null;
    const [provider, modelName] = model
      ? [model.slice(0, model.indexOf("/")), model.slice(model.indexOf("/") + 1)]
      : [null, null];
    let threadId = typeof input["threadId"] === "string" && input["threadId"] ? input["threadId"] : null;
    const agentId = typeof input["agentId"] === "string" && input["agentId"] ? input["agentId"] : null;
    // "new" is the panel's New thread: a separate chat beside the person's one chat with the agent
    const fresh = !threadId && input["thread"] === "new";
    if (!threadId && !agentId) throw new AppError("validation.bad_input", "Pick an agent to ask.");
    if (fresh) {
      const started = await call("chat.start", {
        kind: "chat",
        agentIds: [agentId],
        title: text.slice(0, 80),
        ...(modelName ? { model: modelName, provider } : {}),
      });
      threadId = String(started?.thread?.threadId ?? "");
      if (!threadId) throw new AppError("internal", "The chat could not be started.");
    } else {
      threadId ??= await mainChat(agentId!);
      if (agentId && modelName)
        await call("threads.agent.configure", { threadId, agentId, model: modelName, provider, scope: "chat" }).catch(
          () => {},
        );
    }
    const posted = await call("chat.post", {
      threadId,
      body: text,
      ...(blocks.length ? { blocks } : {}),
      ...(screen ? { screen } : {}),
    });
    const seq = Number(posted?.message?.threadSeq ?? 0);
    const turnId = String(posted?.message?.messageId ?? `t${now()}`);
    streamReply(threadId, turnId, seq);
    return { threadId, turnId };
  }

  /** The person's one chat with an agent, then its threads: what needs them, then what is running, then what is finished. A list that cannot be read leaves the plain list of chats. */
  async function ofAgent(agentId: string, name: string): Promise<Record<string, unknown>[]> {
    const tzOffsetMin = -new Date(now()).getTimezoneOffset();
    const out = await call("threads.list_with_state", { agentId, state: "all", tzOffsetMin, limit: 100 }).catch(() => null);
    if (!out) return [];
    const rank = (t: Record<string, unknown>): number => (t.closedAt !== undefined ? 3 : t.lineKind === "asked" ? 0 : t.working ? 1 : 2);
    const threads = (Array.isArray(out.threads) ? out.threads : [])
      .slice()
      .sort((a: Record<string, unknown>, b: Record<string, unknown>) => rank(a) - rank(b) || Number(b.lineAt ?? 0) - Number(a.lineAt ?? 0))
      .map((t: Record<string, unknown>) => ({
        threadId: String(t.threadId),
        section: "thread",
        title: t.title || "Thread",
        snippet: String(t.line ?? ""),
        updatedAt: t.lineAt ?? t.lastMessageAt ?? t.createdAt ?? null,
        agentId,
        host: null,
      }));
    const main = typeof out.main === "string" && out.main ? [{ threadId: out.main, section: "main", title: name || "Chat", agentId, host: null }] : [];
    return [...main, ...threads];
  }

  async function chatSearch(input: Record<string, unknown>) {
    const q = str(input["q"], 200).trim();
    const limit = Math.min(50, Math.max(1, Number(input["limit"] ?? 40) || 40));
    const rows = new Map<string, Record<string, unknown>>();
    const agents = await agentsById();
    const agentId = str(input["agentId"], 80);
    // an agent's list is its one chat first, then its threads; the other chats follow (a search by words is one flat list)
    if (!q && agentId) for (const r of await ofAgent(agentId, agents.get(agentId)?.name ?? "")) rows.set(String(r["threadId"]), r);
    if (q) {
      const out = await call("chat.search", { q, limit });
      for (const h of Array.isArray(out?.hits) ? out.hits : []) {
        if (rows.has(h.threadId)) continue;
        rows.set(h.threadId, {
          threadId: h.threadId,
          title: h.thread?.title || h.snippet || "Chat",
          snippet: h.snippet ?? "",
          updatedAt: h.at,
          agentId: h.thread?.agentIds?.[0] ?? null,
          host: null,
        });
      }
    } else {
      const out = await call("chat.recent", {});
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) {
          v.forEach(walk);
          return;
        }
        if (!isObject(v)) return;
        if (typeof v["threadId"] === "string" && !rows.has(v["threadId"]))
          rows.set(v["threadId"], {
            threadId: v["threadId"],
            title: v["title"] ?? "Chat",
            updatedAt: v["lastAt"] ?? v["updatedAt"] ?? null,
            agentId: Array.isArray(v["agentIds"]) ? (v["agentIds"][0] ?? null) : null,
            host: null,
          });
        for (const x of Object.values(v)) if (typeof x === "object") walk(x);
      };
      walk(out);
    }
    return {
      threads: [...rows.values()].slice(0, Math.max(limit, 100)).map((r) => ({
        ...r,
        agentName: r["agentId"] ? (agents.get(String(r["agentId"]))?.name ?? "") : "",
        face: r["agentId"] ? (agents.get(String(r["agentId"]))?.face ?? "") : "",
      })),
    };
  }

  async function agentsById(section?: string) {
    session(); // signed out is an answer, not an empty list
    const out = await call("agents.list", { limit: 100, ...(section === "personal" ? { section } : {}) }).catch(() => ({
      agents: [],
    }));
    // which agents have a computer: a watch or a recorded skill runs there when it can (computers.list needs the person to see computers; without it nobody is marked)
    const computers = new Set<string>();
    const cl = await call("computers.list", {}).catch(() => null);
    for (const c of Array.isArray(cl?.computers) ? cl.computers : []) if (c?.agentId) computers.add(String(c.agentId));
    const map = new Map<
      string,
      { id: string; name: string; role: string; assistant: boolean; computer: boolean; face: string }
    >();
    for (const a of Array.isArray(out?.agents) ? out.agents : []) {
      const assistant = a.role === "assistant" || a.kind === "assistant";
      map.set(String(a.agentId), {
        id: String(a.agentId),
        name: String(a.name ?? "Agent"),
        role: str(a.roleLine ?? a.description ?? "", 60),
        assistant,
        computer: computers.has(String(a.agentId)),
        face: typeof a.face === "string" ? a.face : "",
      });
    }
    return map;
  }

  /**
   * goal.brief: one goal as this person sees it, for the panel's Overview: goals.get and the project's real money (engine.spend.by_project), both read as this person through the gateway with the
   * session of this socket. Read only. A goal this person cannot open is "not found", the same words as a goal that does not exist. A thread's name is shown only where this person can read the thread:
   * the money of the others is one row, "Other", with its total and nothing else.
   */
  async function goalBrief(input: Record<string, unknown>) {
    const goalId = str(input["goalId"], 80);
    const nothing = (): never => {
      throw new AppError("not_found", "That goal does not exist.");
    };
    type Rec = Record<string, unknown>;
    const rec = (v: unknown): Rec => (isObject(v) ? (v as Rec) : {});
    const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec) : []);
    const who = (w: unknown): { kind: string; id: string } | undefined => (isObject(w) ? { kind: String(w["kind"]), id: String(w["id"]) } : undefined);
    if (!/^gol_[a-z0-9]+$/.test(goalId)) nothing();
    let got: Rec;
    try {
      got = rec(await call("goals.get", { goalId }));
    } catch (e) {
      const code = String((e as { code?: unknown }).code ?? "");
      if (code === "validation.not_found" || code === "not_found" || code.startsWith("permission.")) return nothing();
      throw e;
    }
    if (!isObject(got["goal"])) return nothing();
    const goal = rec(got["goal"]);
    let spend: { totalMicros: number; byTool: unknown[]; byDay: unknown[]; byThread: unknown[] } | undefined;
    if (typeof goal["projectId"] === "string") {
      const money = await call("engine.spend.by_project", { projectId: goal["projectId"] }).catch(() => null);
      if (isObject(money)) {
        const rows = list(money["byThread"]).slice(0, 30);
        const named: Array<{ threadId: string; name: string; micros: number }> = [];
        let other = Number(money["otherMicros"]) || 0; // money the project spent that no thread holds, so the rows add up to the total
        for (const r of rows) {
          const t = rec(await call("threads.get", { threadId: String(r["threadId"]) }).catch(() => null));
          const title = rec(t["thread"])["title"] ?? t["title"];
          if (typeof title === "string" && title !== "") named.push({ threadId: String(r["threadId"]), name: str(title, 120), micros: Number(r["micros"]) || 0 });
          else other += Number(r["micros"]) || 0;
        }
        if (other > 0) named.push({ threadId: "other", name: "Other", micros: other });
        spend = {
          totalMicros: Number(money["totalMicros"]) || 0,
          byTool: list(money["byTool"]).slice(0, 30).map((r) => ({ tool: str(r["tool"], 80), micros: Number(r["micros"]) || 0 })),
          byDay: list(money["byDay"]).slice(0, 60).map((r) => ({ day: str(r["day"], 20), micros: Number(r["micros"]) || 0 })),
          byThread: named,
        };
      }
    }
    const agents = await agentsById();
    const mine = await me();
    const helpers = list(goal["helpers"]).map(who).filter((h) => h !== undefined);
    const names: Record<string, string> = { [String(goal["owner"])]: String(goal["owner"]) === mine ? "You" : "Someone" };
    for (const id of [goal["leadAgentId"], ...helpers.map((h) => h!.id)]) if (typeof id === "string") names[id] = agents.get(id)?.name ?? "Agent";
    return {
      goal: {
        id: goalId,
        title: str(goal["title"], 200),
        finish: goal["finish"],
        deadline: goal["deadline"],
        owner: goal["owner"],
        leadAgentId: goal["leadAgentId"],
        helpers,
        budget: { spendMicros: rec(goal["budget"])["spendMicros"] },
        rhythm: goal["rhythm"],
        zone: goal["zone"],
        permissions: list(goal["permissions"]).map((p) => ({ label: str(p["label"], 200) })),
        status: goal["status"],
        statusReason: goal["statusReason"],
        progress: goal["progress"],
        spentMicros: goal["spentMicros"],
        createdAt: goal["createdAt"],
        projectId: goal["projectId"],
        threadId: goal["threadId"],
      },
      tasks: list(got["tasks"]).slice(0, 40).map((t) => ({ taskId: t["taskId"], title: str(t["title"], 200), state: t["state"], blocked: t["blocked"] === true, assigned: who(t["assigned"]) })),
      waiting: list(got["waiting"]).slice(0, 20).map((w) => ({ taskId: w["taskId"], kind: w["kind"], title: str(w["title"], 300), assigned: who(w["assigned"]), since: w["since"] })),
      activity: list(got["activity"]).slice(0, 10).map((a) => ({ at: a["at"], kind: a["kind"], text: str(a["text"], 400), by: a["by"] })),
      ...(spend ? { spend } : {}),
      names,
    };
  }

  async function chatThread(input: Record<string, unknown>) {
    const threadId = str(input["threadId"], 80);
    const [t, list, agents] = await Promise.all([
      call("threads.get", { threadId }).catch(() => null),
      call("chat.messages.list", { threadId, limit: 50 }),
      agentsById(),
    ]);
    const mine = await me();
    const messages = (Array.isArray(list?.messages) ? list.messages : [])
      .filter((m: any) => m.kind !== "quiet" && m.kind !== "system")
      .map((m: any) => ({
        id: String(m.messageId),
        text: String(m.body ?? ""),
        at: m.createdAt ?? m.at ?? null,
        artifacts: (Array.isArray(m.blocks) ? m.blocks : [])
          .filter((b: any) => b?.type === "artifact" && /^sit_[a-z0-9]+$/.test(String(b?.data?.artifactId ?? "")))
          .slice(0, 4)
          .map((b: any) => ({ id: String(b.data.artifactId), title: str(b.data.title ?? "Artifact", 120) })),
        author: {
          kind: m.author?.kind ?? "agent",
          id: m.author?.id ?? "",
          me: m.author?.kind === "person" && m.author?.id === mine,
          name:
            m.author?.kind === "agent"
              ? (agents.get(m.author.id)?.name ?? "Agent")
              : m.author?.id === mine
                ? "You"
                : "Someone",
          assistant: m.author?.kind === "agent" ? Boolean(agents.get(m.author.id)?.assistant) : false,
          face: m.author?.kind === "agent" ? (agents.get(m.author.id)?.face ?? "") : "",
        },
      }));
    return { threadId, title: t?.thread?.title ?? "", agentId: t?.thread?.agents?.[0]?.agentId ?? null, messages };
  }

  async function recordsMatch(input: Record<string, unknown>) {
    session();
    const keys = [
      ...(Array.isArray(input["emails"]) ? input["emails"] : []),
      ...(Array.isArray(input["phones"]) ? input["phones"] : []),
    ]
      .map((k) => str(k, 120))
      .filter(Boolean)
      .slice(0, 6);
    const found = new Map<string, Record<string, unknown>>();
    for (const k of keys) {
      const out = await call("search.query", { q: k, types: ["record"], mode: "keyword", limit: 3 }).catch(() => null);
      for (const h of Array.isArray(out?.hits) ? out.hits : []) {
        if (found.has(h.id) || h.kind !== "record") continue;
        found.set(h.id, {
          id: h.id,
          name: h.title,
          kind: h.recordType ?? "Record",
          why: k.includes("@") ? "by email address" : "by phone number",
        });
      }
      if (found.size >= 3) break;
    }
    const records = [];
    for (const r of [...found.values()].slice(0, 3)) {
      const rel = await call("search.related", { kind: "record", itemId: r["id"], limit: 10 }).catch(() => null);
      const chats = (Array.isArray(rel?.hits) ? rel.hits : [])
        .filter((h: any) => h.kind === "chat")
        .slice(0, 3)
        .map((h: any) => ({ threadId: h.id, title: h.title, at: h.updatedAt ?? null, agentName: "" }));
      records.push({ ...r, chats, goals: [] });
    }
    return { records };
  }

  return {
    /** A capability call from the extension. */
    async invoke(cap: string, input: Record<string, unknown>): Promise<unknown> {
      if (!CHROME_CAPABILITIES.includes(cap)) throw new AppError("not_allowed", `The extension may not call ${cap}.`);
      return call(cap, input);
    },
    /** A bridge operation from the extension. */
    async op(op: string, input: Record<string, unknown>): Promise<unknown> {
      switch (op) {
        case "hello": {
          const all = deps.sessions();
          const active = all.find((x) => x.id === picked) ?? all[all.length - 1] ?? null;
          return {
            version: "1",
            ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
            spaces: all.map((x) => ({ id: x.id, name: x.name, webUrl: x.address })),
            active: active ? active.id : null,
            locked: false,
            signedIn: all.length > 0,
          };
        }
        case "space.select": {
          const id = str(input["id"], 124);
          if (!deps.sessions().some((x) => x.id === id))
            throw new AppError("validation.not_found", "You are not signed in to that Space on this computer.");
          picked = id;
          return { active: id };
        }
        case "artifact.open": {
          // The person's own session mints the single-use code (sites.artifact_open, View level: a non-shared artifact is refused by the Space). The extension then opens the address in a tab; it never touches page cookies.
          const raw = str(input["url"], 2000);
          let id = str(input["artifactId"], 80);
          let s: ChromeSession | undefined;
          if (raw) {
            let u: URL;
            try {
              u = new URL(raw);
            } catch {
              throw new AppError("validation.bad_input", "That is not an address.");
            }
            const m = /^\/a\/(sit_[a-z0-9]+)\/?$/.exec(u.pathname);
            if (!m) throw new AppError("validation.bad_input", "That is not an artifact link.");
            id = m[1]!;
            // the link is for the Space it points at: a link to a Space this person is not signed in to here is not ours to open
            s = deps.sessions().find((x) => {
              try {
                return new URL(x.address).host === u.host;
              } catch {
                return false;
              }
            });
            if (!s) {
              if (deps.sessions().length === 0) throw new AppError("signed_out", SIGNED_OUT);
              throw new AppError("not_this_space", "You are not signed in to that Space on this computer.");
            }
          } else s = session();
          if (!/^sit_[a-z0-9]+$/.test(id)) throw new AppError("validation.bad_input", "Say which artifact.");
          const out = await deps.call(s, "sites.artifact_open", { artifactId: id });
          const url = typeof out?.url === "string" ? out.url : "";
          // the artifact host's one-time code, never an address with a token in it; a Space on this computer uses http://a.localhost:<port>
          if (!/^https:\/\/[^/]+\/x\/[A-Za-z0-9]+$|^http:\/\/a\.localhost(:\d+)?\/x\/[A-Za-z0-9]+$/.test(url))
            throw new AppError("provider.unavailable", "The Space did not give an address to open.");
          return { url, expiresAt: out?.expiresAt ?? null };
        }
        case "artifact.thumb": {
          // A picture the extension took of an artifact the person has open. The Space keeps it only when there is none yet or the artifact changed (sites.artifact_thumb_set, View level).
          const id = str(input["artifactId"], 80);
          const thumb = str(input["thumb"], 60_000);
          if (!/^sit_[a-z0-9]+$/.test(id)) throw new AppError("validation.bad_input", "Say which artifact.");
          if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(thumb))
            throw new AppError("validation.bad_input", "That is not a small picture.");
          const out = await deps.call(session(), "sites.artifact_thumb_set", { artifactId: id, thumb });
          return { set: out?.set === true };
        }
        case "whoami": {
          const w = await call("identity.whoami", {});
          return { person: w?.principal?.id ?? null, name: w?.name ?? "", spaceId: w?.spaceId ?? session().id };
        }
        case "agents.list": {
          const list = [
            ...(await agentsById(typeof input["section"] === "string" ? input["section"] : undefined)).values(),
          ];
          const suggested = list.find((a) => a.assistant) ?? list[0] ?? null;
          return { agents: list, suggested: suggested ? { id: suggested.id, name: suggested.name } : null };
        }
        case "people.list": {
          // who the person may pick to tell or to share with: the people of the Space they can see, and the channels they can see (with the chat each one is). Nothing beyond what their own session may read.
          session();
          const q = str(input["q"], 80).trim().toLowerCase();
          const [ps, cs] = await Promise.all([
            call("access.principals.list", { kind: "person", status: "active", limit: 200 }).catch(() => null),
            call("channels.list", {}).catch(() => null),
          ]);
          const people = (Array.isArray(ps?.principals) ? ps.principals : [])
            .map((p: any) => ({ id: String(p.id), name: String(p.name ?? "") }))
            .filter((p: any) => p.name && (!q || p.name.toLowerCase().includes(q)));
          const channels = (Array.isArray(cs?.channels) ? cs.channels : [])
            .filter((c: any) => !c.archived)
            .map((c: any) => ({
              id: String(c.channelId),
              threadId: String(c.mainThreadId ?? ""),
              name: String(c.name ?? ""),
            }))
            .filter((c: any) => c.threadId && (!q || c.name.toLowerCase().includes(q)));
          return { people, channels, me: await me() };
        }
        case "goals.pick": {
          // the goals the person owns that have a number to reach: a watch can count toward one
          session();
          const out = await call("goals.list", { scope: "mine", open: true }).catch(() => null);
          return {
            goals: (Array.isArray(out?.goals) ? out.goals : [])
              .filter((g: any) => typeof g?.progress?.target === "number")
              .map((g: any) => ({
                id: String(g.id),
                title: String(g.title ?? ""),
                value: g.progress.value ?? null,
                target: g.progress.target,
              })),
          };
        }
        case "ask.page": {
          const r = await chatAsk({
            agentId: input["agentId"],
            text: input["question"],
            page: isObject(input["page"]) ? { url: input["page"]["url"], title: input["page"]["title"] } : null,
          });
          return r;
        }
        case "chat.ask":
          return chatAsk(input);
        case "chat.search":
          return chatSearch(input);
        case "chat.thread":
          return chatThread(input);
        case "chat.main":
          return chatThread({ threadId: await mainChat(str(input["agentId"], 80)) });
        case "goal.brief":
          return goalBrief(input);
        case "records.match":
          return recordsMatch(input);
        case "login.check": {
          // a login a page submitted, compared inside the Vault: the app learns known, changed or new and never a stored password
          session();
          const out = await call("vault.login.check", {
            url: str(input["origin"], 2000),
            username: str(input["username"], 320),
            password: typeof input["password"] === "string" ? input["password"] : "",
          });
          const state = out?.state === "known" || out?.state === "changed" ? out.state : "new";
          return {
            state,
            ...(state === "changed" && out?.itemId ? { itemId: out.itemId, name: str(out.name, 200) } : {}),
          };
        }
        default:
          throw new AppError("not_available", "The Vyre app cannot answer that here.");
      }
    },
  };
}
