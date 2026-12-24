// @ts-check
// Closes and sleeps the tabs agents opened, by rule and without a model (design part 22). Only a tab the agent opened itself is ever touched; a tab a person opened is not on the list.
// Never closed or slept: a tab the agent is working in, one with something waiting for the person or a Take over or Stopped bar, a pinned one, the one in front in its window,
// one the person moved out of the agent's group (it is theirs from then on), and one with something typed in a form.

import { maskUrl } from "./mask.js";
import { typedInForm } from "./typed.js";

export const CLOSE_AFTER_DONE_MS = 5 * 60_000;
export const SLEEP_AFTER_MS = 10 * 60_000;
export const CLOSE_AFTER_MS = 24 * 60 * 60_000;
/** A tab the person had in front this long ago or less is still being read. */
export const LOOKED_MS = 10 * 60_000;

/**
 * @param {{ ext: any, list: ReturnType<typeof import("./tablist.js").createTabList>, busy: (tab: number) => boolean, why?: (tab: number) => "busy" | "held" | null, grouping: () => boolean, now: () => number }} deps
 */
export function createTidy({ ext, list, busy, why, grouping, now }) {
  /** @param {number} id */
  const look = async (id) => {
    try {
      return await ext.tabs.get(id);
    } catch {
      return null;
    }
  };

  /** A tab that cannot be read counts as typed in: keeping one too long costs less than losing what a person wrote. @param {number} id */
  async function typed(id) {
    try {
      const out = await ext.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: typedInForm });
      return out.some((/** @type {any} */ r) => r.result !== false);
    } catch {
      return true;
    }
  }

  /** When a person last had it in front: what Chrome says, or what a pass saw, whichever is later. @type {Map<number, number>} */
  const seen = new Map();
  /** @param {any} tab */
  const lookedAt = (tab) => {
    if (tab.active) seen.set(tab.id, now());
    return Math.max(typeof tab.lastAccessed === "number" ? tab.lastAccessed : -Infinity, seen.get(tab.id) ?? -Infinity);
  };

  /** May this tab be closed or slept right now? Asked again after the page is read, since a person can come to it meanwhile. @param {any} tab */
  const free = (tab) => {
    if (!tab) return false;
    const looked = lookedAt(tab); // first, so a tab in front is noted whatever else keeps it
    return !busy(tab.id) && !tab.pinned && !tab.active && now() - looked >= LOOKED_MS;
  };

  /** Moved out of the agent's group: the person's from then on. @param {{ agent: string }} row @param {any} tab */
  const theirs = (row, tab) => {
    const group = list.groups.get(row.agent);
    return grouping() && group !== undefined && tab.groupId !== group;
  };

  /** When a tab nothing keeps is closed. @param {import("./tablist.js").Row} row */
  const closesAt = (row) => Math.min(row.used + CLOSE_AFTER_MS, row.doneAt === null ? Infinity : row.doneAt + CLOSE_AFTER_DONE_MS);

  async function one(/** @type {number} */ id) {
    const row = list.opened.get(id);
    if (!row) return;
    const tab = await look(id);
    if (!tab) return list.drop(id);
    if (theirs(row, tab)) return list.drop(id);
    const t = now();
    const close = t >= closesAt(row);
    const sleep = !close && !tab.discarded && t - row.used >= SLEEP_AFTER_MS && typeof ext.tabs.discard === "function";
    const may = free(tab); // also notes that it is in front, on every pass
    if ((!close && !sleep) || !may) return;
    // a sleeping tab has no page left to read, and nothing typed left to lose
    if (!tab.discarded && (await typed(id))) return;
    if (!free(await look(id)) || list.opened.get(id) !== row) return;
    try {
      if (close) {
        await ext.tabs.remove(id);
        list.drop(id);
      } else {
        const slept = await ext.tabs.discard(id);
        if (slept && slept.id !== undefined) list.move(id, slept.id);
      }
    } catch {
      return "refused"; // Chrome would not: the row stays and the next minute tries again
    }
  }

  return {
    /**
     * The agent's tabs, by the rules `sweep` follows; changes nothing. A pinned one stays and says neither why nor when.
     * @param {string} agent
     */
    async list(agent) {
      /** @type {Array<{ id: string, name: string, lastUsedAt: number, stays?: "busy" | "held" | "in_front" | "typed", closesAt?: number }>} */
      const out = [];
      for (const [id, row] of [...list.opened]) {
        if (row.agent !== agent) continue;
        const tab = await look(id);
        if (!tab || theirs(row, tab)) continue;
        const at = { id: String(id), name: String(tab.title || maskUrl(String(tab.url ?? ""))).slice(0, 300), lastUsedAt: row.used };
        let stays = why?.(id) ?? (busy(id) ? "busy" : tab.active ? "in_front" : null);
        if (!stays && !tab.pinned && !tab.discarded && (await typed(id))) stays = "typed";
        out.push(stays ? { ...at, stays } : tab.pinned ? at : { ...at, closesAt: Math.max(closesAt(row), lookedAt(tab) + LOOKED_MS) });
      }
      return out;
    },
    async sweep() {
      for (const id of [...list.opened.keys()]) await one(id);
    },
  };
}
