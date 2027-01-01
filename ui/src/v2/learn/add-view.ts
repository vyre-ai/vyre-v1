// The markup of adding a connector. Pure: a state in, a string out.
import { problemOf, shortAddress } from "./add-plan.ts";
import type { AddState } from "./add.ts";
import { linkView } from "./link.ts";
import { acts, area, button, field, heading, link, note, plain, text } from "./host.ts";

const SIGN = { oauth: "Signs in with your account", key: "Needs a key", none: "No sign-in" };

/** A server that refused asks for its key here, and why is read first, above the box. */
function setup(s: AddState, typed: (i: number) => string, msg: string): string {
  const p = s.plan!;
  const fields = p.asks.map((a, i) => field(`k${i}`, a.required ? (a.label ?? a.key) : `${a.label ?? a.key} (optional)`, typed(i), { secret: a.secret, ...(a.description ? { hint: a.description } : {}) })).join("");
  const who = s.canAddSpace ? acts(button("x.who", "Only you", { id: "mine", on: s.who === "mine" }), button("x.who", "Everyone here", { id: "space", on: s.who === "space" })) : "";
  return `<h2 class="h2">${text(p.title)}</h2><p class="gist">${text(shortAddress(p))}</p>${s.keyFor && msg ? `<p class="wh" role="status">${text(msg)}</p>` : ""}${p.command ? '<p class="wh dim">This runs a program on the computer that hosts your Space.</p>' : ""}${fields}${p.asks.some((a) => a.secret) ? '<p class="wh dim">Keys are kept in the Vault.</p>' : ""}${who}${acts(button("x.go", s.keyFor ? "Use this key" : "Add", { cls: "pri" }))}${acts(
    s.keyFor ? plain("x.oauth", "It signs in with an account instead") : s.canAddSpace ? "" : plain("x.askadmin", "Ask an admin to add it for the team"), plain("x.other", "Choose another"))}`;
}

function browse(s: AddState): string {
  const rows = (s.entries ?? []).map((e, i) => {
    const sign = e.remote ? SIGN[e.remote.headers.length ? "key" : "oauth"] : SIGN[e.package!.env.length ? "key" : "none"];
    const facts = [sign, e.package && !e.remote ? `Runs with ${e.package.runner}` : "", e.allowed === false ? "Not on your Space's list" : ""].filter(Boolean).join(". ");
    return `<div class="cr"><div><b>${text(e.title || e.name)}</b><span>${text(e.description)}</span><span class="dim">${text(e.name)}. ${text(facts)}.</span></div>${button("x.pick", "Choose", { id: String(i) })}</div>`;
  }).join("");
  const none = s.entries && !s.entries.length ? '<p class="wh dim">Nothing in the catalog matches.</p>' : "";
  return `${field("q", "Search the catalog", s.q)}${acts(button("x.search", "Search"))}${s.offline ? '<p class="wh dim">The catalog cannot be reached, so this is the last copy.</p>' : ""}${rows}${none}`;
}

function found(s: AddState): string {
  const pick = s.drafts.length > 1 ? s.drafts.map((d, i) => `<div class="cr"><div><b>${text(d.name)}</b><span class="dim">${text(problemOf(d))}</span></div>${problemOf(d) ? "" : button("x.choose", "Choose", { id: String(i) })}</div>`).join("") : "";
  const form = s.way === "paste"
    ? `${area("paste", "Paste a server address, a GitHub link, a command or its settings", "")}${acts(button("x.read", "Read it"))}`
    : `<p class="wh">Choose the settings file of another tool that lists MCP servers.</p>${acts(button("x.file", "Choose a file"))}`;
  return form + pick;
}

function done(s: AddState): string {
  const d = s.done!;
  return `<h2 class="h2">${text(d.title)}</h2>${note(d.checked.words)}${d.checked.health === "needs_signin" ? (s.signIn ? link(s.signIn, "Open the sign-in") : acts(button("x.signin", "Sign in", { cls: "pri" }))) : ""}${acts(button("x.other", "Add another"), button("x.close", "Done"))}`;
}

export function addView(s: AddState, typed: (i: number) => string, msg: string): string {
  const ways = acts(...([["browse", "Browse"], ["paste", "Paste"], ["import", "Import"]] as const).map(([v, t]) => button("x.way", t, { id: v, on: s.way === v })));
  const body = s.done ? done(s) : s.link ? linkView(s.link, s) : s.plan ? setup(s, typed, msg) : s.way === "browse" ? browse(s) : found(s);
  return `${heading("Add a skill or connector")}${s.done || s.plan || s.link ? "" : ways}${body}${note(s.plan && s.keyFor && !s.done && !s.link ? "" : msg)}`;
}
