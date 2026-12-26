/** What the Compute Manager reads. The machines module answers all of it; this page shows and counts nothing. */
export interface Load {
  cpuPct: number;
}
export interface Machine {
  machineId: string;
  kind: "space" | "server" | "computer";
  name: string;
  nickname?: string;
  online: boolean;
  restricted: boolean;
  os?: string;
  load?: Load;
}
export interface Point {
  t: number;
  cpuPct?: number;
}
export type Range = "24h" | "7d" | "30d";
export interface Work {
  kind: "turn" | "site" | "automation";
  agentId?: string;
  what: string;
  minutes: number;
}
export interface One {
  series: Record<Range, Point[]>;
  work: Work[];
}
export interface Alert {
  machineId: string;
  title: string;
  detail: string;
  next: string;
}
export interface Who {
  id: string;
  name: string;
}

export interface Queries {
  "compute.list": { in: Record<string, never>; out: Machine[] };
  "compute.one": { in: { machineId: string }; out: One };
  "compute.alerts": { in: Record<string, never>; out: Alert[] };
}
