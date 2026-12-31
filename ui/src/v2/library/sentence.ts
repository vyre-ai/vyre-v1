// The Library's counted words: the one sentence with each number a press, and the kinds it does not name.
import { esc } from "../esc.ts";
import { EMAILS_NOTE, IC, KIND, TEMPLATES_NOTE, word } from "./bits.ts";
import type { Counts, KindId, Touched } from "./queries.ts";

const list = (parts: string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** A number that was not read is left out of the sentence, words and all. */
export function countLine(c: Counts, narrow: boolean, open: string | null): string {
  const n = (v: number, k: string): string => `<button class="lb-n${open === k ? " on" : ""}" data-a="kind" data-k="${k}" aria-expanded="${open === k}">${v}</button>`;
  const w = (v: number | null, k: string, one: string, many?: string): string => (v === null ? "" : `${n(v, k)} ${word(v, one, many)}`);
  const places = !narrow && c.places ? ` in ${w(c.places, "files", "place")}` : "";
  const files = c.files === null ? "" : w(c.files, "files", "file") + places;
  const apps = w(c.apps, "apps", "app");
  const held = list(
    [files, w(c.tables, "tables", "table"), w(c.loops, "loops", "automation"), apps && !narrow ? `${apps} your agents built` : apps, narrow ? w(c.keys, "vault", "key") : w(c.keys, "vault", "key or login", "keys and logins"), w(c.calls, "calls", "call")].filter(Boolean),
  );
  const none = "Nothing can be counted here.";
  if (narrow) return `<p class="lb-s">${held ? `${held}.` : none}</p>`;
  const conns = c.conns === null ? null : (c.learned ?? 0) + c.conns;
  const agents = list([c.skills === null ? "" : `follow ${w(c.skills, "skills", "skill")}`, conns === null ? "" : `use ${conns} ${word(conns, "connector")}`].filter(Boolean));
  return `<p class="lb-s">${[held ? `${esc(c.space)} holds ${held}.` : "", agents ? `Its agents ${agents}.` : ""].filter(Boolean).join(" ") || none}</p>`;
}

/** Under the stream: the kinds the sentence does not name, each only if it was read. */
export function alsoHere(c: Counts): string {
  const row = (k: string, ic: string | undefined, v: number | null, one: string, many: string | undefined, i: string): string =>
    v === null ? "" : `<button class="lb-row" data-a="kind" data-k="${k}"><span class="lb-mark">${ic ?? ""}</span><span class="lb-tx"><b>${esc(`${v} ${word(v, one, many)}`)}</b><i>${esc(i)}</i></span><span class="lb-who"></span><span class="lb-age"></span></button>`;
  const rows = [
    row("sessions", IC.folder, c.sessions, "session", undefined, `from Claude Code and Codex, in ${c.folders ?? 0} ${word(c.folders ?? 0, "folder")}`),
    row("templates", IC.loop, c.templates, "automation template", undefined, TEMPLATES_NOTE),
    row("emails", IC.mail, c.emails, "email design", undefined, EMAILS_NOTE),
    row("docs", IC.doc, c.docs, "document or template", "documents and templates", "Filled from a record"),
  ].join("");
  return rows ? `<div class="lb-slot"><span>Also here</span></div><section class="lb-g">${rows}</section>` : "";
}

/** An empty kind: "none yet" only when its list was read. */
export function nothing(id: string, unlisted: KindId[]): string {
  const label = KIND[id]?.label ?? id;
  return `<p class="lb-note">${unlisted.includes(id as KindId) ? `${esc(label)} can not be listed here.` : `No ${esc(label.toLowerCase())} yet.`}</p>`;
}

/** The stream's heading. A list of the latest files is not what was touched today: its own group says what it is. */
export function streamHead(t: Touched): string {
  return t.recent || !t.touched.length ? "" : `<div class="lb-slot"><span>Touched today</span></div>`;
}
