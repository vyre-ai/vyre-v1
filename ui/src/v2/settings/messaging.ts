// The Space settings for email and texts: which service sends email, whether a text needs consent, and whether a new number records calls.
// Everyone reads them; only somebody who may manage the Space rules gets the words that change them.
import type { LiveMaps } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { held } from "./held.ts";
import { refused } from "./refused.ts";

const KEYS = { provider: "mail.provider", consent: "contacts.sms_requires_consent", record: "telephony.recording_default" } as const;
type Name = keyof typeof KEYS;
const SENDER: Record<string, string> = { resend: "Resend", mailgun: "Mailgun", smtp: "your own mail server" };
const RECORD: Record<string, string> = { off: "off", announce: "announced, then recorded", ask: "asked on each call" };

export const messagingMaps: LiveMaps = {
  get: Object.fromEntries(Object.entries(KEYS).map(([n, key]) => [`settings.msg-${n}`, { cap: "settings.get", input: () => ({ key }) }])),
  act: { "settings.msg-set": { cap: "settings.set_space" } },
};

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeMessaging(c: Dyn) {
  const { ask, act, redraw, pw } = c;
  const value: Partial<Record<Name, unknown>> = {};
  let may = false, read = false, busy = false, sure = false, note = "";

  async function load() {
    const names = Object.keys(KEYS) as Name[];
    const [who, ...got] = await Promise.all([ask("settings.whoami"), ...names.map((n) => ask(`settings.msg-${n}`))]);
    names.forEach((n, i) => { value[n] = got[i]?.row?.value; });
    may = Array.isArray(who?.permissions) && who.permissions.includes("policy.manage");
    read = true; redraw();
  }
  async function set(name: Name, v: unknown) {
    if (busy || !may || value[name] === v) return;
    busy = true; sure = false; note = ""; redraw();
    try { note = held(await act("settings.msg-set", { key: KEYS[name], value: v })) ?? ""; } catch (e) { note = refused("It was not changed.", e); }
    busy = false; await load();
  }
  function html(): string {
    const l = (t: string, cls = "") => `<p class="vs-l ${cls}">${t}</p>`;
    if (!read) return l("Reading.", "g");
    const words = (...w: [string, string][]) => (!may ? "" : busy ? "Working." : w.map(([label, a]) => pw(label, a)).join(" "));
    const out: string[] = [];
    const sender = SENDER[String(value.provider)];
    out.push(l(sender ? `Email goes out through ${sender}. ${words(...(["resend", "mailgun"] as const).filter((p) => p !== value.provider).map((p): [string, string] => [`Use ${SENDER[p]}`, `msg-provider-${p}`]))}` : "Who sends email: could not be loaded."));
    out.push(l(typeof value.consent === "boolean" ? `${value.consent ? "A contact must agree to texts before anyone texts them. Answering their text is always allowed." : "Anyone here can text a contact without their consent."} ${words(value.consent ? ["Do not require consent", "msg-consent-off"] : ["Require consent", "msg-consent-on"])}` : "Consent for texts: could not be loaded."));
    if (sure && may && !busy) out.push(l(`Let anyone here text a contact without their consent? ${pw("Yes, do not require it", "msg-consent-offyes")} ${pw("Keep it", "msg-consent-keep")}`));
    const rec = RECORD[String(value.record)];
    out.push(l(rec ? `Recording on new numbers: ${rec}. ${words(...Object.keys(RECORD).filter((r) => r !== value.record).map((r): [string, string] => [r === "off" ? "Turn off" : r === "announce" ? "Announce and record" : "Ask each call", `msg-record-${r}`]))}` : "Call recording: could not be loaded."));
    if (note) out.push(l(note, "g"));
    return out.join("");
  }
  return {
    load, html,
    press(what: string) {
      const [name, v] = what.split("-");
      // turning consent off loosens a sending rule, so it waits for a yes
      if (name === "consent" && (v === "off" || v === "keep")) { sure = v === "off"; redraw(); return; }
      void set(name as Name, name === "consent" ? v === "on" : v);
    },
  };
}
