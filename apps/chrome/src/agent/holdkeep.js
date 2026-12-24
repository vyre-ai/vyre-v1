// @ts-check
// What the page-send hold has paused in the browser (tab -> request ids), kept in the browser's per-session storage (gone when the browser closes, never synced, never on disk), so a worker that
// restarts can find what the browser still holds paused and fail it (reqhold.js). Ids only: no URL, no body.
const KEY = "vyre.agent.paused";

/**
 * @param {{ get(keys: string[]): Promise<Record<string, any>>, set(items: Record<string, any>): Promise<void> } | undefined | null} area
 */
export function createHoldKeep(area) {
  if (!area) return undefined;
  return {
    /** @returns {Promise<Record<string, string[]>>} */
    async read() {
      const raw = (await area.get([KEY]))[KEY];
      /** @type {Record<string, string[]>} */
      const out = {};
      if (raw && typeof raw === "object") for (const [tab, ids] of Object.entries(raw)) if (Array.isArray(ids)) out[tab] = ids.filter((i) => typeof i === "string");
      return out;
    },
    /** @param {Record<string, string[]>} v */
    async write(v) {
      await area.set({ [KEY]: v });
    },
  };
}
