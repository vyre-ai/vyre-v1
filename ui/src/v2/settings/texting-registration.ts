// The registration US carriers ask for before a business may text: saved as a draft, sent for review only after a yes, and then followed. For whoever manages phone numbers.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Registration {
  id: string; state: "draft" | "submitted" | "in_review" | "approved" | "rejected"; rejectedReason?: string; sampleMessages?: string[]; address?: Record<string, string>; [k: string]: unknown;
}
const FIELDS = [
  ["legalName", "Legal business name"], ["ein", "Tax ID (EIN), nine digits"], ["website", "Website, starting https://"], ["contactName", "Contact name"], ["contactEmail", "Contact email"],
  ["useCase", "What you text people about"], ["optInDescription", "How people agree to be texted (optional)"],
] as const;
const ADDRESS = [["line1", "Street"], ["city", "City"], ["region", "State"], ["postal", "Postal code"], ["country", "Country"]] as const;
const NEEDED = ["legalName", "ein", "website", "contactName", "contactEmail", "useCase", "line1", "sample0"];
const STATE = { draft: "Draft, not sent yet.", submitted: "Sent. Waiting for review.", in_review: "Being reviewed.", approved: "Approved.", rejected: "Turned down." };
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });

export const mapsTextingRegistration: Maps = {
  get: { "textreg.get": passing("telephony.registration.get") },
  act: {
    "textreg.save": { cap: "telephony.registration.save" },
    "textreg.submit": { cap: "telephony.registration.submit" },
    "textreg.refresh": { cap: "telephony.registration.refresh" },
  },
};

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  const b = makeBlock(c, "textreg");
  let may_ = false, loaded = false, failed = false, open = false, dirty = false;
  let reg: Registration | null = null;
  let form: Record<string, string> = {};

  function fill(): void {
    form = {};
    for (const [k] of FIELDS) form[k] = String(reg?.[k] ?? "");
    for (const [k] of ADDRESS) form[k] = reg?.address?.[k] ?? "";
    (reg?.sampleMessages ?? []).forEach((s, i) => { form[`sample${i}`] = s; });
    dirty = false;
  }

  async function read(): Promise<void> {
    may_ = may((await c.ask("settings.whoami").catch(() => null)) as Me | null, "comms.numbers");
    if (may_) {
      const out = await c.ask("textreg.get").catch(() => null);
      failed = !out;
      reg = (out?.registration ?? null) as Registration | null;
      if (!dirty) fill();
      loaded = true;
    }
    c.redraw();
  }

  const value = (k: string): string => (form[k] ?? "").trim();

  function save(): void {
    if (!value("legalName")) return b.say("Give the legal business name first.");
    const input: Record<string, unknown> = {};
    for (const [k] of FIELDS) if (value(k)) input[k] = value(k);
    if (ADDRESS.some(([k]) => k !== "country" && value(k))) input.address = Object.fromEntries(ADDRESS.map(([k]) => [k, value(k) || (k === "country" ? "US" : "")]));
    const samples = [0, 1, 2, 3, 4].map((i) => value(`sample${i}`)).filter(Boolean);
    if (samples.length) input.sampleMessages = samples;
    void b.run("The draft was not saved.", async () => { await c.act("textreg.save", input); dirty = false; return "Draft saved."; }, read);
  }

  function editor(): string {
    const field = (k: string, label: string) => L(`${label}: ${inp(`textreg-${k}`, "", form[k] ?? "")}`);
    const samples = Math.min(5, Math.max(2, (reg?.sampleMessages?.length ?? 0) + 1));
    let out = FIELDS.map(([k, t]) => field(k, t)).join("") + ADDRESS.map(([k, t]) => field(k, t)).join("");
    for (let i = 0; i < samples; i++) out += field(`sample${i}`, `Sample message ${i + 1}`);
    return out + L(btn("Save draft", "textreg-save"));
  }

  return {
    load: read,
    html() {
      if (!may_ || !loaded) return "";
      const head = `<p class="vs-sub">Texting registration</p>`;
      if (failed) return head + L(`The registration could not be read. ${pw("Try again", "textreg-again", "", "q")}`, "g");
      let out = head + L("US carriers ask a business to register before it may text.", "g");
      if (reg) out += L(`${STATE[reg.state] ?? E(reg.state)}${reg.rejectedReason ? ` ${E(reg.rejectedReason)}` : ""}`);
      const editable = !reg || reg.state === "draft" || reg.state === "rejected";
      if (!editable) {
        out += L(`${E(String(reg!.legalName ?? ""))}. ${pw("Check for news", "textreg-refresh", "", "q")}`);
        return out + b.foot();
      }
      if (!open) return out + L(pw(reg ? "Edit the details" : "Start the registration", "textreg-open", "", "q")) + b.foot() + send();
      return out + editor() + send() + b.foot();
    },
    press(name) {
      if (!may_) return;
      if (name === "again") void read();
      else if (name === "open") { open = true; c.redraw(); }
      else if (name === "save") save();
      else if (name === "keep") { b.calm(); c.redraw(); }
      else if (name === "ask") b.ask("send");
      else if (name === "send" && reg?.state === "draft" && !dirty)
        void b.run("It was not sent.", () => c.act("textreg.submit", { registrationId: reg!.id, idempotencyKey: c.nonce() }), read);
      else if (name === "refresh" && reg) void b.run("There was no news to fetch.", () => c.act("textreg.refresh", { registrationId: reg!.id }), read);
    },
    input(key, v) { form[key] = v; dirty = true; b.calm(); },
  };

  function send(): string {
    if (reg?.state !== "draft") return "";
    if (dirty) return L("Save the draft before sending it for review.", "g");
    if (NEEDED.some((k) => !value(k))) return L("To send it for review, fill in everything but the last line about agreeing, and at least one sample message.", "g");
    return L(pw("Send for review", "textreg-ask", "", "q"))
      + b.confirm("send", `Send ${E(value("legalName"))} for review? The saved business and messaging details go to the texting provider, carrier fees may apply, and editing stops while it is reviewed.`, "Send", "send");
  }
}

export const partTextingRegistration: OwnDef = { page: "integrations", prefix: "textreg", make };
