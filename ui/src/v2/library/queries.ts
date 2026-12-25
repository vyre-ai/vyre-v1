// Every piece of data the Library reads and every action it takes, as typed names. Every value in an Item is outside text and is only ever set as text.
/** One typed query or action: its input and its answer. */
export interface Q<I, O> {
  in: I;
  out: O;
}

/** What a row is, as the shell opens it: a file, a table, a loop, an app agents built, an app they learned, a key or login, and the kinds the Library draws itself. */
export type ItemKind = "file" | "data" | "running" | "app" | "learn" | "vault" | "skill" | "calls" | "mail" | "sessions" | "template" | "email" | "doc";

/** The groups the Library counts and searches. */
export type KindId = "files" | "tables" | "loops" | "apps" | "learned" | "vault" | "skills" | "calls" | "mail" | "sessions" | "templates" | "emails" | "docs";

export interface Item {
  k: ItemKind;
  id: string;
  name: string;
  where?: string; // the second line: where it lives, what it does
  what?: string; // what happened, in the stream
  who?: string; // a person or agent id
  m: number; // minutes since it was touched
  at?: number; // when it was touched, in ms: a live list gives this and the surface works out m from its clock
  t?: string; // a fixed time to show in place of the age ("Tue 10:00")
  kw?: string; // words that find it and are not shown
  from?: string; // the sender, for mail
  uses?: number; // skills: times used
  cc?: number; // sessions: from Claude Code
  cx?: number; // sessions: from Codex
  runs?: number; // loop templates: times run
  fails?: number;
  exact?: boolean; // a loop or template that follows exact steps
  needs?: string;
  blanks?: string; // documents: what the template fills
  shared?: boolean; // skills: shared with the Space
}

export type Index = Record<KindId, Item[]>;

/** A number is null when it was not read: the Library then says nothing of that kind. */
export interface Counts {
  space: string; // the Space's name
  files: number | null;
  places: number | null;
  tables: number | null;
  loops: number | null;
  apps: number | null;
  learned: number | null;
  keys: number | null;
  skills: number | null;
  conns: number | null;
  calls: number | null;
  sessions: number | null;
  folders: number | null;
  templates: number | null;
  emails: number | null;
  docs: number | null;
}

/** What the team touched today: project, kind, id, name, what happened, who, minutes ago. */
export interface Touch {
  p: string;
  k: ItemKind;
  id: string;
  name: string;
  what: string;
  who: string;
  m: number;
  at?: number; // as in Item
}

export interface Touched {
  projects: Record<string, string>; // project id to its goal's name
  touched: Touch[];
  recent?: true; // only the latest files: not what was touched today
}

type None = Record<string, never>;
/** One list for each kind: `library.items.files`, `library.items.tables`, and so on. A kind the product cannot list yet answers null (left out). */
type ItemQueries = { [K in KindId as `library.items.${K}`]: Q<None, Item[]> };

export type Queries = ItemQueries & {
  "library.files.total": Q<None, number>; // every file the Space holds, when the list above is only the recent ones
  "library.places": Q<None, number>; // the places files live
  "library.conns": Q<None, number>; // connectors in use
  "library.space": Q<None, string>; // the Space's name
  "library.touched": Q<None, Touched>;
  "library.records": Q<None, string[]>; // names of records a document can be filled from
  // actions
  "library.share-skill": Q<{ id: string; on: boolean }, { ok: true }>;
  "library.use-template": Q<{ id: string }, { ok: true }>;
  "library.import-sessions": Q<None, { ok: true }>;
  "library.fill": Q<{ id: string; record: string }, { ok: true }>;
};
export type QueryName = keyof Queries;
