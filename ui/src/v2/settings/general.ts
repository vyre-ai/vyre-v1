// General in Settings (factory shared with settings.ts, like spend): the Space's name, legal name, address, time zone, what a new member starts with, and its details.
// Members read it (spaces.get); changing it needs policy.manage (spaces.update, spaces.timezone.set, spaces.switch_address).
import { deadlineExample, validZone, zoneChoices, zoneCity, zoneMatches, zoneName } from "../../../../lib/zones.ts";
import { skins, system } from "../../tokens/skins.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { chooseSpacePhoto } from "./photo.ts";

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const zoneLabel = (z: string): string => (z === "UTC" || !validZone(z) ? z : `${zoneName(z)}, ${zoneCity(z)}`);
const code = (raw: unknown): string => (text(raw).replace(/\s+/g, "").toLowerCase().match(/.{1,4}/g) ?? []).join(" ");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "8 Apr 2026, 11:16", on this computer's clock. */
function made(at: unknown): string {
  const d = new Date(typeof at === "number" || typeof at === "string" ? at : NaN);
  if (Number.isNaN(d.getTime())) return "Unknown";
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const LOOKS: { id: string; name: string }[] = [system, ...skins];

export function makeGeneral(c: Dyn) {
  const { ask, act, copy, redraw, L, btn, pw, inp } = c;
  let space: Dyn = null, image = "", read = false, may = true;
  /** open: which form is showing. query is what was typed in the zone box, find what was last searched for. undo is the zone before the last change. */
  const f = { open: "", busy: false, note: "", draft: "", query: "", find: "", pick: "", mode: "relay", host: "", undo: "" };

  async function load() {
    const [who, got, pic] = await Promise.all([ask("settings.whoami"), ask("settings.space-owner"), ask("settings.space-image")]);
    image = text(pic?.image).startsWith("data:image/") ? text(pic.image) : "";
    space = got?.space ?? null;
    may = !Array.isArray(who?.permissions) || who.permissions.includes("policy.manage");
    read = true; redraw();
  }
  async function run(failed: string, done: string, go: () => Promise<unknown>, after: () => void = () => {}) {
    if (f.busy) return;
    f.busy = true; f.note = ""; f.undo = ""; redraw();
    try { await go(); f.open = ""; f.note = done; after(); } catch (e) { f.note = `${failed} ${why(e)}`.trim(); }
    f.busy = false; await load();
  }
  const save = (failed: string, done: string, input: Dyn) => run(failed, done, () => act("settings.space-set", input));
  const setZone = (timezone: string, done: string, back = "") => run("The time zone was not changed.", done, () => act("settings.space-zone", { timezone }), () => { f.undo = back; });

  const zoneNow = (): string => text(space.timezone) || "UTC";
  const newZone = (): string => text(space.defaults?.timezone) || "UTC";
  const newLook = (): string => text(space.defaults?.skin) || system.id;
  const address = (): string => {
    const host = text(space.address?.host);
    return space.address?.mode === "device" || /^(localhost|127\.|\[?::1)/.test(host) ? "" : host;
  };

  const link = (words: string, name: string, attrs = "") => pw(words, `gn-${name}`, attrs, "q");
  const change = (words: string, name: string) => (may ? ` ${link(words, name)}` : "");
  const copyW = (which: string) => ` ${link("Copy", "copy", `data-id="${which}"`)}`;
  const yes = (words: string, name: string) => L(`${btn(f.busy ? "Working" : words, `gn-${name}`, "", "pri")} ${link("Cancel", "cancel")}`);
  const choice = (words: string, name: string, id: string, on: boolean) => pw(words, `gn-${name}`, `data-id="${E(id)}" aria-pressed="${on}"`, on ? "on" : "q");

  function zonePicker(): string {
    let h = L(`${inp("gnzone", "City or time zone", f.query)} ${btn("Find", "gn-find")} ${link("Cancel", "cancel")}`);
    if (!f.find) return h;
    const hits = zoneChoices().filter((z) => zoneMatches(z, f.find)).slice(0, 8);
    if (!hits.length) return h + L("No time zone matches that.", "g");
    for (const z of hits) h += L(pw(E(zoneLabel(z.zone)), "gn-zonepick", `data-id="${E(z.zone)}"`));
    return h;
  }

  function pictureRow(): string {
    const face = image ? `<img class="vs-spacepic" src="${E(image)}" alt=""> ` : "";
    const words = image ? "Picture." : "No picture yet, so the first letter shows.";
    return L(`${face}${words}${change(image ? "Change picture" : "Choose a picture", "picture")}${image && may ? ` ${link("Remove", "unpicture")}` : ""}`);
  }

  /** Choose, cut to the middle square and save. Nothing chosen changes nothing and says nothing. */
  function picture() {
    const call = (cap: string, input: unknown) => act(cap === "files.resolve" ? "settings.space-folder" : "settings.space-picture-file", input);
    void (async () => {
      let id: string | null = null;
      try { id = await chooseSpacePhoto({ call }, c.pick, c.shrink); } catch (e) { f.note = `The picture was not changed. ${why(e)}`.trim(); redraw(); return; }
      if (id) await save("The picture was not changed.", "Picture saved.", { logoFileId: id });
    })();
  }

  function nameRows(): string {
    let h = L(`Name: ${E(text(space.name))}.${change("Change name", "name")}`);
    if (f.open === "name") h += L(inp("gnname", "Name", f.draft)) + yes("Save", "name-save");
    const legal = text(space.legalName);
    h += L(`${legal ? `Legal name: ${E(legal)}${legal.endsWith(".") ? "" : "."} Shown on public pages and emails.` : "No legal name yet."}${change("Change legal name", "legal")}`);
    if (f.open === "legal") h += L(inp("gnlegal", "Legal name", f.draft)) + yes("Save", "legal-save");
    return h;
  }

  function addressRows(): string {
    const host = address();
    let h = L(`${host ? `Address: ${E(host)}${copyW("address")}` : "Reached on this computer only."}${space.kind === "team" ? change("Change the address", "address") : ""}`);
    if (f.open === "address") {
      h += L(`${choice("Vyre relay", "mode", "relay", f.mode === "relay")} ${choice("Your own domain", "mode", "own_domain", f.mode === "own_domain")}`);
      if (f.mode === "own_domain") h += L(inp("gnhost", "team.example.com", f.host));
      h += yes("Review", "address-review");
    }
    if (f.open === "address-sure") {
      h += L(f.mode === "own_domain" ? `New address: ${E(f.host)}` : "New address: the Vyre relay.") + L("Devices already signed in keep this Space's key.", "g") + yes("Change it", "address-go");
    }
    return h;
  }

  function zoneRows(): string {
    let h = `<p class="vs-sub">Time zone</p>`;
    h += L(`Time zone: ${E(zoneLabel(zoneNow()))}.${change("Change time zone", "zone")}`);
    h += L("Every shared place reads times in it. People see their own time beside it.", "g");
    if (f.open === "zone") h += zonePicker();
    if (f.open === "zone-sure") {
      const ex = deadlineExample(c.now(), zoneNow(), f.pick);
      h += L(`Check-ins, due times and schedules will read in ${E(zoneLabel(f.pick))}.`)
        + L(`Deadlines already set keep their real moment. Nothing moves. For example, ${E(ex.before)} will read ${E(ex.after)}.`, "g")
        + yes("Change it", "zone-go");
    }
    return h;
  }

  function newRows(): string {
    let h = `<p class="vs-sub">New members</p>`;
    h += L(`New members start on: ${E(zoneLabel(newZone()))}.${change("Change their time zone", "newzone")}`);
    h += L("Where a new member's own clock starts. It does not change what shared places show.", "g");
    if (f.open === "newzone") h += zonePicker();
    const look = newLook(), named = LOOKS.find((s) => s.id === look)?.name ?? "an older look";
    h += L(may ? `Colours for new members: ${LOOKS.map((s) => choice(E(s.name), "skin", s.id, s.id === look)).join(" ")}` : `Colours for new members: ${E(named)}.`);
    return h;
  }

  function detailRows(): string {
    let h = `<p class="vs-sub">Details</p>`;
    h += L(`Space ID: <code class="vs-code">${E(text(space.id))}</code>${copyW("id")}`);
    if (code(space.fingerprint)) {
      h += L(`Key code: <code class="vs-code">${E(code(space.fingerprint))}</code>${copyW("code")}`)
        + L("People who join or sign in by this address check that they see this code.", "g");
    }
    h += L(`Hosted on: ${E(text(space.hostedOn) || "This server")}.`);
    return h + L(`Created: ${E(made(space.createdAt))}`);
  }

  function html(): string {
    if (!read) return L("Reading the settings.", "g");
    if (!space) return L("The settings could not be loaded.") + L(link("Try again", "retry"));
    let h = may ? "" : L("Only an owner or admin can change these.", "g");
    h += pictureRow() + nameRows() + addressRows() + zoneRows() + newRows() + detailRows();
    if (f.note) h += L(`${E(f.note)}${f.undo ? ` ${link("Undo", "undo")}` : ""}`);
    return `<div class="vs-d">${h}</div>`;
  }

  const show = (open: string, draft = "") => { Object.assign(f, { open, draft, query: "", find: "", note: "", undo: "" }); };

  /** A press on a control of this part (the data-a without its "gn-"). */
  function press(name: string, id: string) {
    if (f.busy) return;
    if (name === "retry") { read = false; void load(); }
    else if (name === "copy") {
      const what = id === "address" ? address() : id === "id" ? text(space.id) : code(space.fingerprint);
      void Promise.resolve(copy(what)).then(() => { f.note = "Copied."; }, () => { f.note = "Copying does not work here. Select the words and copy them."; }).then(redraw);
    }
    else if (!may) return;
    else if (name === "cancel") show("");
    else if (name === "picture") { f.note = ""; picture(); }
    else if (name === "unpicture") void save("The picture was not removed.", "Picture removed.", { logoFileId: null });
    else if (name === "name") show("name", text(space.name));
    else if (name === "legal") show("legal", text(space.legalName));
    else if (name === "name-save") {
      const next = f.draft.trim();
      if (!next) f.note = "Type a name.";
      else if (next === text(space.name)) show("");
      else void save("The name was not saved.", "Name saved.", { name: next });
    }
    else if (name === "legal-save") {
      const next = f.draft.trim();
      if (next === text(space.legalName)) show("");
      else void save("The legal name was not saved.", "Legal name saved.", { legalName: next });
    }
    else if (name === "zone" || name === "newzone") show(name);
    else if (name === "find") f.find = f.query.trim();
    else if (name === "zonepick") {
      if (f.open === "newzone") void save("Their time zone was not saved.", "Saved for new members.", { defaults: { timezone: id } });
      else if (id === zoneNow()) show("");
      else { f.pick = id; f.open = "zone-sure"; f.note = ""; }
    }
    else if (name === "zone-go") void setZone(f.pick, "Time zone changed.", text(space.timezone));
    else if (name === "undo" && f.undo) void setZone(f.undo, "Time zone put back.");
    else if (name === "skin" && id !== newLook()) void save("The colours were not saved.", "Saved for new members.", { defaults: { skin: id } });
    else if (name === "address") { show("address"); f.mode = space.address?.mode === "own_domain" ? "own_domain" : "relay"; f.host = f.mode === "own_domain" ? text(space.address?.host) : ""; }
    else if (name === "mode") { f.mode = id === "own_domain" ? "own_domain" : "relay"; f.note = ""; }
    else if (name === "address-review") {
      f.host = f.host.trim().toLowerCase();
      if (f.mode === "own_domain" && !f.host) f.note = "Type your domain.";
      else { f.open = "address-sure"; f.note = ""; }
    }
    else if (name === "address-go") void run("The address was not changed.", "Address changed.", () => act("settings.space-address", f.mode === "own_domain" ? { mode: f.mode, host: f.host } : { mode: f.mode }));
    redraw();
  }

  const input = (key: string, value: string) => {
    if (key === "gnname" || key === "gnlegal") f.draft = value;
    else if (key === "gnzone") f.query = value;
    else if (key === "gnhost") f.host = value;
  };

  return { load, html, press, input };
}
