// The shapes of the "what a project is made of" surface.

/** [title, detail, kind, id]: a press that opens `kind`; without a kind it opens nothing. */
export type PartItem = [string, string, string?, string?];
export interface Part {
  k: string;
  n: number;
  name: string;
  sum: string;
  items: PartItem[];
}
export interface Made {
  lead: string;
  parts: Part[];
  guards: Part[];
}
/** [name, what it is in one sentence, one example from this Space] */
export type KindRow = [string, string, string];
export interface Kinds {
  lead: string;
  parts: KindRow[];
  guards: KindRow[];
}
export interface SetupStep {
  /** The agent whose face shows while it works. */
  ag: string;
  state: 'waiting' | 'working' | 'done';
  text: string;
}
export interface Setup {
  goal: string;
  steps: SetupStep[];
  ready: boolean;
  readyText: string;
}
