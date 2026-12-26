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
}
export interface PageAnswer {
  page?: Page;
  mine: boolean;
  draftAt?: number;
  canPublish: boolean;
  zone: string;
}
export interface Meaning {
  sentence: string;
  rule: { kind: "records" | "typed" | "tasks"; type?: string; by?: string };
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
  "dashboard.value": { in: { name: string; from: string; to: string; mine?: boolean }; out: Value };
}
