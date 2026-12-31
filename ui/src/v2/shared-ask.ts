// An ask that a role or a group can answer is one card for all of them, so nobody sets it aside for the rest (the tasks module refuses it: shared_ask).
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Several people can answer this task as it stands now. */
export function sharedAsk(task: unknown): boolean {
  const t = rec(task);
  const waitsOn = rec(t["state"] === "in_review" ? t["reviewer"] : t["state"] === "awaiting_approval" ? t["approver"] : t["assigned"]);
  return waitsOn["kind"] === "role" || waitsOn["kind"] === "group";
}
