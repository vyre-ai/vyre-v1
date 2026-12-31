// Your profile in this Space: name, handle, title, pronouns, contact with verification, time zone, working hours and choosing or removing your photo.
// All of it is your own settings (profile.*), read and written through the data door. Copying from another Space is not here: a part has no connection to another Space.
import { deviceZone, validZone } from "../../../../lib/zones.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";
import { chooseProfilePhoto } from "./photo.ts";

export const mapsProfile: Maps = {
  get: {
    "profile.settings": { cap: "settings.list", input: () => ({ scope: "person" }) },
    "profile.who": { cap: "identity.whoami", input: () => ({}) },
    "profile.roles": { cap: "access.roles.list", input: () => ({ limit: 500 }) },
    "profile.spaces": { cap: "spaces.mine", input: () => ({}) },
    "profile.contact": { cap: "settings.contact.status", input: () => ({}) },
    "profile.tree": { cap: "files.tree", input: () => ({}) },
  },
  act: {
    "profile.set": { cap: "settings.set" },
    "profile.photo-file": { cap: "files.create" },
    "profile.verify-start": { cap: "settings.contact.verify_start" },
    "profile.verify-confirm": { cap: "settings.contact.verify_confirm" },
  },
};

type Channel = "email" | "phone";
interface Hours { days: number[]; from: string; to: string }
interface Contact { email?: string; phone?: string }
interface Status { verified: boolean; canVerify: boolean }
interface Field { label: string; key: string; hint: string; max?: number }

const FIELDS: Record<string, Field> = {
  name: { label: "Name", key: "profile.display_name", hint: "Your name" },
  handle: { label: "Handle", key: "profile.handle", hint: "Letters, numbers, dots and dashes" },
  title: { label: "Title", key: "profile.title", hint: "Your title" },
  pronouns: { label: "Pronouns", key: "profile.pronouns", hint: "In your own words", max: 40 },
  email: { label: "Email", key: "profile.contact", hint: "Your email" },
  phone: { label: "Phone", key: "profile.contact", hint: "Your phone number" },
  publicphone: { label: "Phone teammates see", key: "profile.public_phone", hint: "Shown to teammates", max: 32 },
  zone: { label: "Time zone", key: "profile.timezone", hint: "Area/City" },
  hours: { label: "Working hours", key: "profile.working_hours", hint: "" },
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CLOCK = /^[0-2][0-9]:[0-5][0-9]$/;
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const text = (v: unknown): string => (typeof v === "string" ? v : "");

const hoursWords = (h: Hours | null): string =>
  !h || h.days.length === 0 ? "No set hours" : `${[...h.days].sort((a, b) => a - b).map((d) => DAYS[d] ?? "").join(", ")}, ${h.from} to ${h.to}`;

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  let values: Map<string, unknown> | null = null, read = false;
  let name = "", line: string[] = [];
  let status: Partial<Record<Channel, Status>> | null = null;
  const f = {
    edit: "", draft: "", days: new Set<number>(), from: "", to: "", busy: false, note: "",
    removed: "", channel: "" as Channel | "", code: "",
  };

  const get = (key: string): string => text(values?.get(key));
  const contact = (): Contact => (values?.get("profile.contact") ?? {}) as Contact;
  const hours = (): Hours | null => (values?.get("profile.working_hours") ?? null) as Hours | null;
  const shown = (id: string): string =>
    id === "email" || id === "phone" ? text(contact()[id]) : id === "hours" ? hoursWords(hours()) : get(FIELDS[id]!.key);

  async function load(): Promise<void> {
    const [list, who, roles, spaces, st] = await Promise.all([
      c.ask("profile.settings"), c.ask("profile.who"), c.ask("profile.roles"), c.ask("profile.spaces"), c.ask("profile.contact"),
    ]);
    values = Array.isArray(list?.rows) ? new Map(list.rows.map((r: { key: string; value: unknown }) => [r.key, r.value])) : null;
    status = st ?? null;
    name = get("profile.display_name") || text(who?.name);
    const personal = spaces?.spaces?.find((s: { active?: boolean }) => s.active)?.kind === "personal";
    const mine: string[] = personal ? [] : (who?.roles ?? []).map((id: string) => text(roles?.roles?.find((r: { id: string }) => r.id === id)?.name)).filter(Boolean);
    line = [get("profile.handle") ? `@${get("profile.handle")}` : "", mine.join(", "), get("profile.title")].filter(Boolean);
    read = true;
    c.redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why, and what was typed stays. */
  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; c.redraw();
    try { await go(); } catch (e) { f.note = why(e) || failed; }
    f.busy = false;
    await load();
  }

  const put = (key: string, value: unknown): Promise<unknown> => c.act("profile.set", { key, value });

  function open(id: string): void {
    const h = hours();
    Object.assign(f, { edit: id, note: "", channel: "", code: "", removed: "", draft: id === "hours" ? "" : shown(id), days: new Set(h?.days ?? []), from: h?.from ?? "09:00", to: h?.to ?? "17:00" });
  }

  /** The value to write for the open field, or a sentence saying what is wrong with it. */
  function value(id: string): { v: unknown } | { bad: string } {
    const v = f.draft.trim();
    if (id === "hours") {
      const from = f.from.trim(), to = f.to.trim();
      if (!CLOCK.test(from) || !CLOCK.test(to)) return { bad: "Write times like 09:00." };
      return { v: { days: [...f.days].sort((a, b) => a - b), from, to } };
    }
    if (id === "handle" && !/^([a-z0-9_.-]{2,32})?$/.test(v)) return { bad: "Use 2 to 32 small letters, numbers, dots and dashes." };
    if (id === "zone" && !validZone(v)) return { bad: "That is not a time zone. Write it like Area/City." };
    if (v.length > (FIELDS[id]!.max ?? Infinity)) return { bad: `Keep it to ${FIELDS[id]!.max} characters.` };
    if (id !== "email" && id !== "phone") return { v };
    const next: Contact = { ...contact() };
    if (v) next[id] = v; else delete next[id];
    return { v: next };
  }

  function save(): void {
    const id = f.edit;
    if (!FIELDS[id]) return;
    const next = value(id);
    if ("bad" in next) { f.note = next.bad; return; }
    const field = FIELDS[id]!;
    void run("That did not save.", async () => { await put(field.key, next.v); f.edit = ""; });
  }

  const start = (channel: Channel): void => void run("The code could not be sent. Try again.", async () => {
    f.edit = ""; f.code = "";
    const r = await c.act("profile.verify-start", { channel });
    f.channel = r?.verified ? "" : channel;
  });

  function confirm(): void {
    const channel = f.channel, code = f.code.trim();
    if (!channel) return;
    if (code.length < 4) { f.note = "Type the code first."; return; }
    void run("That did not work. Try again.", async () => {
      await c.act("profile.verify-confirm", { channel, code });
      f.channel = ""; f.code = "";
    });
  }

  function form(id: string): string {
    let h = "";
    if (id === "hours") {
      h += L(DAYS.map((d, n) => pw(d, "prof-day", `data-id="${n}" aria-pressed="${f.days.has(n)}"`, f.days.has(n) ? "on" : "q")).join(" "));
      h += L(`From ${inp("prof-from", "09:00", f.from)} to ${inp("prof-to", "17:00", f.to)}`);
    } else {
      const device = id === "zone" ? ` ${pw("Use this device's", "prof-device", "", "q")}` : "";
      h += L(`${inp("prof-value", FIELDS[id]!.hint, f.draft)}${device}`);
    }
    return `<div class="vs-d">${h}${L(`${btn("Save", "prof-save", "", "pri")} ${pw("Cancel", "prof-cancel", "", "q")}`)}</div>`;
  }

  function codeBox(channel: Channel): string {
    const sent = channel === "email" ? "We sent a 6-digit code to that address." : "We texted a 6-digit code to that number.";
    return `<div class="vs-d">${L(sent, "g")}${L(`${inp("prof-code", "6-digit code", f.code)} ${btn("Verify", "prof-confirm", "", "pri")} ${pw("Send again", "prof-verify", `data-id="${channel}"`, "q")} ${pw("Cancel", "prof-cancel", "", "q")}`)}</div>`;
  }

  function row(id: string): string {
    const v = shown(id);
    let extra = "";
    if (id === "email" || id === "phone") {
      const s = status?.[id];
      if (v && s) extra = s.verified ? " Verified." : ` Not verified.${s.canVerify ? ` ${pw("Verify", "prof-verify", `data-id="${id}"`)}` : ""}`;
    }
    const head = L(`${FIELDS[id]!.label}: ${v ? E(v) : "Not set"}.${extra} ${pw("Change", "prof-edit", `data-id="${id}"`, "q")}`);
    return head + (f.edit === id ? form(id) : "") + (f.channel && f.channel === id ? codeBox(f.channel) : "");
  }

  function photo(): string {
    if (values?.get("profile.photo")) return L(`Photo: added. ${pw("Change", "prof-photo")} ${pw("Remove", "prof-unphoto", "", "q")}`);
    return L(`Photo: none. ${pw("Choose a photo", "prof-photo")}${f.removed ? ` Removed. ${pw("Undo", "prof-undo")}` : ""}`);
  }

  function html(): string {
    if (!read) return L("Reading your profile.", "g");
    if (!values) return L(`Your profile could not be read. ${pw("Try again", "prof-again")}`, "g");
    const head = (name ? L(`<b>${E(name)}</b>`) : "") + (line.length ? L(E(line.join(" · ")), "g") : "");
    const note = f.busy ? L("Saving.", "g") : f.note ? L(E(f.note), "g") : "";
    return head + photo() + Object.keys(FIELDS).map(row).join("") + note;
  }

  function press(what: string, id: string): void {
    if (what === "edit" && FIELDS[id]) open(id);
    else if (what === "cancel") Object.assign(f, { edit: "", channel: "", code: "", note: "" });
    else if (what === "save") save();
    else if (what === "day") { const n = Number(id); if (f.days.has(n)) f.days.delete(n); else f.days.add(n); }
    else if (what === "device") f.draft = deviceZone();
    else if (what === "verify" && (id === "email" || id === "phone")) start(id);
    else if (what === "confirm") confirm();
    else if (what === "again") { read = false; void load(); }
    else if (what === "photo") {
      const call = (cap: string, input: unknown) => (cap === "files.tree" ? c.ask("profile.tree") : c.act("profile.photo-file", input));
      void run("The photo was not changed.", async () => { const id = await chooseProfilePhoto({ call }, undefined, c.nonce); if (id) await put("profile.photo", id); });
    }
    else if (what === "unphoto") {
      const was = get("profile.photo");
      void run("The photo was not removed.", async () => { await put("profile.photo", null); f.removed = was; });
    } else if (what === "undo" && f.removed) {
      const was = f.removed;
      void run("The photo was not put back.", async () => { await put("profile.photo", was); f.removed = ""; });
    }
    c.redraw();
  }

  return {
    load,
    html,
    press,
    input(key, v) {
      if (key === "value") f.draft = v;
      else if (key === "from") f.from = v;
      else if (key === "to") f.to = v;
      else if (key === "code") f.code = v;
    },
  };
}

export const partProfile: OwnDef = { page: "profile", prefix: "prof", make };
