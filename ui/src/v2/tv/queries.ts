// What tv.show answers. The exact shape is manifests/tv.ts.
export type Kind = "number" | "text" | "clock" | "countdown";

export interface Figure {
  known: boolean;
  value?: number;
  currency?: string;
  was?: number;
  wasName?: string;
  periodName?: string;
  ask?: string;
  why?: string;
  keeper?: string;
}

/** A slide as it is written: what tv.add takes. */
export interface Fields {
  kind: Kind;
  number?: string;
  period?: "today" | "week" | "month" | "quarter" | "year";
  as?: "number" | "bar" | "places";
  goal?: number;
  by?: string;
  title?: string;
  text?: string;
  date?: string;
  colour?: string;
  seconds?: number;
}

export interface Slide extends Fields {
  id: string;
  figure?: Figure;
}

export interface Show {
  slides: Slide[];
  today: string;
  canChange: boolean;
  /** The TVs let in, for whoever manages the company. */
  screens?: string[];
}

export interface Queries {
  "tv.show": Show;
  /** the names of every number there is */
  "numbers.list": string[];
}
