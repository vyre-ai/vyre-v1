// An agent that has found how to do a job saves it, and has it in hand in a later chat (ticket 146). The daemon, engine and skills are real; only the model vendor is a stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { obey } from "./support/obey.ts";
import { ownAgent } from "../fixtures/own-agent.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `how-${++n}` });

for (const who of ["a team agent", "the owner's Assistant"] as const)
  test(`${who} saves how it did a job and has it in a new chat, with no question`, { timeout: 600_000 }, () =>
    modelled(async (d, owner, _lead, v) => {
      const orders = obey(v);
      const call = async (cap: string, i: object = {}): Promise<Any> => (await ok(d, owner.token, cap as never, i as never)) as Any;
      const agent: string =
        who === "a team agent"
          ? (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId
          : await ownAgent(call);
      const run = async (tool: string, args: Record<string, unknown>, threadId: string): Promise<string> => {
        const id = String(++n);
        orders.set(id, [[tool, args]]);
        const told = async (): Promise<string[]> => ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).filter((x) => x.includes("TOOL RESULT"));
        const had = (await told()).length;
        await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
        return pumped(d, `the answer of ${tool}`, async () => { const now = await told(); return now.length > had ? now.at(-1)! : null; });
      };
      const newChat = async (): Promise<string> => (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
      const saved = await run("skill_save", { text: "---\nname: book-a-courier\ndescription: How to book a courier when there is no ready tool\n---\nOpen the courier site, fill the pickup form, read back the number.", ...key() }, await newChat());
      assert.match(saved, /book-a-courier/);
      const later = await newChat();
      const before = v.requests.length;
      const read = await run("load_skill", { name: "book-a-courier" }, later);
      assert.match(v.requests[before]!, /book-a-courier: How to book a courier/, "the new chat lists the saved skill before the agent asks");
      assert.match(read, /fill the pickup form/);
      assert.match(v.requests[before]!, /you worked out how to do something new/, "the manual says to save what was worked out");
      assert.equal(((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve").length, 0, "nobody was asked");
    }));
