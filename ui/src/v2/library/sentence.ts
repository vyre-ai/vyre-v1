// The Library's counted words: the one sentence with each number a press, and the kinds it does not name.
import { esc } from "../esc.ts";
import { EMAILS_NOTE, IC, TEMPLATES_NOTE, word } from "./bits.ts";
import type { Counts } from "./queries.ts";

export function countLine(c: Counts, narrow: boolean, open: string | null): string {
  const n = (v: number, k: string): string => `<button class="lb-n${open === k ? " on" : ""}" data-a="kind" data-k="${k}">${v}</button>`;
  const w = (v: number, k: string, one: string, many?: string): string => `${n(v, k)} ${word(v, one, many)}`;
  if (narrow) return `<p class="lb-s">${w(c.files, "files", "file")}, ${w(c.tables, "tables", "table")}, ${w(c.loops, "loops", "loop")}, ${w(c.apps, "apps", "app")}, ${w(c.keys, "vault", "key")} and ${w(c.calls, "calls", "call")}.</p>`;
  return `<p class="lb-s">${esc(c.space)} holds ${w(c.files, "files", "file")} in ${w(c.places, "files", "place")}, ${w(c.tables, "tables", "table")}, ${w(c.loops, "loops", "loop")}, ${w(c.apps, "apps", "app")} your agents built, ${w(c.keys, "vault", "key or login", "keys and logins")} and ${w(c.calls, "calls", "call")}. Its agents follow ${w(c.skills, "skills", "skill")} and use ${c.learned + c.conns} ${word(c.learned + c.conns, "connector")}.</p>`;
}

/** Under the stream: the kinds the sentence does not name. */
export function alsoHere(c: Counts): string {
  const row = (k: string, ic: string | undefined, b: string, i: string): string =>
    `<button class="lb-row" data-a="kind" data-k="${k}"><span class="lb-mark">${ic ?? ""}</span><span class="lb-tx"><b>${esc(b)}</b><i>${esc(i)}</i></span><span class="lb-who"></span><span class="lb-age"></span></button>`;
  const rows = [
    row("sessions", IC.folder, `${c.sessions} ${word(c.sessions, "session")}`, `from Claude Code and Codex, in ${c.folders} ${word(c.folders, "folder")}`),
    row("templates", IC.loop, `${c.templates} ${word(c.templates, "loop template")}`, TEMPLATES_NOTE),
    row("emails", IC.mail, `${c.emails} ${word(c.emails, "email design")}`, EMAILS_NOTE),
    row("docs", IC.doc, `${c.docs} ${word(c.docs, "document or template", "documents and templates")}`, "Filled from a record"),
  ];
  return `<div class="lb-slot"><span>Also here</span></div><section class="lb-g">${rows.join("")}</section>`;
}
