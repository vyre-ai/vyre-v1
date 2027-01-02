// Phone numbers on the Email and texts page: the company's numbers, find and buy one, and for each who it belongs to, who it rings, opening hours, recording, and giving it up.
// Buying costs money and giving a number up can not be undone, so neither is one press: each says what will happen and waits for a second press.
// A person who may not read the numbers gets "" and the page has no numbers part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";

// The page asks for each of these by its own name. A name with no entry here is answered with nothing on a real server, and the whole part stays hidden.
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });
const named = (...caps: string[]): Record<string, LiveMap> => Object.fromEntries(caps.map((c) => [c, passing(c)]));
export const numberMaps: LiveMaps = {
  get: named("telephony.number.list", "telephony.number.search", "access.principals.list", "access.groups.list", "mail.mailbox.list"),
  act: named("telephony.number.buy", "telephony.number.release", "telephony.number.assign", "telephony.number.set_route", "telephony.number.set_hours", "telephony.number.set_recording"),
};

type Kind = "person" | "agent" | "inbox" | "group";
interface Window { day: number; start: string; end: string }
interface Row {
  id: string; e164: string; title: string; assigneeKind: Kind; assigneeId?: string; capabilities: string[];
  route: { ring: { kind: Kind; id: string }[]; ringSeconds: number; voicemail: boolean; voicemailTranscript: boolean };
  hours: { zone: string; weekly: Window[]; outsideHours: "voicemail" | "ring" | "reject" };
  recording: "off" | "announce" | "ask"; a2p: string; state: "pending" | "active" | "released";
}
interface Found { e164: string; locality?: string; region?: string; capabilities: string[] }
interface Who { key: string; name: string; kind: Kind }

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SECONDS = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120];
const OUTSIDE = [["voicemail", "Take a voicemail"], ["ring", "Ring anyway"], ["reject", "Turn the call away"]] as const;
const RECORDING = [["off", "Off"], ["announce", "Tell the caller, then record"], ["ask", "Ask the caller first"]] as const;
const TEXTING: Record<string, string> = { none: "Texting is not registered", pending: "Texting is waiting for approval", approved: "Texting is approved", rejected: "Texting was turned down" };
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const countries = (): [string, string][] => {
  try {
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const out: [string, string][] = [];
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const key = String.fromCharCode(a, b);
      if (["ZZ", "EU", "UN"].includes(key) || new Intl.Locale(`und-${key}`).region !== key) continue;
      const title = names.of(key);
      if (title) out.push([key, title]);
    }
    return out.sort((x, y) => x[1].localeCompare(y[1]));
  } catch { return [["US", "United States"]]; }
};
const zones = (now: string): string[] => {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  return [...new Set(["UTC", now, ...all])];
};

/** What is wrong with opening hours, or "". */
export function hoursWrong(weekly: Window[]): string {
  for (const w of weekly) {
    if (!TIME.test(w.start) || !TIME.test(w.end)) return "Use 24-hour times such as 09:00.";
    if (w.start >= w.end) return "The end must be after the start.";
  }
  return "";
}

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeNumbers(c: Dyn) {
  const { ask, look, act, redraw, L, pw, btn, inp, nonce } = c;
  let rows: Row[] | null = null, read = false, people: Who[] = [];
  let note = "", busy = false;
  let openId = "", draft: Row | null = null, owner = "", releasing = false;
  let buying: { country: string; area: string; found: Found[] | null; pick: string; title: string; owner: string; key: string } | null = null;

  async function load(): Promise<void> {
    const list = await ask("telephony.number.list", { limit: 100 });
    rows = list?.numbers ?? null;
    read = true;
    if (rows) {
      const [p, a, g, m] = await Promise.all([
        ask("access.principals.list", { kind: "person", status: "active", limit: 100 }),
        ask("access.principals.list", { kind: "agent", status: "active", limit: 100 }),
        ask("access.groups.list", { limit: 100 }),
        ask("mail.mailbox.list", { kind: "shared", scope: "all", limit: 100 }),
      ]);
      const of = (kind: Kind, list: Dyn[] | undefined): Who[] => (list ?? []).map((x) => ({ kind, key: `${kind}:${x.id}`, name: String(x.name ?? x.title ?? x.address ?? kind) }));
      people = [...of("person", p?.principals), ...of("agent", a?.principals), ...of("group", g?.groups), ...of("inbox", m?.mailboxes)];
    }
    redraw();
  }

  const nameOf = (kind: string, id: string | undefined): string => people.find((w) => w.key === `${kind}:${id}`)?.name ?? (kind === "inbox" ? "a shared inbox" : kind === "agent" ? "an agent" : kind === "group" ? "a group" : "a person");

  /** One thing at a time; a refusal says what did not happen and why. Says whether it was done. */
  async function run(failed: string, done: string, go: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    busy = true; note = ""; redraw();
    let ok = false;
    try { const waits = held(await go()); note = waits ?? done; ok = !waits; } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    redraw();
    return ok;
  }

  function open(id: string): void {
    const r = rows?.find((x) => x.id === id);
    openId = r ? id : ""; releasing = false; note = ""; buying = null;
    draft = r ? (structuredClone(r) as Row) : null;
    owner = r?.assigneeId ? `${r.assigneeKind}:${r.assigneeId}` : "";
  }

  /** After a save: read the numbers again and keep the open one open. */
  async function again(ok: boolean): Promise<void> {
    if (!ok) return;
    const said = note;
    await load();
    open(openId);
    note = said;
    redraw();
  }

  const select = (key: string, label: string, value: string, options: readonly (readonly [string, string])[]): string =>
    `<select class="vs-in" data-in="${key}" aria-label="${E(label)}">${options.map(([k, t]) => `<option value="${E(k)}"${k === value ? " selected" : ""}>${E(t)}</option>`).join("")}</select>`;
  const owners = (value: string): readonly (readonly [string, string])[] => [["", "Choose"], ...people.filter((w) => w.kind !== "group").map((w) => [w.key, w.name] as const), ...(value && !people.some((w) => w.key === value) ? [[value, "Who has it now"] as const] : [])];
  const box = (body: string): string => `<div class="vs-d">${body}</div>`;
  const head = (words: string): string => L(`<b>${words}</b>`);

  function editor(r: Row): string {
    const kinds = r.capabilities.includes("sms") ? "Calls and texts" : "Calls";
    let h = L(`${E(r.e164)}. ${kinds}. ${TEXTING[r.a2p] ?? ""}.`, "g");
    h += head("Belongs to") + L(`${select("nm-owner", "Belongs to", owner, owners(owner))} ${pw("Save", "nm-assign", "", "q")}`);
    h += head("Who it rings");
    h += r.route.ring.length ? r.route.ring.map((t, i) => L(`${E(nameOf(t.kind, t.id))} ${pw("Remove", "nm-unring", `data-id="${i}"`, "q")}`)).join("") : L("No one yet.", "g");
    const more = people.filter((w) => w.kind !== "inbox" && !r.route.ring.some((t) => `${t.kind}:${t.id}` === w.key));
    if (more.length) h += L(select("nm-ring", "Add someone to ring", "", [["", "Add someone"], ...more.map((w) => [w.key, w.name] as const)]));
    h += L(`Ring for ${select("nm-seconds", "Ring for", String(r.route.ringSeconds), SECONDS.map((s) => [String(s), `${s} seconds`] as const))}`);
    h += L(`Voicemail: ${pw(r.route.voicemail ? "On" : "Off", "nm-voicemail", `aria-pressed="${r.route.voicemail}"`)}. Written out: ${pw(r.route.voicemailTranscript ? "On" : "Off", "nm-transcript", `aria-pressed="${r.route.voicemailTranscript}"`)}.`);
    h += L(btn("Save who it rings", "nm-route", "", "pri"));
    h += head("Opening hours") + L(`Time zone ${select("nm-zone", "Time zone", r.hours.zone, zones(r.hours.zone).map((z) => [z, z.replaceAll("_", " ")] as const))}`);
    h += r.hours.weekly.map((w, i) => L(`${select(`nm-day-${i}`, "Day", String(w.day), DAYS.map((d, n) => [String(n), d] as const))} ${inp(`nm-from-${i}`, "09:00", w.start)} to ${inp(`nm-to-${i}`, "17:00", w.end)} ${pw("Remove", "nm-unhour", `data-id="${i}"`, "q")}`)).join("");
    if (!r.hours.weekly.length) h += L("Open all the time.", "g");
    h += L(pw("Add opening hours", "nm-addhour", "", "q"));
    h += L(`Outside these hours ${select("nm-outside", "Outside opening hours", r.hours.outsideHours, OUTSIDE)}`);
    h += L(btn("Save hours", "nm-hours", "", "pri"));
    h += head("Recording") + L(`${select("nm-recording", "Recording", r.recording, RECORDING)} ${pw("Save", "nm-rec", "", "q")}`);
    if (releasing) h += box(L(`Give up ${E(r.e164)}?`) + L("Calls and texts to it stop, and someone else may get the number. Old conversations stay. This can not be undone.") + L(`${btn("Give up this number", "nm-releasego", "", "pri")} ${pw("Keep it", "nm-releaseno", "", "q")}`));
    else h += L(pw("Give up this number", "nm-release", "", "q"));
    return box(h);
  }

  function row(r: Row): string {
    const isOpen = r.id === openId;
    const who = r.state === "released" ? "Given up." : `${r.assigneeId ? `Belongs to ${E(nameOf(r.assigneeKind, r.assigneeId))}.` : "Belongs to no one yet."}${r.state === "pending" ? " Still being set up." : ""}`;
    const title = r.title && r.title !== r.e164 ? `${E(r.title)}, ${E(r.e164)}` : E(r.e164);
    return L(`${title}. ${who} ${r.state === "released" ? "" : pw(isOpen ? "Close" : "Change", "nm-open", `data-id="${E(r.id)}"`, "q")}`) + (isOpen && draft ? editor(draft) : "");
  }

  function buy(): string {
    const b = buying!;
    let h = L(`Country ${select("nm-country", "Country", b.country, countries())} Area code ${inp("nm-area", "415", b.area)}`);
    h += L(`${btn(busy ? "Looking" : "Search", "nm-search", "", "pri")} ${pw("Cancel", "nm-buyx", "", "q")}`);
    if (b.found && !b.found.length) h += L("No numbers are free there. Try another area code.", "g");
    h += (b.found ?? []).map((n) => L(`${pw(E(n.e164), "nm-pick", `data-id="${E(n.e164)}" aria-pressed="${b.pick === n.e164}"`, b.pick === n.e164 ? "on" : "q")} ${E([n.locality, n.region].filter(Boolean).join(" "))}`)).join("");
    if (b.pick && !b.key) {
      h += L(`Call it ${inp("nm-title", "Sales line", b.title)}`) + L(`Belongs to ${select("nm-buyowner", "Belongs to", b.owner, owners(b.owner))}`) + L(btn("Review the purchase", "nm-review", "", "pri"));
    }
    if (b.key) h += box(L(`Buy ${E(b.pick)} for ${E(people.find((w) => w.key === b.owner)?.name ?? "them")}?`) + L("Your phone provider bills your account. Vyre is not told the price.") + L(`${btn("Buy this number", "nm-buygo", "", "pri")} ${pw("Not now", "nm-reviewx", "", "q")}`));
    return box(h);
  }

  /** The numbers part of the page, or "" when this person may not see it. */
  function html(): string {
    if (!read) return L("Reading the phone numbers.", "g");
    if (!rows) return "";
    let h = head("Phone numbers");
    h += rows.length ? rows.map(row).join("") : L("No numbers yet.", "g");
    h += buying ? buy() : L(pw("Find a number", "nm-buy"));
    if (note) h += L(E(note));
    return h;
  }

  function search(): void {
    const b = buying!;
    void run("Could not search.", "", async () => {
      const out = await look("telephony.number.search", { country: b.country, ...(b.area.trim() ? { areaCode: b.area.trim() } : {}) });
      if (buying === b) Object.assign(b, { found: out?.available ?? [], pick: "", key: "" });
    });
  }

  /** The second press: only with the review up. */
  function purchase(): void {
    const b = buying;
    if (!b?.key) return;
    const [assigneeKind, assigneeId] = b.owner.split(":");
    let id = "";
    void run("The number was not bought.", "Number bought.", async () => {
      const out = await act("telephony.number.buy", { e164: b.pick, title: b.title.trim(), assigneeKind, assigneeId, idempotencyKey: b.key });
      id = out?.number?.id ?? "";
      return out;
    }).then(async (ok) => {
      if (!ok) return;
      const said = note;
      buying = null;
      await load();
      open(id);
      note = said;
      redraw();
    });
  }

  function release(): void {
    const id = openId;
    if (!releasing || !id) return;
    releasing = false;
    void run("The number was not given up.", "Number given up.", () => act("telephony.number.release", { numberId: id, idempotencyKey: nonce() })).then(async (ok) => {
      if (!ok) return;
      const said = note;
      await load();
      open("");
      note = said;
      redraw();
    });
  }

  /** A press on a thing of this part (data-a starts "nm-", given without it). */
  function press(name: string, id: string): void {
    if (busy) return;
    const d = draft, numberId = openId;
    const save = (failed: string, done: string, cap: string, input: Record<string, unknown>) => void run(failed, done, () => act(cap, { numberId, ...input })).then(again);
    if (name === "open") open(openId === id ? "" : id);
    else if (name === "buy") { open(""); buying = { country: "US", area: "", found: null, pick: "", title: "", owner: "", key: "" }; }
    else if (name === "buyx") { buying = null; note = ""; }
    else if (name === "search" && buying) return search();
    else if (name === "pick" && buying) Object.assign(buying, { pick: id, title: buying.title || id, key: "" });
    else if (name === "review" && buying) {
      if (!buying.title.trim()) note = "Give the number a name first.";
      else if (!buying.owner) note = "Choose who it belongs to first.";
      else Object.assign(buying, { key: nonce() }), (note = "");
    } else if (name === "reviewx" && buying) buying.key = "";
    else if (name === "buygo") return purchase();
    else if (!d) return;
    else if (name === "assign") {
      const [assigneeKind, assigneeId] = owner.split(":");
      if (!assigneeId) note = "Choose who it belongs to first.";
      else return save("Not saved.", "Saved.", "telephony.number.assign", { assigneeKind, assigneeId });
    } else if (name === "unring") d.route.ring.splice(Number(id), 1);
    else if (name === "voicemail") d.route.voicemail = !d.route.voicemail;
    else if (name === "transcript") d.route.voicemailTranscript = !d.route.voicemailTranscript;
    else if (name === "route") return save("Not saved.", "Saved.", "telephony.number.set_route", { route: d.route });
    else if (name === "addhour") d.hours.weekly.push({ day: 1, start: "09:00", end: "17:00" });
    else if (name === "unhour") d.hours.weekly.splice(Number(id), 1);
    else if (name === "hours") {
      note = hoursWrong(d.hours.weekly);
      if (!note) return save("Not saved.", "Saved.", "telephony.number.set_hours", { hours: d.hours });
    } else if (name === "rec") return save("Not saved.", "Saved.", "telephony.number.set_recording", { recording: d.recording });
    else if (name === "release") releasing = true;
    else if (name === "releaseno") releasing = false;
    else if (name === "releasego") return release();
    redraw();
  }

  /** Typed or chosen in a field of this part. */
  function input(key: string, value: string): void {
    const b = buying, d = draft;
    if (key === "nm-area" && b) b.area = value;
    else if (key === "nm-country" && b) Object.assign(b, { country: value, found: null, pick: "", key: "" });
    else if (key === "nm-title" && b) b.title = value;
    else if (key === "nm-buyowner" && b) b.owner = value;
    else if (key === "nm-owner") owner = value;
    else if (!d) return;
    else if (key === "nm-ring") {
      const [kind, id] = value.split(":");
      if (id) { d.route.ring.push({ kind: kind as Kind, id }); redraw(); }
    } else if (key === "nm-seconds") d.route.ringSeconds = Number(value);
    else if (key === "nm-zone") d.hours.zone = value;
    else if (key === "nm-outside") d.hours.outsideHours = value as Row["hours"]["outsideHours"];
    else if (key === "nm-recording") d.recording = value as Row["recording"];
    else {
      const m = /^nm-(day|from|to)-(\d+)$/.exec(key), w = m ? d.hours.weekly[Number(m[2])] : undefined;
      if (!w) return;
      if (m![1] === "day") w.day = Number(value); else if (m![1] === "from") w.start = value.trim(); else w.end = value.trim();
    }
  }

  return { load, html, press, input };
}
