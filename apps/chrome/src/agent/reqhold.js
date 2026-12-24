// @ts-check
// Hold the page's own sends while an agent acts, in the person's own Chrome (design: team/v1/DESIGN-agent-request-hold.md). A press the page turns into a POST in script (a framework's listener at the
// root, a restyled control) cannot be told from the press itself, so it is held by what it does on the wire. The DevTools Fetch domain pauses a request before it leaves; the extension answers it with
// continueRequest (the page's own request goes out, once, as built: no replay, so nothing can go twice and an upload is unchanged) or failRequest (the page sees a failed fetch).
//
// The pause is on for as long as an agent drives a tab, until the person touches it or the agent leaves it. A GET, a HEAD and a preflight pass at once. Every other request in one act is one card, approved or refused
// together: "Mira's press on example.com is about to send 3 requests", the others folded in; a request to another host is listed in that card, never as a second one. The card names the method, the host
// and the path, never a query, a header or a body.
import { hrefAct } from "./judge.js";


const PASSES = new Set(["GET", "HEAD", "OPTIONS"]);
const SHOWN = 12;

/**
 * @typedef {{ method: string, host: string, path: string, own: boolean, kind: "send" | "payment" | "delete" }} Row
 * @typedef {{ heldId: string, tabId: number, sealed?: boolean, rows: Map<string, Row>, call: { agent: { id: string, name: string }, space: string }, pageHost: string }} Group
 * @typedef {{ acting: number, on: boolean, passing: number, person: boolean, group: Group | null, call: { agent: { id: string, name: string }, space: string } | null }} State
 * @param {{
 *   cdp: { send(tabId: number, method: string, params?: object): Promise<any>, raw?(tabId: number, method: string, params?: object): Promise<any>, onBeforeDetach?(h: (tabId: number) => Promise<void>): void, onEvent(h: (tabId: number, method: string, params: any) => void): () => void, onDetach?(h: (tabId: number) => void): void },
 *   sessions: { hold(call: any, tabId: number, what: any): string, update(id: string, patch: Record<string, any>): void, dropHeld(id: string): boolean },
 *   now: () => number,
 *   hostOf: (tabId: number) => Promise<string>,
 *   lifeMs: number,
 *   drives: (tabId: number) => boolean,
 *   keep?: { read(): Promise<Record<string, string[]>>, write(v: Record<string, string[]>): Promise<void> },
 *   ticker?: { on(): void, off(): void },
 *   fail: (code: string, message: string) => never,
 * }} deps
 */
export function createRequestHold({ cdp, sessions, now, hostOf, lifeMs, fail, ticker, drives, keep }) {
  /** @type {Map<number, State>} */
  const tabs = new Map();
  // While anything waits for a person, the extension's own scheduler (chrome.alarms, not a page timer) wakes the worker every half minute: a worker that slept would forget what it paused, and an
  // unanswered hold would never be failed at the end of its life. The ticker is on while a card is open and off when none is.
  let ticking = false;
  const tick = () => {
    save();
    const want = groups.size > 0;
    if (want === ticking) return;
    ticking = want;
    if (ticker) (want ? ticker.on : ticker.off)();
  };
  /** @type {Map<string, Group & { expires: number }>} */
  const groups = new (class extends Map {
    /** @param {string} k @param {any} v */
    set(k, v) {
      const r = super.set(k, v);
      tick();
      return r;
    }
    /** @param {string} k */
    delete(k) {
      const r = super.delete(k);
      tick();
      return r;
    }
  })();

  const state = (/** @type {number} */ tabId) => {
    let s = tabs.get(tabId);
    if (!s) {
      s = { acting: 0, on: false, passing: 0, person: false, group: null, call: null };
      tabs.set(tabId, s);
    }
    return s;
  };

  // the pause is answered straight to the debugger: no attach, no rule about which tab an agent may drive, so a request can always be let go or failed
  const raw = (/** @type {number} */ tabId, /** @type {string} */ method, /** @type {object} */ params) => (cdp.raw ? cdp.raw(tabId, method, params) : cdp.send(tabId, method, params));
  /**
   * Every request the browser has paused and nobody has answered yet, by tab. The `requestPaused` handler writes an id here before it awaits anything, so whatever happens next (the worker's own sweep,
   * a detach, a restart that finds the record) knows of it: nothing paused is ever unaccounted for when the debugger lets go (L-3). @type {Map<number, Set<string>>}
   */
  const inflight = new Map();
  const unseen = (/** @type {number} */ tabId, /** @type {string} */ requestId) => {
    inflight.get(tabId)?.delete(requestId);
    save();
  };
  const pass = (/** @type {number} */ tabId, /** @type {string} */ requestId) => (unseen(tabId, requestId), raw(tabId, "Fetch.continueRequest", { requestId }));
  const refuse = (/** @type {number} */ tabId, /** @type {string} */ requestId) => (unseen(tabId, requestId), raw(tabId, "Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }));

  /** @param {Row[]} rows @returns {"send" | "payment" | "delete"} */
  const worst = (rows) => (rows.some((r) => r.kind === "payment") ? "payment" : rows.some((r) => r.kind === "delete") ? "delete" : "send");

  /** The card for a group as it stands: how many, the page it came from, and the folded list. @param {Group} g */
  function cardOf(g) {
    const rows = [...g.rows.values()];
    const n = rows.length;
    const lines = rows.slice(0, SHOWN).map((r) => `${r.method} ${r.host}${r.path}${r.own ? "" : " (another site)"}`);
    if (n > SHOWN) lines.push(`and ${n - SHOWN} more`);
    return {
      kind: worst(rows),
      summary: `${g.call.agent.name}'s press on ${g.pageHost} is about to send ${n} ${n === 1 ? "request" : "requests"}`,
      card: { requests: lines.join("\n") },
      // the same lines as structured rows, for whoever works out the card's fingerprint (lib/chrome-card-digest.ts)
      rows: rows.slice(0, 50).map((r) => ({ method: r.method, host: r.host, path: r.path, other: !r.own })),
    };
  }

  /** @param {number} tabId @param {State} s */
  /** Is any card of this tab still waiting for a person? Then its requests are still paused, and the pause stays on whatever else happens on the tab. @param {number} tabId */
  const pending = (tabId) => [...groups.values()].some((g) => g.tabId === tabId);

  async function disable(tabId, s) {
    // never while a card of this tab waits: taking the pause down releases what it paused
    if (!s.on || pending(tabId)) return;
    s.on = false;
    // a tab that is gone has nothing to disable
    await raw(tabId, "Fetch.disable", {}).catch(() => undefined); // standard-ok: the tab may already be gone; nothing is paused on it then
  }

  /** @param {number} tabId @param {{ requestId: string, request: { url: string, method: string } }} p */
  async function paused(tabId, p) {
    await pausedNow(tabId, p);
    await kept; // the record of what is paused is written before this request is done with
  }

  /** @param {number} tabId @param {{ requestId: string, request: { url: string, method: string } }} p */
  async function pausedNow(tabId, p) {
    const s = tabs.get(tabId);
    const method = String(p.request.method || "GET").toUpperCase();
    sweep();
    // no state for this tab: the worker was restarted while the browser kept the pause on. Whatever comes now is not let through blind, and not held without an owner: it fails (R-2).
    // A read still passes: the page works, only what writes fails.
    if (!s) {
      if (PASSES.has(method)) return void (await pass(tabId, p.requestId).catch(() => undefined)); // standard-ok: a request the page already gave up on has nothing to pass
      // a write fails, and so does anything else still paused here; then the pause comes down, so the person's own writes work again (H-2)
      await failTab(tabId);
      return;
    }
    const open = s.acting > 0 || drives(tabId) || pending(tabId);
    if (!open) {
      await pass(tabId, p.requestId);
      await disable(tabId, s);
      return;
    }
    if (PASSES.has(method) || s.passing > 0 || s.person || !s.call) return void (await pass(tabId, p.requestId));
    let url;
    try {
      url = new URL(p.request.url);
    } catch {
      // an address that does not parse is not one to let through blind: it is held with what can be said of it
      url = new URL("about:blank");
    }
    const pageHost = await hostOf(tabId);
    const act = hrefAct(p.request.url);
    /** @type {Row} */
    const row = {
      method,
      host: url.host || "an unreadable address",
      path: url.pathname,
      own: url.host === pageHost,
      kind: method === "DELETE" || act === "delete" ? "delete" : act === "pay" ? "payment" : "send",
    };
    let g = s.group;
    // a sealed card is final: a request after the seal is a card of its own
    if (!g || !groups.has(g.heldId) || g.sealed) {
      /** @type {Group} */
      const fresh = { heldId: "", tabId, rows: new Map(), call: s.call, pageHost };
      fresh.rows.set(p.requestId, row);
      const view = cardOf(fresh);
      fresh.heldId = sessions.hold(s.call, tabId, {
        kind: view.kind,
        why: "The page is about to send something in script, which cannot be read from here.",
        summary: view.summary,
        card: view.card,
        rows: view.rows,
        selector: null,
        action: { type: "request", tabId },
        onDrop: () => void failAll(fresh.heldId),
      });
      groups.set(fresh.heldId, { ...fresh, expires: now() + lifeMs });
      // the group the card stands for is the one stored: it shares the rows
      s.group = /** @type {Group} */ (groups.get(fresh.heldId));
      return;
    }
    g.rows.set(p.requestId, row);
    save();
    const view = cardOf(g);
    sessions.update(g.heldId, { kind: view.kind, summary: view.summary, card: view.card, rows: view.rows });
  }

  /** The person said no, or the hold ran out: every request the card stood for fails, and the page sees a failed fetch. @param {string} heldId */
  async function failAll(heldId) {
    const g = groups.get(heldId);
    if (!g) return;
    groups.delete(heldId);
    for (const id of g.rows.keys()) await refuse(g.tabId, id).catch(() => undefined); // standard-ok: a request the page already gave up on has nothing to fail
  }

  /** Holds that ran out fail their requests; nothing waits for ever. */
  function sweep() {
    // dropHeld withdraws the card and fails the requests (its onDrop); a card already gone still has its requests failed
    for (const [id, g] of groups) if (now() > g.expires) void (sessions.dropHeld(id) || failAll(id));
  }

  // ---- what is paused survives the worker (R-2). A worker that sleeps or restarts forgets its memory, but the browser keeps the requests paused, and a paused request is SENT if the debugger lets go (checked:
  // detaching releases it). So the ids are kept in the browser's own session storage, and anything the worker finds there when it starts, or before it lets go of a tab, is failed, never released.

  /** @returns {Record<string, string[]>} */
  function snapshot() {
    /** @type {Record<string, string[]>} */
    const out = {};
    for (const [tab, ids] of inflight) if (ids.size > 0) out[String(tab)] = [...ids];
    return out;
  }
  /** The last write of the record: a request is not answered as held until it is on the browser's side. @type {Promise<unknown>} */
  let kept = Promise.resolve();
  /** The record is written only once this worker has read what an earlier one left: writing first would erase it. */
  let recovered = false;
  function save() {
    if (!keep || !recovered) return;
    // a record that cannot be kept means a pause that could not be found again: fail what is paused rather than hold it without a way back
    kept = keep.write(snapshot()).catch(() => void Promise.all([...groups.keys()].map((id) => failAll(id))));
  }
  /** Fail what an earlier worker left paused, in one tab or in all. @param {number | undefined} only */
  async function recover(only) {
    if (!keep) return;
    const saved = await keep.read();
    /** @type {Record<string, string[]>} */
    const rest = {};
    for (const [tab, ids] of Object.entries(saved)) {
      if (only !== undefined && Number(tab) !== only) {
        rest[tab] = ids;
        continue;
      }
      const live = new Set([...groups.values()].filter((g) => g.tabId === Number(tab)).flatMap((g) => [...g.rows.keys()]));
      for (const id of ids) if (!live.has(id)) await refuse(Number(tab), id).catch(() => undefined); // standard-ok: a request the page already gave up on has nothing to fail
      // the pause itself comes down on a tab this worker knows nothing about, so the page's own requests are not caught by a worker that cannot judge them
      if (!tabs.has(Number(tab))) await raw(Number(tab), "Fetch.disable", {}).catch(() => undefined); // standard-ok: the tab may already be gone; nothing is paused on it then
    }
    if (only === undefined) recovered = true;
    // not waited for: a slow storage never holds up letting go of a tab
    void keep.write({ ...rest, ...snapshot() }).catch(() => undefined); // standard-ok: the next save writes it again
  }
  /** Before the extension lets go of a tab: everything paused there fails, the cards are withdrawn, and the pause is taken down, so the debugger's release sends nothing. @param {number} tabId */
  async function failTab(tabId) {
    for (const [id, g] of [...groups]) {
      if (g.tabId !== tabId) continue;
      sessions.dropHeld(id);
      await failAll(id);
    }
    // what is paused and nobody holds (a request paused a moment ago, before its card or its record existed) fails too
    for (const id of [...(inflight.get(tabId) ?? [])]) await refuse(tabId, id).catch(() => undefined); // standard-ok: a request the page already gave up on has nothing to fail
    await recover(tabId);
    const s = tabs.get(tabId);
    if (s) {
      s.group = null;
      await disable(tabId, s);
    } else await raw(tabId, "Fetch.disable", {}).catch(() => undefined); // standard-ok: the tab may already be gone; nothing is paused on it then
  }
  cdp.onBeforeDetach?.(failTab);

  cdp.onEvent((tabId, method, params) => {
    if (method !== "Fetch.requestPaused") return;
    // first of all, before anything is awaited: this request is known, and its id is on its way to the browser's record
    let ids = inflight.get(tabId);
    if (!ids) inflight.set(tabId, (ids = new Set()));
    ids.add(params.requestId);
    save();
    void paused(tabId, params);
  });
  // the debugger let go (the person closed the panel, or pressed Esc): the browser releases what it paused, so the cards for them are withdrawn
  cdp.onDetach?.((tabId) => {
    const s = tabs.get(tabId);
    if (s) {
      s.on = false;
      s.group = null;
    }
    for (const [id, g] of [...groups]) {
      if (g.tabId !== tabId) continue;
      groups.delete(id);
      sessions.dropHeld(id);
    }
  });

  return {
    /** An agent's act starts on this tab: pause its requests. @param {number} tabId @param {{ agent: { id: string, name: string }, space: string }} call */
    async begin(tabId, call) {
      const s = state(tabId);
      s.acting += 1;
      s.call = call;
      s.person = false;
      s.group = null; // a new act is a new card
      if (!s.on) {
        s.on = true;
        try {
          await cdp.send(tabId, "Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
        } catch (e) {
          s.on = false;
          s.acting -= 1;
          fail("error", `This page's requests cannot be watched, so the act was not done (${String(/** @type {any} */ (e)?.message ?? e).slice(0, 80)}).`);
        }
      }
      sweep();
    },
    /** The act's last step ended. The pause stays on for as long as the agent drives the tab (R-1), not for a moment. @param {number} tabId */
    end(tabId) {
      const s = tabs.get(tabId);
      if (!s) return;
      s.acting = Math.max(0, s.acting - 1);
    },
    /** The person touched the page: what follows is theirs, so it passes. @param {number} tabId */
    personTouched(tabId) {
      const s = tabs.get(tabId);
      if (s) s.person = true;
    },
    /** Run something whose own requests have already been approved (a held call released by a yes, or a call that has its own door). @template T @param {number} tabId @param {() => Promise<T>} fn @returns {Promise<T>} */
    async allow(tabId, fn) {
      const s = state(tabId);
      s.passing += 1;
      try {
        return await fn();
      } finally {
        s.passing -= 1;
      }
    },
    /** A yes: every request the card stood for goes out, once, as the page built it. @param {string} heldId */
    async release(heldId) {
      const g = groups.get(heldId);
      if (!g) return { released: 0, gone: 0 };
      groups.delete(heldId);
      let released = 0;
      let gone = 0;
      for (const id of g.rows.keys()) {
        try {
          await pass(g.tabId, id);
          released += 1;
        } catch {
          // the page gave up on it while it waited (its own time ran out): it cannot go out, and the answer says so
          gone += 1;
        }
      }
      return { released, gone };
    },
    /** @param {string} heldId */
    has: (heldId) => groups.has(heldId),
    /** Is this card final? A card that is not sealed may still gain requests. @param {string} heldId */
    isSealed: (heldId) => groups.get(heldId)?.sealed === true,
    /** On worker start: fail what an earlier worker left paused. */
    recover: () => recover(undefined),
    /** The requests a card stands for, as the card lists them: method, host, path, and whether it is another site. @param {string} heldId */
    /** The card is final: a request that comes after this is a new card, never one more row of this. @param {string} heldId */
    seal(heldId) {
      const g = groups.get(heldId);
      if (g) g.sealed = true; // the group stays what it is, pending and counted; only joining it stops
      return g !== undefined;
    },
    rowsOf: (heldId) => [...(groups.get(heldId)?.rows.values() ?? [])].map((r) => ({ method: r.method, host: r.host, path: r.path, other: !r.own })),
    sweep,
  };
}
