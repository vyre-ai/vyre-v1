// What the Ready-made window reads and does (surface contract, BUILD-2.0-SURFACE-LANES.md). The words about a Kit come from the Kit itself.
export interface Offer { title: string; summary: string; words: string[]; first: string; type: string }
export interface KitRow { kitId: string; installed: boolean; offer?: Offer }
export interface Change { kind: string; title: string }

export type Queries = {
  "kits.list": { in: void; out: { kits: KitRow[] } };
  /** What a Kit brings, before it is added. */
  "kits.contents": { in: { kitId: string }; out: { changes: Change[] } };
};

export type Actions = {
  "kits.add": { in: { kitId: string }; out: void };
};
