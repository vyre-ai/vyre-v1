// An agent files an offer it wrote itself into a customer record, in the chat its member has alone with it: nobody is asked, although a colleague can not open that chat.
// After it read something closed to the colleague in the same chat, the same change asks.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { obey } from "./support/obey.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `offer-${++n}` });

for (const who of ["a team agent", "the owner\x27s Assistant"] as const)
  test(`an offer ${who} writes itself goes into the customer record and a colleague opens it, with no question`, { timeout: 600_000 }, () =>
    modelled(async (d, owner, _lead, v) => {
      const orders = obey(v);
      const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, i as never)) as Any;
      const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
      const agent: string =
        who === "a team agent"
          ? (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId
          : await pumped(d, "the Assistant", async () => ((await call("agents.list", { section: "personal", limit: 100 })).agents as Any[]).find((a) => a.role === "assistant")?.agentId ?? null);
      await call("schema.apply", { ops: [{ op: "type.create", type: "customer", def: { title: "Customer", plural: "Customers", icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "papers", type: "files", title: "Papers" }] } }], ...key() });
      const recordId: string = (await call("records.create", { type: "customer", fields: { name: "Fox Ltd" }, ...key() })).record.id;
      const cards = async (): Promise<string[]> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve").map((t) => `${t.title} | ${t.why} | ${t.blocks?.[0]?.data?.input?.folderId ?? ""}`);
      const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread;
      const run = async (tool: string, args: Record<string, unknown>): Promise<string> => {
        const id = String(++n);
        orders.set(id, [[tool, args]]);
        const before = (await cards()).length;
        await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
        const said = await pumped(d, `the answer of ${tool}`, async () => {
          const told = ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).filter((b) => b.includes("TOOL RESULT"));
          if (told.length >= orders.size) return told.at(-1)!;
          return (await cards()).length > before ? "HELD" : null;
        });
        return said;
      };
      const made = await run("files_create", { name: "offer-fox.md", content: { text: "Offer for Fox: 3 days of work" } });
      const fileId = /fil_[a-z0-9]+/.exec(made)?.[0];
      const madeId = /fil_[a-z0-9]+/.exec(made)?.[0];
      assert.doesNotMatch(await run("records_update", { type: "customer", recordId, patch: { papers: [madeId] } }), /stays private/);
      for (let i = 0; i < 10; i++) await d.hooks?.pump?.();
      assert.ok(await call("files.read", { fileId: madeId }, noah.token), "the colleague opens the offer with the record");
      const fold = /fld_[a-z0-9]+/.exec(made)?.[0] ?? (await cards())[0]?.split(" | ").at(-1);
      const own = (await call("files.create", { name: "probe.md", folderId: fold, content: { text: "probe" }, ...key() })).file.fileId as string;
      const seen = await as(d, noah.token)("files.read", { fileId: own });
      await run("records_update", { type: "customer", recordId, patch: { name: "Fox Limited" } });
      assert.deepEqual(await cards(), [], "nobody was asked");
      const secret = (await call("files.create", { name: "margin.md", folderId: fold, content: { text: "our margin is 62 percent" }, ...key() })).file.fileId as string;
      assert.match(await run("files_read", { fileId: secret }), /62 percent/);
      assert.equal(await run("records_update", { type: "customer", recordId, patch: { name: "Fox 62" } }), "HELD", "a closed read in the same chat still asks");
    }));
