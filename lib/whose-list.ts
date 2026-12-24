// On whose list does a task wait, and who may take it off without asking. One answer for the Gate's conditions (host/src/daemon/authority-whens.ts) and for the tasks module.
interface Seat {
  kind?: unknown;
  id?: unknown;
}
export interface ListedTask {
  kind?: unknown;
  state?: unknown;
  createdBy?: unknown;
  assigned?: unknown;
  reviewer?: unknown;
  approver?: unknown;
}

/** Whoever the task waits for now: its reviewer in review, its approver while it waits for approval, else the one it is assigned to. */
export function seatOf(t: ListedTask): Seat {
  const seat = t.state === "in_review" ? t.reviewer : t.state === "awaiting_approval" ? t.approver : t.assigned;
  return seat !== null && typeof seat === "object" ? (seat as Seat) : {};
}

/** Is this an open request, or handed-in work, that waits for somebody other than `me` and that `me` did not make? Plain work in progress asks nobody anything, so it is not. A group or a role is somebody else. */
export function waitsForAnother(t: ListedTask, me: { kind: string; id: string }): boolean {
  if (t.state === "done" || t.state === "canceled" || t.createdBy === me.id) return false;
  if (t.kind === "work" && t.state !== "in_review" && t.state !== "awaiting_approval") return false;
  const seat = seatOf(t);
  return !(seat.kind === me.kind && seat.id === me.id);
}

/** An open Unblock task, or a task it waits on, makes a task Blocked, and a blocked request is on nobody's list. So only a person puts a request that waits for somebody else behind another task. An answered one can be opened again, so it counts as open. */
export const hiddenBehind = (t: ListedTask, me: { kind: string; id: string }): boolean =>
  waitsForAnother(t.state === "done" || t.state === "canceled" ? { ...t, state: "todo" } : t, me);
export const NOT_BEHIND = "That waits for somebody else to decide, so it is not put behind another task.";
export const QUESTION_WAITS = "This request waits for a person's answer, so only a person changes it, by hand.";

/** The parts of Vyre that make a request and close it again when what it asked about is settled. steps-core is not here: a step can carry any call somebody wrote. */
const CLEARS_ITS_CARD: ReadonlySet<string> = new Set([
  "access", "agents", "conflicts", "connectors", "esign", "files", "gate", "goals", "google", "journeys", "memory", "microsoft", "tasks", "vault-requests",
]);
/** A call one of those parts makes itself. One it only passes on for its caller (forwarded) is that caller's own. */
export const clearsItsCard = (c: { callerModule?: string | undefined; forwarded?: boolean | undefined }): boolean =>
  c.forwarded !== true && c.callerModule !== undefined && CLEARS_ITS_CARD.has(c.callerModule);
