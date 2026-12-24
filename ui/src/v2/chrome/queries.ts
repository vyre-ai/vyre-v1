// Vyre for Chrome, the side panel and the capsule: what they read and what they do. Threads and messages have the room's shape (ui/src/v2/room/queries.ts), narrowed to what a 400 px column draws;
// the Overview and Spent are the goal surface's own "goal.snap" (ui/src/v2/goal/queries.ts), so one data set feeds the desktop and Chrome.
import type { GoalSnap } from "../goal/queries.ts";

export type { GoalSnap };
export type ThreadStatus = "needs" | "active" | "done";

export interface Thread {
  id: string;
  name: string;
  status: ThreadStatus;
  /** one line of state, written by code */
  state: string;
  /** the open question, for a thread that needs you */
  question?: string;
  faces: string[];
  moved: string;
}

export interface Held {
  id: string;
  /** "Send version 3 to 120 dental clinics?" */
  title: string;
  /** "About $3": only when approving spends real money (L59) */
  cost?: string;
  /** the rule that held it, in words */
  rule: string;
  kind: "send" | "publish" | "payment" | "delete" | "script";
  /** the task behind the hold: Allow decides it, Don't send denies it (the person's path; the release capabilities are the agent's) */
  taskId?: string;
  /** the gate hold behind the card (not the extension's id): Don't send denies this one. Both ids appear only once the agent asked to send; until then the card has no buttons */
  holdId?: string;
  /** a fingerprint of the card as shown: Allow carries it back and the Space refuses it if the card changed since */
  digest?: string;
  /** the folded lines of what joined this card (a hold that grows: "3 requests"), one per line */
  requests?: string[];
  count?: number;
}

export interface Msg {
  id: string;
  /** an agent id, or "you" */
  by: string;
  at: string;
  text: string;
  /** a quiet line (a handover, "Moved here from ...") */
  line?: boolean;
}

export interface Side {
  project: { id: string; name: string };
  lead: string;
  faces: string[];
  space: string;
  thread: { id: string; name: string };
  names: Record<string, string>;
  messages: Msg[];
  /** what waits for a person; a card is told apart by its id, and the same id again is the same card updated */
  held: Held[];
  /** an agent is working in this thread */
  live: string | null;
  /** the goal behind the project, for the Overview */
  goalId: string;
}

export type CapsuleMode = "idle" | "working" | "stopped";
export interface Capsule {
  project: { id: string; name: string } | null;
  lead: string;
  leadName: string;
  mode: CapsuleMode;
  line: string;
}

/** Whether this Chrome is open to the person's agents (this socket, this Space, nothing kept) */
export interface AgentsAccess {
  open: boolean;
}

export interface Queries {
  "chrome.side": { in: { project: string; thread?: string }; out: Side };
  "chrome.threads": { in: { project: string }; out: Thread[] };
  "chrome.capsule": { in: { tab: string }; out: Capsule };
  "chrome.agents": { in: Record<string, never>; out: AgentsAccess };
  "goal.snap": { in: { id: string }; out: GoalSnap };
}

export interface Actions {
  "chrome.agents.open": { in: Record<string, never>; out: AgentsAccess };
  "chrome.agents.close": { in: Record<string, never>; out: AgentsAccess };
  "chrome.send": { in: { thread: string; text: string; once?: boolean }; out: { ok: boolean } };
  "chrome.approve": { in: { id: string }; out: { ok: boolean } };
  "chrome.hold": { in: { id: string }; out: { ok: boolean } };
  "chrome.stop": { in: { resume?: boolean }; out: { ok: boolean } };
  "chrome.thread.new": { in: { project: string }; out: { thread: string } };
}
