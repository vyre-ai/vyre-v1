// The line under a reply that says an agent's files wait for your OK (modules/engine/goal-folder.ts). Once the change is approved or thrown away, that line says so: on an open screen at once, and after a reload.
import { ensure } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

export function onChangesetSettled(ctx: ChatCtx, event: { name?: string; payload: { changesetId?: string } }): void {
  const id = event.payload.changesetId;
  if (!id) return;
  ensure(ctx.db);
  const rows = ctx.db.all("SELECT id, thread, blocks FROM chat_message WHERE deleted_at IS NULL AND blocks LIKE ?", `%"changesetId":${JSON.stringify(id)}%`) as Array<Record<string, unknown>>;
  for (const row of rows) {
    let changed = false;
    const blocks = (JSON.parse(String(row["blocks"])) as Array<Record<string, unknown>>).map((b) => {
      const data = (b["data"] ?? {}) as Record<string, unknown>;
      if (b["type"] !== "turn_status" || data["state"] !== "review" || data["changesetId"] !== id) return b;
      changed = true;
      const text = event.name === "changeset.discarded" ? data["dropped"] : data["saved"];
      return { ...b, data: { state: "note", text: typeof text === "string" ? text : event.name === "changeset.discarded" ? "Not saved to the folder." : "Saved to the folder." } };
    });
    if (!changed) continue;
    ctx.db.run("UPDATE chat_message SET blocks = ?, version = version + 1, updated_at = ? WHERE id = ?", JSON.stringify(blocks), ctx.now(), String(row["id"]));
    ctx.emit("message.edited", String(row["thread"]), { messageId: String(row["id"]), threadId: String(row["thread"]) });
  }
}
