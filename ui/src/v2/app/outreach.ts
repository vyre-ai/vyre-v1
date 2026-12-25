// The `app` view's data: the business's own Leads table and what an agent built on it (a pipeline, replies with drafted answers, numbers).
// Rows are plain objects and every value is outside text, set only as text. In the product this is a Records table with views over it (live.ts, GAPS.md).
/** What the server says about a send: `held` is the gate, and nothing went out. */
export interface SendResult { status: "sent" | "queued" | "held" | "suppressed"; note?: string }

export type Step = "Ready" | "Emailed" | "Replied" | "Interested" | "Booked" | "Call held" | "Not now";
export const STEPS: Step[] = ["Ready", "Emailed", "Replied", "Interested", "Booked", "Call held", "Not now"];

export interface Lead {
  id: string;
  clinic: string;
  person: string;
  role: string;
  city: string;
  tz: string;
  step: Step;
  /** minutes since the last touch; null when there has been none */
  touch: number | null;
  email: "Verified" | "Risky" | ""; // "" when the record does not say
  seats: number;
  slot?: string;
  price?: boolean;
  asked?: boolean;
  held?: boolean;
  heldOn?: string;
  why?: { k: "stop" | "spring"; on?: string };
  /** how far it got: 0 emailed, 1 replied, 2 interested, 3 booked */
  peak?: number;
  /** the day the first email went, and which subject */
  sentOn: string;
  ver: "Subject A" | "Subject B" | ""; // "" when the record does not say
  found: string;
  msg?: string;
}

export interface ReplyRow {
  id: string;
  name: string;
  clinic: string;
  role: string;
  email: string;
  /** minutes since */
  t: number;
  kind: "price" | "replied" | "interested" | "notnow" | "booked";
  m: string;
  s: string;
  /** the drafted answer; empty when no answer is drafted */
  d: string;
  dnc?: boolean;
  auto?: string;
}

export interface Mark { at: number; label: string; text: string }
export interface Numbers {
  days: number[];
  dayN: string[];
  total: number;
  marks: { bars: Mark[]; vers: Mark[]; kinds: Mark[] };
  versions: [string, number][];
  kinds: [string, number][];
}

export type DealCol = "demo" | "proposal" | "closing" | "won";
export interface Deal {
  id: string;
  clinic: string;
  person: string;
  plan: "Starter" | "Team" | "Business" | null;
  seats: number;
  col: DealCol;
  /** minutes in this column */
  age: number;
  file: boolean;
  close?: string | null;
  paid?: { amt: number; on: string; txt?: string } | null;
  inv?: { no: string; txt?: string } | null;
  signed?: boolean;
  contract?: boolean;
  /** a lead with this id exists: "Open the lead" */
  lead?: boolean;
}
export interface Gate { req: string[]; strict: boolean; off?: Record<string, boolean> }
export interface FlowNode { id: string; name: string; fixed?: number; say?: string }
export interface FlowDef {
  nodes: FlowNode[];
  edges: [string, string][];
  /** the rule of an edge as a sentence; an object is a word the person can change */
  rules: Record<string, (string | { k: string })[]>;
  options: Record<string, string[]>;
  values: Record<string, string>;
}
export interface CalDay { n: string; d: number; w: number }
export interface Calendar { days: CalDay[]; sent: Record<number, number>; huddles: number[]; today: number }

export interface OutreachData {
  /** only the lead records were read: no deals, flow, calendar, replies, numbers or sending */
  partial?: true;
  /** the agent that works this app, when the product says which; absent: no conversation or agent line is invented */
  agent?: { id: string; name: string };
  deals: Deal[];
  gates: Record<string, Gate>;
  flow: FlowDef;
  calendar: Calendar;
  leads: Lead[];
  replies: ReplyRow[];
  numbers: Numbers;
  /** sent today and the next send, for the Emailed column */
  sentToday: number;
  nextSend: string;
  /** the lead the person has to answer now, if any */
  nowLabel: string;
}

export interface MoveResult { ok: boolean; note?: string }
export type OutreachQueries = {
  "outreach.get": { in: { id: string; now?: number }; out: OutreachData };
  "outreach.move": { in: { id: string; lead: string; to: string; why?: { k: string; on?: string }; slot?: string }; out: MoveResult };
  "outreach.deal": { in: { id: string; deal: string; what: "move" | "fill" | "set" | "all"; to?: string; key?: string; value?: string; reason?: string }; out: MoveResult & { value?: string } };
  "outreach.gate": { in: { id: string; col: string; req?: string[]; strict?: boolean; ask?: string }; out: MoveResult };
  "outreach.flow": { in: { id: string; key: string; value: string }; out: MoveResult };
  "outreach.undo": { in: { id: string; lead: string }; out: MoveResult };
  "outreach.send": { in: { id: string; reply: string; body: string }; out: SendResult };
};
