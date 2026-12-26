// What a running server is hardly ever caught in: a try that stopped halfway, a chat with nobody left, and somebody who is on their way out of the company. The whole way is test/chat.made-in-chat.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import type { ResourceRow } from "../../../kernel/src/authorize/types.ts";
import { handOnMadeInChat } from "./made-in-chat.ts";
import type { MadeInChatDeps } from "./made-in-chat.ts";

const NOAH = "usr_noah";
function world(o: { heirs?: string[]; owner?: string; status?: "active" | "left" }) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const snap = new AccessSnapshot();
  snap.putPrincipal({ id: NOAH, kind: "person", status: o.status ?? "active" } as never);
  snap.putResource({ type: "agent", id: "agt_here", owner_id: o.owner ?? NOAH } as ResourceRow);
  const d = {
    access: () => snap,
    refresh: async () => void calls.push(["refresh", {}]),
    call: async (name: string, input: Record<string, unknown>) => {
      if (name === "agents.folders_of")
        return [
          { agentId: "agt_here", folderId: "fld_here", chatId: "thr_shut" },
          { agentId: "agt_open", folderId: "fld_open", chatId: "thr_open" },
          { agentId: "agt_home", folderId: "fld_home" },
        ];
      if (name === "chat.shut_to") return { thr_shut: o.heirs ?? ["usr_mia", "usr_sana"] };
      if (name === "agents.owned_by") return { routines: { on: [{ routineId: "rtn_1", agentId: "agt_here" }, { routineId: "rtn_2", agentId: "agt_home" }] } };
      calls.push([name, input]);
      return 1;
    },
  } as unknown as MadeInChatDeps;
  return { calls, run: () => handOnMadeInChat(d, "thr_shut", NOAH) };
}
const went = (to: string): unknown[] => [
  ["agents.reassign_owned", { person: NOAH, kind: "routines", action: "pause", keep: ["rtn_2"] }],
  ["access.transfer_ownership", { resource: { type: "folder", id: "fld_here" }, from: NOAH, to }],
  ["access.transfer_ownership", { resource: { type: "agent", id: "agt_here" }, from: NOAH, to }],
  ["agents.reassign_owned", { person: NOAH, kind: "agents", action: "reassign", to, keep: ["agt_open", "agt_home"] }],
  ["refresh", {}],
];

test("only the agent of the chat they are out of goes, its own row last, so a stop halfway is found again", async () => {
  const w = world({});
  await w.run();
  assert.deepEqual(w.calls, went("usr_mia"));
});

test("a second try gives it to whoever the first one did", async () => {
  const w = world({ owner: "usr_sana" });
  await w.run();
  assert.deepEqual(w.calls, went("usr_sana"));
});

test("with nobody left in the chat nothing changes", async () => {
  const w = world({ heirs: [] });
  await w.run();
  assert.deepEqual(w.calls, []);
});

test("somebody who leaves the company is left to the removal, which hands on all they had", async () => {
  const w = world({ status: "left" });
  await w.run();
  assert.deepEqual(w.calls, []);
});
