// What an agent is called, what colour it wears and which voice reads it: each is a press on its own page. Every string from data goes through esc().
import { recipeOf } from "../../../../lib/faces.ts";
import { SPEECH_VOICES } from "../../../../lib/speech.ts";
import { esc } from "../esc.ts";
import { COLOURS } from "../faces/shapes.ts";
import type { Look } from "./profile.ts";
import type { Sheet } from "./model.ts";

/** the colours an agent can be given (lib/faces.ts: every colour but cocoa) */
export const HUES = ["coral", "tangerine", "honey", "peach", "lime", "moss", "mint", "lagoon", "rose", "berry", "stone", "sky"];

export const box = (kind: "name" | "role" | "team" | "rule", value: string, label: string, teams: readonly string[]): string =>
  `<form class="ed1" data-k="${kind}"><input class="nm3" name="v" value="${esc(value)}" aria-label="${esc(label)}" placeholder="${esc(label)}" autocomplete="off" maxlength="${kind === "name" ? 60 : 200}"${kind === "team" ? ' list="team-teams"' : ""}>${kind === "team" ? `<datalist id="team-teams">${teams.map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>` : ""}<div class="acts"><button class="b1" type="submit">Save</button><button class="b2" type="button" data-a="cancel">Cancel</button></div></form>`;

export function nameHtml(w: Sheet["who"], l: Look): string {
  if (!l.manage) return `<span class="nmp" dir="auto" title="${esc(w.name)}">${esc(w.name)}</span>`;
  if (l.editing === "name") return box("name", w.name, "Name", []);
  return `<button class="nmp" dir="auto" title="Change the name" data-a="edit" data-k="name">${esc(w.name)}</button>`;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const word = (k: "colour" | "voice", text: string, l: Look): string => `<button class="w" data-a="edit" data-k="${k}" aria-expanded="${l.editing === k}">${esc(text)}</button>`;

/** The assistant keeps its one fixed mark, and an agent from another program has no voice here. */
export function looksHtml(w: Sheet["who"], l: Look): string {
  if (!l.manage) return "";
  let out = "";
  if (!w.assistant) {
    const worn = recipeOf(w.face).colour;
    out += `<p>Colour ${word("colour", cap(worn), l)}</p>`;
    if (l.editing === "colour")
      out += `<div class="pks co" role="group" aria-label="Colours">${HUES.map((h) => `<button data-a="colour" data-v="${h}" aria-pressed="${h === worn}" title="${cap(h)}" aria-label="${cap(h)}"><i style="background:${COLOURS[h]?.body ?? ""}"></i></button>`).join("")}</div>`;
  }
  if (!w.outside) {
    out += `<p>Voice ${word("voice", SPEECH_VOICES.find((v) => v.id === w.voice)?.name ?? "Automatic", l)}</p>`;
    if (l.editing === "voice")
      out += `<div class="mods" role="group" aria-label="Voices">${[{ id: "", name: "Automatic" }, ...SPEECH_VOICES].map((v) => `<button data-a="voice" data-id="${v.id}" aria-pressed="${v.id === (w.voice ?? "")}">${esc(v.name)}</button>`).join("")}</div>`;
  }
  return out;
}
