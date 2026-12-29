// @ts-check
// The side panel's worker half (prototype "Side panel"): the panel page asks, the worker answers from the page (context.js), the person's privacy choice (privacy.js)
// and the Vyre app (bridge). The panel opens from the toolbar icon or Cmd+Shift+L (chrome.sidePanel), one per window, and follows that window's active tab.
//
//   panel.state    Space, agents, the panel's last agent and model, the active tab's page (no screenshot) and whether Vyre is off here (incognito, not a page, never)
//   panel.page     the page chip: title, address, text and a masked screenshot; the Selected chip's text
//   panel.records  records that match the page (records.match), only when the site allows records
//   panel.models   the live models for the person's account (engine.models.list, lane l-livemodels)
//   panel.send     one message: chat.ask with what the chips still carry; the reply streams to the panel's port as "delta"
//   panel.call     one allow-listed capability for the Vyre 2.0 panel (v2.html), as the person
//   panel.search / panel.thread / panel.main / panel.open / panel.space / panel.pick / panel.site
//
// The panel keeps a port named "vyre.panel" open; the worker pushes reply deltas, Selected chip changes and tab switches down it.

import { versionState } from "./version.js";
import { BridgeFailure } from "./protocol.js";
import { pageOf } from "./match.js";

export const PANEL_PORT = "vyre.panel";
const TEXT_SEND_MAX = 20_000;

/** The capabilities the Vyre 2.0 side panel (v2.html) may call through panel.call: the person answering a hold (tasks.act to allow, gate.deny to refuse, only for the tasks of the cards the extension has told the panel it holds). Nothing else is reachable this way. */
const V2_CALLS = new Set(["tasks.act", "gate.deny"]);
/** The calls that answer a hold are limited to the tasks of the cards the last computers.chrome.held listed, and their input is rebuilt with nothing else in it. */
const ANSWERS = new Set(["tasks.act", "gate.deny"]);

/** @param {unknown} v @param {number} max */
const str = (v, max) => String(v ?? "").slice(0, max);

/**
 * What the panel is told when the agent holds something in this Chrome, or lets a hold go: the card as the agent code emitted it (id, kind, why, summary, the agent's name, the requests it stands for as
 * lines of method, host and path), and its withdrawal. The same id again is the same card with more in it. Nothing else of the event passes (no thread, no tab's address, no body).
 * @param {Record<string, any>} e @returns {{ type: "held", card: object } | { type: "held_gone", id: string } | null}
 */
export function heldPush(e) {
  if (!e || typeof e.id !== "string" || e.id === "") return null;
  if (e.event === "held_gone") return { type: "held_gone", id: e.id };
  if (e.event !== "held") return null;
  const lines = typeof e.card?.requests === "string" ? e.card.requests.split("\n").filter((/** @type {string} */ l) => l !== "") : [];
  return {
    type: "held",
    card: {
      event: "held",
      id: e.id,
      kind: str(e.kind, 20),
      why: str(e.why, 300),
      summary: str(e.summary, 300),
      name: str(e.name, 80),
      ...(lines.length ? { card: { requests: lines.slice(0, 50).map((/** @type {string} */ l) => str(l, 400)) } } : {}),
      // what the card is made of, for the fingerprint an Allow carries (lib/chrome-card-digest.ts), and the ids it is decided with, once the agent has asked to send it
      ...(Array.isArray(e.rows) ? { rows: e.rows.slice(0, 50).map((/** @type {any} */ r) => ({ method: str(r?.method, 10), host: str(r?.host, 200), path: str(r?.path, 300), other: r?.other === true })) } : {}),
      ...(typeof e.taskId === "string" && typeof e.holdId === "string" ? { taskId: str(e.taskId, 120), holdId: str(e.holdId, 120) } : {}),
    },
  };
}

/**
 * What a message carries, from what the chips say. Pure: the chips decide, the privacy choice can only take away.
 * @param {{ text: string, page: boolean, shot: boolean, selection: string }} chips
 * @param {{ read: boolean } } may
 * @param {{ url: string, title: string, page: { text: string } | null, shot: { dataUrl: string } | null } | null} ctx
 */
export function outgoing(chips, may, ctx) {
  /** @type {{ text: string, page?: { url: string, title: string, text: string, shot?: string }, selection?: { text: string, url: string } }} */
  const out = { text: str(chips.text, 20_000).trim() };
  if (!may.read || !ctx) return out;
  if (chips.page) {
    out.page = { url: ctx.url, title: ctx.title, text: ctx.page ? str(ctx.page.text, TEXT_SEND_MAX) : "" };
    if (chips.shot && ctx.shot) out.page.shot = ctx.shot.dataUrl;
  }
  if (chips.selection && chips.selection.trim()) out.selection = { text: str(chips.selection, 4000), url: ctx.url };
  return out;
}

/**
 * @param {{
 *   ext: any,
 *   bridge: { op(o: string, i?: any): Promise<any>, invoke(c: string, i?: any): Promise<any>, onPush(h: (m: any) => void): () => void },
 *   store: { get(k: string[]): Promise<Record<string, any>>, set(i: Record<string, any>): Promise<void> },
 *   privacy: ReturnType<typeof import("./privacy.js").createPrivacy>,
 *   context: ReturnType<typeof import("./context.js").createContext>,
 *   views?: Map<number, string>,
 * }} deps
 */
export function createPanel({ ext, bridge, store, privacy, context, views = new Map(), artifacts, link }) {
  /** The cards this Chrome holds, as the agent code told the panel (the held and held_gone pushes), by the extension's own id. They carry taskId and holdId once the agent asked to send. The only tasks and holds the panel may answer are these. */
  /** @type {Map<string, any>} */
  const heldCards = new Map();
  let agentsOpen = false;
  /** @type {Set<any>} */
  const ports = new Set();
  /** @type {Map<number, string>} the last selection seen in each tab */
  const selections = new Map();

  /** @param {any} m @param {number | null} [windowId] */
  function tell(m, windowId = null) {
    if (m && m.type === "held" && m.card && typeof m.card.id === "string") heldCards.set(m.card.id, m.card);
    else if (m && m.type === "held_gone") heldCards.delete(m.id);
    for (const p of ports) {
      if (windowId !== null && p.windowId !== null && p.windowId !== windowId) continue;
      try {
        p.port.postMessage(m);
      } catch {
        ports.delete(p);
      }
    }
  }

  bridge.onPush((m) => {
    if (m && m.type === "chat.delta")
      tell({ type: "delta", threadId: m.threadId, turnId: m.turnId, text: m.text, done: m.done, error: m.error });
    if (m && m.type === "spaces") tell({ type: "spaces", spaces: m.spaces, active: m.active });
  });

  /** The tab a panel works for: the active tab in its window. @param {unknown} windowId */
  async function tabOf(windowId) {
    const q = typeof windowId === "number" ? { active: true, windowId } : { active: true, lastFocusedWindow: true };
    const [tab] = await ext.tabs.query(q);
    if (!tab) return null;
    return tab;
  }

  async function picks() {
    const kept = await store.get(["panelPicks", "activeSpace"]);
    const space = kept["activeSpace"] ?? null;
    const row = (kept["panelPicks"] ?? []).find((/** @type {any} */ r) => r.space === space);
    return { space, agent: row ? row.agent : "", model: row ? row.model : "" };
  }

  /** The version this extension is running, from its own manifest. */
  function ownVersion() {
    try {
      const m = ext.runtime && ext.runtime.getManifest ? ext.runtime.getManifest() : null;
      return m ? m.version_name || m.version : "";
    } catch {
      return "";
    }
  }

  /** @param {any} msg */
  async function handle(msg) {
    switch (msg.type) {
      case "panel.state": {
        const tab = await tabOf(msg.windowId);
        const may = await privacy.of(tab);
        if (may.why === "incognito") return { data: { off: "incognito" } };
        /** @type {any} */
        let hello = null;
        let status = "online";
        try {
          hello = await bridge.op("hello");
        } catch (e) {
          status = e instanceof BridgeFailure && e.code === "no_host" ? "no_host" : "offline";
        }
        if (hello && hello.signedIn === false) status = "signed_out";
        const mismatch = hello ? versionState(hello.appVersion, ownVersion()) : "ok";
        if (mismatch !== "ok" && status === "online")
          status = mismatch === "reload" ? "needs_reload" : "needs_app_update";
        if (hello && Array.isArray(hello.spaces))
          await store
            .set({
              spaces: hello.spaces.map((/** @type {any} */ s) => ({
                id: String(s.id),
                name: String(s.name),
                webUrl: String(s.webUrl ?? ""),
              })),
              activeSpace: typeof hello.active === "string" ? hello.active : null,
            })
            .catch(() => {});
        /** @type {any} */
        let agents = { agents: [], suggested: null };
        if (hello && !hello.locked && status === "online") {
          try {
            agents = await bridge.op("agents.list", { page: may.read ? may.host : null });
          } catch {
            /* the picker shows nobody */
          }
        }
        const pick = await picks();
        const view = tab ? (views.get(tab.windowId) ?? null) : null;
        if (tab) views.delete(tab.windowId);
        return {
          data: {
            off: null,
            status,
            direct: link && link.current() ? { name: link.current().name, address: link.current().address } : null,
            view,
            locked: Boolean(hello && hello.locked),
            spaces: hello ? (hello.spaces ?? []) : [],
            active: hello ? (hello.active ?? null) : null,
            agents: Array.isArray(agents && agents.agents) ? agents.agents : [],
            suggested: agents ? (agents.suggested ?? null) : null,
            pick,
            page: tab
              ? {
                  tabId: tab.id,
                  url: may.read ? String(tab.url || "") : "",
                  title: may.read ? String(tab.title || "") : "",
                  host: may.host,
                  privacy: may,
                }
              : null,
          },
        };
      }
      case "panel.page": {
        const tab = await tabOf(msg.windowId);
        if (!tab) return { data: null };
        const ctx = await context.page(tab, { shot: msg.shot !== false });
        if (ctx.page && ctx.page.selection) selections.set(tab.id, ctx.page.selection);
        return { data: { ...ctx, selection: ctx.privacy.read ? (selections.get(tab.id) ?? "") : "" } };
      }
      case "panel.records": {
        const tab = await tabOf(msg.windowId);
        const may = await privacy.of(tab);
        if (!may.read || !may.records) return { data: { records: [] } };
        const got = await context.read(tab.id);
        try {
          const out = await bridge.op("records.match", {
            url: String(tab.url),
            title: str(tab.title, 300),
            emails: got ? got.emails : [],
            phones: got ? got.phones : [],
          });
          return { data: { records: Array.isArray(out && out.records) ? out.records.slice(0, 5) : [] } };
        } catch {
          return { data: { records: [] } };
        }
      }
      case "panel.models": {
        const out = await bridge.invoke("engine.models.list", msg.threadId ? { threadId: str(msg.threadId, 80) } : {});
        const models = (Array.isArray(out && out.models) ? out.models : []).map((/** @type {any} */ m) => ({
          id: `${m.provider}/${m.model}`,
          provider: String(m.provider),
          model: String(m.model),
          title: String(m.title || m.model),
          driver: String(m.driver || ""),
          allowed: m.allowed !== false,
          reason: m.reason ?? null,
          isDefault: Boolean(m.isDefault),
        }));
        return { data: { models, listed: out && out.listed ? out.listed : null } };
      }
      case "panel.send": {
        const tab = await tabOf(msg.windowId);
        const may = await privacy.of(tab);
        if (may.why === "incognito") throw new BridgeFailure("incognito", "");
        const chips = {
          text: str(msg.text, 20_000),
          page: Boolean(msg.page),
          shot: Boolean(msg.shot),
          selection: str(msg.selection, 4000),
        };
        if (!chips.text.trim()) return { data: { sent: false } };
        // The screenshot is taken again at send time, so what goes is what the page shows now, masked.
        const ctx =
          may.read && (chips.page || chips.selection) && tab
            ? await context.page(tab, { shot: chips.page && chips.shot })
            : null;
        const body = outgoing(chips, may, ctx);
        const pick = await picks();
        const out = await bridge.op("chat.ask", {
          agentId: str(msg.agentId || pick.agent, 80) || null,
          model: str(msg.model || pick.model, 120) || null,
          threadId: msg.threadId ? str(msg.threadId, 80) : null,
          ...(msg.thread === "new" ? { thread: "new" } : {}),
          ...body,
          from: "chrome",
        });
        return {
          data: {
            sent: true,
            threadId: out && out.threadId ? String(out.threadId) : null,
            turnId: out && out.turnId ? String(out.turnId) : null,
            carried: {
              page: Boolean(body.page),
              shot: Boolean(body.page && body.page.shot),
              selection: Boolean(body.selection),
            },
          },
        };
      }
      case "panel.held": {
        return { data: { cards: [...heldCards.values()] } };
      }
      case "panel.brief": {
        // the panel's Overview: one goal as this person sees it, a read-only operation of the Space's own socket (goal.brief), never a capability the extension may call
        return { data: await bridge.op("goal.brief", { goalId: str(msg.goalId, 80) }) };
      }
      case "panel.say": {
        // a message from the panel's composer into a chat, the way the existing panel sends one
        const text = str(msg.text, 20_000).trim();
        if (!text) return { data: { sent: false } };
        return { data: await bridge.op("chat.ask", { threadId: str(msg.threadId, 80), text, from: "chrome" }) };
      }
      case "panel.agents": {
        // "Let my agents use this Chrome": this socket and this Space only, nothing kept. The socket says whether it is open (agents.state), so a restarted worker reads the truth.
        if (typeof msg.open === "boolean") await bridge.op(msg.open ? "agents.open" : "agents.close", {});
        const state = await bridge.op("agents.state", {});
        agentsOpen = Boolean(state && state.open === true);
        return { data: { open: agentsOpen } };
      }
      case "panel.call": {
        const cap = str(msg.cap, 80);
        if (!V2_CALLS.has(cap)) throw new BridgeFailure("not_allowed", "");
        let input = msg.input && typeof msg.input === "object" ? msg.input : {};
        if (ANSWERS.has(cap)) {
          const taskId = str(input.taskId, 80);
          const card = [...heldCards.values()].find((c) => c.taskId === taskId);
          if (!card) throw new BridgeFailure("not_allowed", "");
          if (cap === "tasks.act") {
            // the Space checks the digest against this Chrome's live card; here it must at least be there
            const digest = str(input.digest, 200);
            if (digest === "") throw new BridgeFailure("changed", "It changed. Look again.");
            input = { taskId, action: "approve", digest };
          } else {
            const holdId = str(input.holdId, 80);
            if (holdId === "" || card.holdId !== holdId) throw new BridgeFailure("not_allowed", "");
            input = { holdId, taskId, mode: "drop" };
          }
        }
        return { data: await bridge.invoke(cap, input) };
      }
      case "panel.search": {
        const tab = await tabOf(msg.windowId);
        const page = pageOf(tab && tab.url);
        const may = await privacy.of(tab);
        const out = await bridge.op("chat.search", {
          q: str(msg.q, 200),
          agentId: str(msg.agentId, 80),
          host: may.read && page ? page.host : null,
          limit: 40,
        });
        return { data: { threads: Array.isArray(out && out.threads) ? out.threads : [] } };
      }
      case "panel.main":
        return { data: await bridge.op("chat.main", { agentId: str(msg.agentId, 80) }) };
      case "panel.thread":
        return { data: await bridge.op("chat.thread", { threadId: str(msg.threadId, 80) }) };
      case "panel.openArtifact": {
        const id = str(msg.id, 80);
        const r = await artifacts.open({ id });
        if (!r.handled) {
          // not opened as the person (no app, nothing to mint with): the Space's own link, which the web app opens if it is signed in
          const kept = await store.get(["spaces", "activeSpace"]);
          const sp = (kept["spaces"] ?? []).find((/** @type {any} */ x) => x.id === kept["activeSpace"]);
          const web =
            sp && /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(sp.webUrl)
              ? new URL(sp.webUrl).origin
              : null;
          if (web && /^sit_[a-z0-9]+$/.test(id)) await ext.tabs.create({ url: `${web}/a/${id}` });
        }
        return { data: r };
      }
      case "panel.open": {
        const place = ["chats", "notes", "vault", "watching", "skill", "goal", "record"].includes(msg.place)
          ? msg.place
          : "chats";
        const id = msg.id ? str(msg.id, 80) : null;
        try {
          return { data: await bridge.op("app.open", { place, id }) };
        } catch (e) {
          // No desktop app to open it: the Space's web app, at the same place.
          const kept = await store.get(["spaces", "activeSpace"]);
          const sp = (kept["spaces"] ?? []).find((/** @type {any} */ s) => s.id === kept["activeSpace"]);
          const web =
            sp && /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(sp.webUrl)
              ? new URL(sp.webUrl).origin
              : null;
          if (!web) throw e;
          const path =
            {
              chats: "/chats",
              notes: "/chats/notes",
              vault: "/vault",
              watching: "/automations#screen=watching",
              skill: "/settings/skills",
              goal: "/goals",
              record: "/records",
            }[place] ?? "/";
          await ext.tabs.create({
            url: place === "watching" ? `${web}${path}` : `${web}${path}${id ? `/${encodeURIComponent(id)}` : ""}`,
          });
          return { data: { opened: "web" } };
        }
      }
      case "panel.space": {
        await bridge.op("space.select", { id: str(msg.id, 80) });
        await store.set({ activeSpace: str(msg.id, 80) });
        return { data: { active: str(msg.id, 80) } };
      }
      case "panel.pick": {
        const kept = await store.get(["panelPicks", "activeSpace"]);
        const space = kept["activeSpace"];
        if (typeof space !== "string") return { data: null };
        const rows = (kept["panelPicks"] ?? []).filter((/** @type {any} */ r) => r.space !== space);
        rows.push({ space, agent: str(msg.agent, 80), model: str(msg.model, 120) });
        await store.set({ panelPicks: rows.slice(-50) });
        return { data: { agent: str(msg.agent, 80), model: str(msg.model, 120) } };
      }
      case "panel.site": {
        const tab = await tabOf(msg.windowId);
        const page = pageOf(tab && tab.url);
        if (!page || (tab && tab.incognito)) throw new BridgeFailure("no_page", "");
        /** @type {{ mode?: any, records?: boolean }} */
        const change = {};
        if (msg.mode !== undefined) change.mode = msg.mode;
        if (msg.records !== undefined) change.records = Boolean(msg.records);
        const next = await privacy.set(page.host, change);
        if (next.mode === "never") selections.delete(tab.id);
        tell({ type: "site", host: page.host, privacy: await privacy.of(tab) }, tab.windowId);
        return { data: next };
      }
      default:
        throw new BridgeFailure("not_allowed", String(msg.type));
    }
  }

  return {
    handle,
    tell,
    /** A panel page connected its port. @param {any} port */
    connect(port) {
      const entry = { port, windowId: /** @type {number | null} */ (null) };
      ports.add(entry);
      port.onMessage.addListener((/** @type {any} */ m) => {
        if (m && m.type === "hello" && typeof m.windowId === "number") entry.windowId = m.windowId;
      });
      port.onDisconnect.addListener(() => ports.delete(entry));
    },
    get open() {
      return ports.size;
    },
    /** A content script saw the selection change (select.js). Kept per tab, sent to that window's panel, never for a never-site or incognito. @param {any} tab @param {string} text */
    async selected(tab, text) {
      const may = await privacy.of(tab);
      if (!may.read) return false;
      const t = str(text, 4000).trim();
      if (t) selections.set(tab.id, t);
      else selections.delete(tab.id);
      tell({ type: "selection", tabId: tab.id, text: t }, tab.windowId);
      return true;
    },
    /** Ask from the bubble or the right-click menu: the Selected chip gets the text, and the panel is told to focus its composer. @param {any} tab @param {string} text */
    async ask(tab, text) {
      if (!(await this.selected(tab, text))) return false;
      tell({ type: "ask", tabId: tab.id, text: str(text, 4000).trim() }, tab.windowId);
      return true;
    },
    /** The active tab changed or loaded: the panel refreshes its chips. @param {any} tab */
    tabChanged(tab) {
      if (tab) tell({ type: "tab", tabId: tab.id }, tab.windowId);
    },
    tabClosed(/** @type {number} */ tabId) {
      selections.delete(tabId);
    },
  };
}
