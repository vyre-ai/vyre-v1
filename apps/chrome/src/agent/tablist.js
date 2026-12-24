// @ts-check
// Which tabs each agent has, kept where the next service worker finds them: Chrome stops the worker after about 30 seconds idle, and a list only in memory left the agent's tabs open for good.
// Kept in the browser's per-session storage (tab ids mean nothing once the browser closes): ids and times only, no address, no title, no page content.

const KEY = "agentTabs";

/** A tab an agent opened itself: the only kind that is ever closed or put to sleep. `used` is the agent's last act in it, `doneAt` when its job ended. @typedef {{ agent: string, used: number, doneAt: number | null }} Row */

/**
 * @param {{ area?: { get(keys: string[]): Promise<Record<string, any>>, set(items: Record<string, any>): Promise<void> } | null, now: () => number }} deps
 */
export function createTabList({ area, now }) {
  /** @type {Map<string, Set<number>>} tabs an agent opened or was given */
  const owned = new Map();
  /** @type {Map<string, Set<number>>} the person's own tabs an agent was asked to work in */
  const borrowed = new Map();
  /** @type {Map<string, number>} the tab each agent is working in */
  const current = new Map();
  /** @type {Map<string, number>} the Chrome tab group of each agent */
  const groups = new Map();
  /** @type {Map<number, Row>} */
  const opened = new Map();
  // nothing is written until what an earlier worker kept has been read, or the write would erase it
  let loaded = !area;
  /** Whether the last write reached storage; the list still holds in memory when it did not. */
  let writing = Promise.resolve(true);

  /** @param {Map<string, Set<number>>} map */
  const pairs = (map) => [...map].flatMap(([agent, tabs]) => [...tabs].map((tab) => [agent, tab]));
  /** @param {Map<string, Set<number>>} map @param {string} agent @param {number} tab */
  const add = (map, agent, tab) => {
    const s = map.get(agent) ?? new Set();
    s.add(tab);
    map.set(agent, s);
  };

  function save() {
    if (!area || !loaded) return writing;
    const record = { owned: pairs(owned), borrowed: pairs(borrowed), current: [...current], groups: [...groups], opened: [...opened] };
    writing = writing.then(() =>
      area.set({ [KEY]: record }).then(
        () => true,
        () => false,
      ),
    );
    return writing;
  }

  return {
    owned,
    borrowed,
    current,
    groups,
    opened,
    save,
    add,
    /** The agent opened this tab itself. @param {string} agent @param {number} tab */
    open(agent, tab) {
      add(owned, agent, tab);
      opened.set(tab, { agent, used: now(), doneAt: null });
      void save();
    },
    /** The agent acted in this tab: the job is on again. @param {number} tab */
    use(tab) {
      const row = opened.get(tab);
      if (!row) return;
      row.used = now();
      row.doneAt = null;
      void save();
    },
    /** The agent's job ended: its tabs close a little later (tidy.js). @param {string} agent */
    done(agent) {
      for (const row of opened.values()) if (row.agent === agent) row.doneAt ??= now();
      void save();
    },
    /** A tab closed, or is not the agent's any more. @param {number} tab */
    drop(tab) {
      for (const s of owned.values()) s.delete(tab);
      for (const s of borrowed.values()) s.delete(tab);
      for (const [agent, t] of current) if (t === tab) current.delete(agent);
      opened.delete(tab);
      void save();
    },
    /** Chrome gave a tab a new id (it does when a tab is put to sleep). @param {number} was @param {number} is */
    move(was, is) {
      if (was === is) return;
      for (const s of [...owned.values(), ...borrowed.values()]) if (s.delete(was)) s.add(is);
      for (const [agent, t] of current) if (t === was) current.set(agent, is);
      const row = opened.get(was);
      if (row) {
        opened.delete(was);
        opened.set(is, row);
      }
      void save();
    },
    /** Take back what an earlier worker kept, for the tabs that are still open. @param {(tab: number) => Promise<boolean>} alive */
    async load(alive) {
      if (!area) return;
      const raw = (await area.get([KEY]))[KEY];
      const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((p) => Array.isArray(p) && p.length === 2) : []);
      const seen = new Map();
      const there = async (/** @type {unknown} */ tab) => {
        if (!Number.isInteger(tab)) return false;
        if (!seen.has(tab)) seen.set(tab, await alive(/** @type {number} */ (tab)));
        return seen.get(tab);
      };
      for (const [agent, tab] of list(raw?.owned)) if (await there(tab)) add(owned, String(agent), tab);
      for (const [agent, tab] of list(raw?.borrowed)) if (await there(tab)) add(borrowed, String(agent), tab);
      for (const [agent, tab] of list(raw?.current)) if ((await there(tab)) && !current.has(agent)) current.set(String(agent), tab);
      for (const [agent, group] of list(raw?.groups)) if (Number.isInteger(group) && !groups.has(agent)) groups.set(String(agent), group);
      for (const [tab, row] of list(raw?.opened))
        if ((await there(tab)) && !opened.has(tab) && typeof row?.agent === "string" && Number.isFinite(row.used))
          opened.set(tab, { agent: row.agent, used: row.used, doneAt: Number.isFinite(row.doneAt) ? row.doneAt : null });
      loaded = true;
      await save();
    },
  };
}
