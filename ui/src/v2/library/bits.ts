// What the Library shows with: icons, faces, ages and the kinds it counts. No state.
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";
import type { ItemKind, KindId } from "./queries.ts";

export const P = (d: string, w = 1.6): string =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const IC: Record<string, string> = {
  back: P('<path d="M9.5 4L5.5 8l4 4"/>', 1.8),
  chev: P('<path d="M6.5 4l4 4-4 4"/>', 1.8),
  file: P('<path d="M4.5 2.5h4.6l2.9 2.9v7.1a1 1 0 01-1 1H4.5a1 1 0 01-1-1v-9a1 1 0 011-1z"/><path d="M9 2.7v3h3"/>'),
  table: P('<rect x="2.5" y="3" width="11" height="10" rx="1.8"/><path d="M2.5 6.5h11M6.5 6.5V13"/>'),
  loop: P('<path d="M12.5 8a4.5 4.5 0 01-7.8 3M3.5 8a4.5 4.5 0 017.8-3"/><path d="M11.6 2.6v2.7H8.9M4.4 13.4v-2.7h2.7"/>'),
  app: P('<rect x="2.5" y="2.5" width="11" height="11" rx="3"/><path d="M2.5 6h11"/>'),
  learned: P('<path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2.2a3.5 3.5 0 01-7 0zM8 11.2v2.3"/>'),
  vault: P('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>'),
  skill: P('<path d="M8 2.5l1.4 3.6 3.6 1.4-3.6 1.4L8 12.5 6.6 8.9 3 7.5l3.6-1.4z"/>'),
  call: P('<path d="M4.2 2.8l1.9-.3.9 2.6-1.2 1a7 7 0 003 3l1-1.2 2.6.9-.3 1.9a1.5 1.5 0 01-1.5 1.3A9.6 9.6 0 012.9 4.3 1.5 1.5 0 014.2 2.8z"/>'),
  folder: P('<path d="M2.5 5a1.2 1.2 0 011.2-1.2h2.6l1.4 1.5h4.6A1.2 1.2 0 0113.5 6.5v5.3a1.2 1.2 0 01-1.2 1.2H3.7a1.2 1.2 0 01-1.2-1.2z"/>'),
  mail: P('<rect x="2.5" y="3.5" width="11" height="9" rx="1.8"/><path d="M3 5l5 3.6L13 5"/>'),
  doc: P('<path d="M4.5 2.5h4.6l2.9 2.9v7.1a1 1 0 01-1 1H4.5a1 1 0 01-1-1v-9a1 1 0 011-1z"/><path d="M5.8 8.2h4.4M5.8 10.4h3"/>'),
  tpl: P('<path d="M12.5 8a4.5 4.5 0 01-7.8 3M3.5 8a4.5 4.5 0 017.8-3"/><path d="M8 6.2v3.6M6.2 8h3.6"/>'),
};
export const MARK: Record<ItemKind, string> = {
  file: "file",
  data: "table",
  running: "loop",
  app: "app",
  learn: "learned",
  vault: "vault",
  skill: "skill",
  calls: "call",
  mail: "mail",
  sessions: "folder",
  template: "tpl",
  email: "mail",
  doc: "doc",
};
export const PEOPLE: Record<string, string> = { jordan: "#B0684B", priya: "#5F7F66", sam: "#7D7466" };
export const NAMES: Record<string, string> = { jordan: "Jordan", priya: "Priya", sam: "Sam" };
export const AG: Record<string, string> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
export const D = 1440;

/** The host may supply the shell's shared faces; without them a person is a letter mark and an agent is an empty face. */
export interface FacesApi {
  person?(k: string, o: { size: number }): string;
  face?(k: string, o: { size: number; state: string }): string;
  scan?(el: Element): void;
}
export const faces = (): FacesApi | undefined => (globalThis as { VyFaces?: FacesApi }).VyFaces;
export const face = (k: string, s = 20, state = "awake"): string => {
  const f = faces();
  if (PEOPLE[k]) {
    if (f?.person) return f.person(k, { size: s });
    return `<span class="lb-marble" style="--s:${s}px;--c:${PEOPLE[k]}">${esc(whoName(k, NAMES[k]).slice(0, 1))}</span>`;
  }
  const inner = f?.face ? f.face(k, { size: s, state }) : "";
  return `<span class="vf" data-agent="${esc(k)}" data-size="${s}" data-state="${state}" style="--s:${s}px">${inner}</span>`;
};
export const scan = (el: Element): void => {
  faces()?.scan?.(el);
};

/** Ages, one scale: N min, N h, Yesterday, N d, N w. A thing with no known time has no age. */
export const age = (m: number): string =>
  !Number.isFinite(m) ? "" : m < 1 ? "Now" : m < 60 ? `${Math.round(m)} min` : m < D ? `${Math.round(m / 60)} h` : m < 2 * D ? "Yesterday" : m < 14 * D ? `${Math.floor(m / D)} d` : `${Math.floor(m / (7 * D))} w`;

export interface Kind {
  id: KindId;
  label: string;
}
export const KINDS: Kind[] = [
  { id: "files", label: "Files" },
  { id: "tables", label: "Tables" },
  { id: "loops", label: "Automations" },
  { id: "apps", label: "Apps built" },
  { id: "learned", label: "Apps learned" },
  { id: "vault", label: "Keys and logins" },
  { id: "skills", label: "Skills" },
  { id: "calls", label: "Calls" },
  { id: "mail", label: "Mail" },
  { id: "sessions", label: "Imported sessions" },
  { id: "templates", label: "Automations from templates" },
  { id: "emails", label: "Email designs" },
  { id: "docs", label: "Documents and templates" },
];
export const KIND: Record<string, Kind> = Object.fromEntries(KINDS.map((k) => [k.id, k]));
/** The kinds the Library draws itself. */
export const OWN = new Set<string>(["skills", "sessions", "templates", "docs"]);
/** Numbers that open another screen rather than a list here. */
export const DIRECT: Record<string, { kind: string }> = {
  learned: { kind: "apps" },
};
/** Items with no screen of their own yet: their rows are read, not pressed. */
export const NO_SCREEN = new Set<string>(["calls", "email", "skill", "template", "sessions"]);

/** Automation templates ship with Vyre; nobody in the company made them. */
export const TEMPLATES_NOTE = "Come with Vyre";
export const EMAILS_NOTE = "";

/** Under a template: how its runs went, or what it does while it has never run. */
export function templateLine(t: { where?: string; runs?: number; fails?: number; m: number }): string {
  if (!t.runs) return esc(t.where ?? "");
  return `Ran ${t.runs} times, ${t.fails ?? 0} ${t.fails === 1 ? "failure" : "failures"}, last ${age(t.m)} ago`;
}

/** The word after a number: one table, two tables. */
export const word = (v: number, one: string, many = `${one}s`): string => (v === 1 ? one : many);
