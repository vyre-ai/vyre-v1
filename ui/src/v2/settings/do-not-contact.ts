// The do-not-contact list: who nothing is sent to. Anyone reads it, people who may add records add to it, and an owner or admin takes an address off, with a reason and a yes.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Row { id: string; channel: "email" | "sms" | "call"; address: string; reason: string; addedAt: number }
const WHY: Record<string, string> = {
  bounce_hard: "email bounced", complaint: "marked as spam", unsubscribe: "unsubscribed", stop: "replied STOP", manual: "added by hand", do_not_contact: "asked not to be contacted", import: "from a file",
};
const CHANNEL: Record<string, string> = { email: "email", sms: "texts", call: "calls" };
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });

export const mapsDoNotContact: Maps = {
  get: { "dnc.list": passing("contacts.suppression.list") },
  act: { "dnc.add": { cap: "contacts.suppression.add" }, "dnc.remove": { cap: "contacts.suppression.remove" } },
};

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  const b = makeBlock(c, "dnc");
  let adds = false, removes = false, rows: Row[] | null = null;
  let query = "", entry = "", reason = "";

  async function read(): Promise<void> {
    const me = (await c.ask("settings.whoami").catch(() => null)) as Me | null;
    adds = may(me, "records.create");
    removes = may(me, "records.delete");
    const out = await c.ask("dnc.list", query.trim() ? { query: query.trim(), limit: 50 } : { limit: 50 }).catch(() => null);
    rows = (out?.rows ?? null) as Row[] | null;
    c.redraw();
  }

  function add(): void {
    const all = entry.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
    const mail = all.filter((x) => x.includes("@")), phones = all.filter((x) => !x.includes("@"));
    if (!all.length) return b.say("Type an email address or a phone number first.");
    void b.run("It was not added.", async () => {
      for (const [channel, addresses] of [["email", mail], ["sms", phones]] as const)
        if (addresses.length) await c.act("dnc.add", { channel, addresses, reason: "manual" });
      entry = "";
    }, read);
  }

  function row(r: Row): string {
    const what = `${E(r.address)}, ${CHANNEL[r.channel] ?? E(r.channel)}`;
    let out = L(`${what}. ${WHY[r.reason] ?? E(r.reason)}, ${E(c.fmtAt(r.addedAt))}.${removes ? ` ${pw("Take off", "dnc-ask", b.id(r.id), "q")}` : ""}`);
    out += b.confirm(r.id, `Take ${what} off the list? It can be sent to again. Why: ${inp("dnc-reason", "Reason", reason)}`, "Take off", "off", r.id);
    return out;
  }

  return {
    load: read,
    html() {
      let out = `<p class="vs-sub">Do not contact</p>` + L("Nothing is sent to an address on this list.", "g");
      if (!rows) return out + L(`The list could not be read. ${pw("Try again", "dnc-again", "", "q")}`, "g") + b.foot();
      out += L(`${inp("dnc-query", "Search the list", query)} ${btn("Search", "dnc-again")}`);
      out += rows.length ? rows.map(row).join("") : L(query.trim() ? "Nothing matches." : "The list is empty.", "g");
      if (rows.length === 50) out += L("Showing the first 50. Search to see others.", "g");
      if (adds) out += L(`${inp("dnc-entry", "Email addresses or phone numbers, with commas", entry)} ${btn("Add to the list", "dnc-add")}`);
      return out + b.foot();
    },
    press(name, arg) {
      if (name === "again") void read();
      else if (name === "keep") { b.calm(); c.redraw(); }
      else if (name === "ask" && removes) { reason = ""; b.ask(arg); }
      else if (name === "add" && adds) add();
      else if (name === "off" && removes) {
        if (!reason.trim()) return b.say("Say why first.");
        void b.run("It was not taken off.", () => c.act("dnc.remove", { suppressionId: arg, note: reason.trim() }), read);
      }
    },
    input(key, v) {
      if (key === "query") query = v;
      else if (key === "entry") entry = v;
      else if (key === "reason") reason = v;
    },
  };
}

export const partDoNotContact: OwnDef = { page: "integrations", prefix: "dnc", make };
