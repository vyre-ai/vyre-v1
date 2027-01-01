/** What the Compute Manager reads and does. The machines module answers the reads; this page shows and decides no numbers. */
export interface Load {
  cpuPct: number;
  memUsedBytes: number;
  diskFreeBytes: number;
}
export interface Machine {
  machineId: string;
  kind: "space" | "server" | "computer";
  name: string;
  nickname?: string;
  /** This person may rename it. */
  renamable?: boolean;
  ownerId?: string;
  online: boolean;
  /** It takes no new work; what runs there finishes. */
  draining?: boolean;
  /** The most it does at once. */
  limits?: { maxTurns: number };
  restricted: boolean;
  /** This person may sign the computer out, which takes it off the list. */
  removable?: boolean;
  /** Every sign-in this one card stands for, when there is more than one. */
  signIns?: string[];
  lastSeenAt?: number;
  os?: string;
  cores?: number;
  memBytes?: number;
  diskBytes?: number;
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
  /** Both are given only when the viewer may open that chat. */
  threadId?: string;
  title?: string;
  /** The answer waits for a person's yes. */
  waiting?: boolean;
}
export interface One {
  series: Record<Range, Point[]>;
  /** Which agents worked here, the longest first. Missing for a computer only its owner may see. */
  used?: Record<Range, Array<{ agentId: string; minutes: number }>>;
  work: Work[];
}
export interface Alert {
  machineId: string;
  kind: string;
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
  "compute.remove": { in: { deviceId: string }; out: { ok: boolean } };
  "compute.rename": { in: { machineId: string; nickname: string }; out: { ok: boolean } };
  "compute.set": { in: { machineId: string; drain?: boolean; maxTurns?: number }; out: { ok: boolean } };
  "compute.stop": { in: { threadId: string; agentId: string }; out: { ok: boolean } };
}
