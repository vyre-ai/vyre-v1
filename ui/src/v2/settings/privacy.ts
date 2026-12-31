// The Space switch "Hide confidential info from AI" (privacy.hide_confidential). One sentence and one word to press in the Space
// section. Everyone sees whether it is on; only somebody who may manage the Space's rules gets the word that changes it.
import type { LiveMaps } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { held } from "./held.ts";
import { refused } from "./refused.ts";

const KEY = "privacy.hide_confidential";
export const privacyMaps: LiveMaps = {
  get: { "settings.hide-now": { cap: "settings.get", input: () => ({ key: KEY }) } },
  act: { "settings.hide-set": { cap: "settings.set_space" }, "settings.hide-lock": { cap: "settings.floor_set" } },
};

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makePrivacy(c: Dyn) {
  const { ask, act, redraw, pw } = c;
  let on: boolean | null = null, locked = false, may = false, read = false;
  let busy = false, note = "";

  async function load() {
    const [who, got] = await Promise.all([ask("settings.whoami"), ask("settings.hide-now")]);
    const row = got?.row;
    locked = row?.floor === true;
    on = typeof row?.value === "boolean" ? row.value || locked : null;
    may = Array.isArray(who?.permissions) && who.permissions.includes("policy.manage");
    read = true; redraw();
  }
  async function send(name: string, input: Record<string, unknown>) {
    busy = true; note = ""; redraw();
    try { note = held(await act(name, input)) ?? ""; } catch (e) { note = refused("It was not changed.", e); }
    busy = false; await load();
  }
  async function set(value: boolean) {
    if (busy || !may || locked) return;
    await send("settings.hide-set", { key: KEY, value });
  }
  /** The floor false is "anything goes", which is how a lock is taken off. */
  async function lock(value: boolean) {
    if (busy || !may || locked === value) return;
    await send("settings.hide-lock", { key: KEY, floor: value });
  }
  function line(): string {
    if (!read) return "Reading.";
    if (on === null) return "Hide confidential info from AI: could not be loaded.";
    const state = `Hide confidential info from AI: ${on ? "on" : "off"}.`;
    const means = on ? "Passwords Vyre recognises in a chat are hidden from the AI." : "A password typed in a chat is shown to the AI as written.";
    const change = locked ? `It is locked on. No chat can turn it off. ${may ? (busy ? "Working." : pw("Unlock", "pv-unlock")) : ""}`.trim()
      : !may ? (on ? "A person in a chat can turn it off there. An admin can change it for everyone." : "An admin can change it.")
      : busy ? "Working." : on ? `A person in a chat can turn it off there. ${pw("Turn off", "pv-off")} ${pw("Lock it on", "pv-lock")}` : pw("Turn on", "pv-on");
    return `${state} ${means} ${change}${note ? ` ${note}` : ""}`;
  }
  return { load, line, press(name: string) { if (name === "on") void set(true); else if (name === "off") void set(false); else if (name === "lock") void lock(true); else if (name === "unlock") void lock(false); } };
}
