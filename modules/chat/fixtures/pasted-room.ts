// A chat with a stand-in Vault, for the tests that a key a person pastes is kept there and stands nowhere in the chat.
import assert from "node:assert/strict";
import { start } from "../handlers/thread.ts";
import { INTAKE, harness } from "./harness.ts";

export const KEY = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
type Item = { name: string; handle: string; scope: string; value: string };
export async function room(o: { refuses?: boolean; calls?: Record<string, (input: Record<string, unknown>) => unknown> } = {}) {
  const items: Item[] = [];
  const hn = harness({
    calls: {
      ...o.calls,
      "vault.folders.list": () => ({ folders: [{ id: "vfd_mine" }] }),
      "vault.items.list": (i) => ({ items: items.filter((x) => x.name.includes(String(i["q"]))) }),
      "vault.item.put": (i) => {
        if (o.refuses) throw new Error("the Vault is closed");
        assert.equal(i["folderId"], "vfd_mine");
        const name = String(i["name"]);
        const item = { name, handle: `#${name.replaceAll(" ", "_")}`, scope: "mine", value: (i["fields"] as { value: string }[])[0]!.value };
        items.push(item);
        return { item };
      },
    },
  });
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  const all = (): string => JSON.stringify([hn.rows("SELECT * FROM chat_message"), hn.rows("SELECT * FROM chat_message_past"), hn.rows("SELECT * FROM chat_thread"), hn.rows("SELECT * FROM chat_block"), hn.rows("SELECT * FROM chat_plan"), hn.rows("SELECT * FROM chat_channel"), hn.emitted]);
  return { hn, items, threadId, all };
}
