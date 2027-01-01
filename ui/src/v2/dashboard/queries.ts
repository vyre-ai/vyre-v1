// What the Dashboard asks for and does. It shows what the numbers engine answers and never counts anything itself.
export interface Item {
  name: string;
  /** Where it sits, 0 to 100. */
  x: number;
  y: number;
  /** How large the figure is, in px. */
  size: number;
}
export interface Link {
  from: string;
  to: string;
  verb: string;
}
export interface Page {
  items: Item[];
  links: Link[];
  /** Where each thing of the map was put. */
  places?: Array<{ list: string; x: number; y: number }>;
}
/** One thing the company keeps, as the numbers engine answers it. */
export interface Thing {
  list: string;
  one: string;
  many: string;
  kinds: Array<{ name: string; sentence: string; version: number }>;
  links: Array<{ to: string; via: string }>;
  can: Array<"add" | "change" | "remove">;
}
export interface PageAnswer {
  /** Connected apps this person has already been asked about. */
  answered?: string[];
  page?: Page;
  mine: boolean;
  draftAt?: number;
  canPublish: boolean;
  zone: string;
}
/** Which rows a number counts, as records reads it. */
export type Filter = { and: Filter[] } | { or: Filter[] } | { not: Filter } | { field: string; op: string; value?: unknown };
export interface Meaning {
  sentence: string;
  rule: { kind: "records" | "typed" | "tasks"; type?: string; by?: string; sum?: string; filter?: Filter };
  keeper?: string;
}
export interface NumberInfo {
  name: string;
  version: number;
  meaning?: Meaning;
  suggested?: Meaning & { suggestionId: string; by: string };
}
export interface Value {
  known: boolean;
  value?: number;
  currency?: string;
  sentence?: string;
  asOf?: string;
  ask?: string;
  why?: string;
}
export interface Who {
  id: string;
  name: string;
  kind: string;
}

export interface Queries {
  "dashboard.page": { in: Record<string, never>; out: PageAnswer };
  "dashboard.numbers": { in: Record<string, never>; out: NumberInfo[] };
  "dashboard.things": { in: Record<string, never>; out: Thing[] };
  "dashboard.fields": { in: Record<string, never>; out: Array<{ key: string; fields: string[] }> };
  "dashboard.count": { in: { type: string }; out: { count: number; partial?: boolean } };
  "dashboard.value": { in: { name: string; from: string; to: string; mine?: boolean }; out: Value };
}
