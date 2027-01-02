// The Space voice key on the Integrations page: one Talk key for everyone (talk.space.*, owner and admin). The typed key is sent once and never drawn or kept.
import type { Dyn } from "./dyn.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";
import { holdsRole } from "./holds-role.ts";
import { refused } from "./refused.ts";
import { DEFAULT_TALK_PROVIDER, TALK_PROVIDERS, talkProvider } from "../../../../lib/talk.ts";

export const mapsVoiceKey: Maps = {
  get: { "settings.voice-space": { cap: "talk.space.status", input: () => ({}) } },
  act: {
    "settings.voice-space-connect": { cap: "talk.space.connect" },
    "settings.voice-space-configure": { cap: "talk.space.configure" },
    "settings.voice-space-check": { cap: "talk.space.check" },
    "settings.voice-space-remove": { cap: "talk.space.disconnect" },
  },
};

// an admin opening the page asks the provider again when the last answer is older than this
const STALE_MS = 3_600_000;
const HINT: Record<string, string> = {
  deepgram: "Make the key in Deepgram with the Member role or higher.",
  elevenlabs: "Make the key in ElevenLabs with Speech to Text access.",
};

function make(c: Part) {
  let may = false, row: Dyn = null, people: Dyn[] = [];
  let pick = DEFAULT_TALK_PROVIDER, form = false, key = "", busy = "", note = "", sure = false;

  async function load(): Promise<void> {
    may = holdsRole((await c.ask("settings.whoami"))?.roles, "owner", "admin");
    if (!may) { c.redraw(); return; }
    const [at, who] = await Promise.all([c.ask("settings.voice-space"), c.ask("settings.people")]);
    row = at;
    people = Array.isArray(who?.principals) ? who.principals : [];
    c.redraw();
    if (row?.set && row.on && c.now() - Number(row.checkedAt ?? 0) > STALE_MS) await send("Checking.", "The key could not be checked.", "settings.voice-space-check", {});
  }

  async function send(label: string, failed: string, name: string, input: unknown, done = ""): Promise<void> {
    if (busy) return;
    busy = label; note = ""; sure = false; c.redraw();
    try {
      await c.act(name, input);
      row = (await c.ask("settings.voice-space")) ?? row;
      form = false;
      note = done;
    } catch (e) { note = refused(failed, e); }
    busy = ""; c.redraw();
  }

  function connect(): void {
    const value = key.trim();
    if (!value || busy) return;
    key = "";
    void send("Checking.", "The key was not saved.", "settings.voice-space-connect", { provider: pick, fields: [{ key: "api_key", value, secret: true }], idempotencyKey: c.nonce() }, "Saved to this Space's Vault.");
  }

  const id = (v: string) => `data-id="${E(v)}"`;
  const nameOf = (provider: string) => talkProvider(provider)?.name ?? provider;

  function entry(): string {
    const p = talkProvider(pick);
    let h = "";
    if (!row?.set) h += c.L(TALK_PROVIDERS.map((x) => (x.key === pick ? `<b>${E(x.name)}</b>` : c.pw(E(x.name), "spv-pick", id(x.key)))).join(" · "));
    h += c.L(`${E(nameOf(pick))} key ${c.inp("spv-key", "Paste the key", "", "password")}`);
    h += c.L(`${HINT[pick] ?? ""} It goes straight to this Space's Vault and is checked at once.`, "g");
    const cancel = row?.set ? ` ${c.pw("Cancel", "spv-cancel", "", "q")}` : "";
    const get = p ? ` <a class="vs-w" href="${E(p.keyUrl)}" target="_blank" rel="noopener noreferrer">Get a key from ${E(p.name)}</a>` : "";
    return h + c.L(`${c.btn(row?.set ? "Save key" : "Turn on for everyone", "spv-save", "", "pri")}${cancel}${get}`);
  }

  function current(): string {
    const state = !row.on ? "Off for everyone." : row.state === "failing" ? "The key stopped working." : "On for everyone.";
    const by = people.find((p) => p.id === row.setBy)?.name;
    const facts = [
      E(nameOf(String(row.provider))),
      by ? `added by ${E(by)}` : "",
      row.checkedAt ? `checked ${E(c.fmtAt(row.checkedAt))}` : "",
    ].filter(Boolean).join(", ");
    let h = c.L(state) + c.L(facts, "g");
    const own = Number(row.peopleOwnKey ?? 0);
    if (own) h += c.L(`${E(own)} ${own === 1 ? "person uses their" : "people use their"} own key, which wins for them.`, "g");
    if (busy) return h;
    if (sure) return h + c.L(`Remove the key? Talk stops for everyone without their own key. ${c.btn("Remove key", "spv-yes", "", "pri")} ${c.pw("Keep it", "spv-cancel", "", "q")}`);
    if (form) return h + entry();
    const others = TALK_PROVIDERS.filter((p) => p.key !== row.provider).map((p) => (
      (row.keyed ?? []).includes(p.key) ? c.pw(`Use ${E(p.name)}`, "spv-use", id(p.key)) : c.pw(`Add a ${E(p.name)} key`, "spv-add", id(p.key))
    ));
    return h + c.L([
      c.pw(row.on ? "Turn off" : "Turn on", "spv-on"),
      c.pw("Check now", "spv-check"),
      c.pw("Replace key", "spv-add", id(String(row.provider))),
      ...others,
      c.pw("Remove key", "spv-remove", "", "q"),
    ].join(" · "));
  }

  function html(): string {
    if (!may) return "";
    let h = `<p class="vs-sub">Voice key for everyone</p>`;
    if (!row) return h + c.L(`Could not read the voice key. ${c.pw("Try again", "spv-again")}`, "g");
    h += c.L("Talk writes down what people say. One key here works for everyone in this Space.", "g");
    h += row.set ? current() : busy ? "" : entry();
    if (busy) h += c.L(busy, "g");
    if (note) h += c.L(E(note), "g");
    return h;
  }

  function press(name: string, arg: string): void {
    if (busy) return;
    if (name === "again") void load();
    else if (name === "pick") { pick = arg; key = ""; c.redraw(); }
    else if (name === "add") { pick = arg; key = ""; form = true; note = ""; c.redraw(); }
    else if (name === "cancel") { key = ""; form = false; sure = false; c.redraw(); }
    else if (name === "save") connect();
    else if (name === "use") void send("Changing.", "It did not change.", "settings.voice-space-configure", { provider: arg });
    else if (name === "on") void send("Changing.", "It did not change.", "settings.voice-space-configure", { on: !row?.on });
    else if (name === "check") void send("Checking.", "The key could not be checked.", "settings.voice-space-check", {});
    else if (name === "remove") { sure = true; form = false; note = ""; c.redraw(); }
    else if (name === "yes" && sure) void send("Removing.", "The key was not removed.", "settings.voice-space-remove", {});
  }

  function input(field: string, value: string): void {
    if (field === "key") key = value;
  }

  return { load, html, press, input };
}

export const partVoiceKey: OwnDef = { page: "integrations", prefix: "spv", make };
