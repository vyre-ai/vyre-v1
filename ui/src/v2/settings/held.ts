// What a destructive or outward action may answer instead of doing the job (the older pages' pendingAction, console/pages/infra-model.ts).
/** The sentence for an action that waits, or null when it was done. An action that answers that it failed is thrown. */
export function held(out: unknown): string | null {
  if (!out || typeof out !== "object") return null;
  const v = out as { status?: unknown; message?: unknown };
  if (v.status === "failed" || v.status === "error") throw new Error(typeof v.message === "string" ? v.message : "");
  if (v.status === "held") return "Waiting for approval. Open the approval in the app before continuing.";
  if (v.status === "pending" || v.status === "queued") return "Requested. It is still waiting to be done.";
  return null;
}
