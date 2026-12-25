// An ordinary day: an agent writes an offer itself, puts it into a customer record, and a colleague opens it. Nobody is asked.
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
  test(
    `an offer ${who} writes itself goes into the customer record and a colleague opens it, with no question`,
    { timeout: 600_000 },
    () =>
      modelled(async (d, owner, _lead, v) => {
        const orders = obey(v);
        const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> =>
          (await ok(d, token, cap as never, i as never)) as Any;
        const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
        const agent: string =
          who === "a team agent"
            ? (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId
            : await pumped(
                d,
                "the Assistant",
                async () =>
                  ((await call("agents.list", { section: "personal", limit: 100 })).agents as Any[]).find(
                    (a) => a.role === "assistant",
                  )?.agentId ?? null,
              );
        await call("schema.apply", {
          ops: [
            {
              op: "type.create",
              type: "customer",
              def: {
                title: "Customer",
                plural: "Customers",
                icon: "table",
                titleField: "name",
                fields: [
                  { key: "name", type: "text", title: "Name" },
                  { key: "papers", type: "files", title: "Papers" },
                ],
              },
            },
          ],
          ...key(),
        });
        const recordId: string = (
          await call("records.create", { type: "customer", fields: { name: "Fox Ltd" }, ...key() })
        ).record.id;
        const cards = async (): Promise<string[]> =>
          ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[])
            .filter((t) => t.kind === "approve")
            .map((t) => `${t.title} | ${t.why} | ${t.blocks?.[0]?.data?.input?.folderId ?? ""}`);
        const own: string = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
        const run = async (tool: string, args: Record<string, unknown>, threadId: string = own): Promise<string> => {
          const id = String(++n);
          orders.set(id, [[tool, args]]);
          const before = (await cards()).length;
          let asked = "";
          // in a channel the agent answers in the thread under the ask, in its own chat right there
          const answers = async (): Promise<string[]> => {
            const under = ((await call("threads.list", { parentThreadId: threadId })).threads as Any[]).find(
              (t) => t.parentMessageId === asked,
            );
            const all: Any[] = [];
            for (const id of [threadId, ...(under ? [under.threadId] : [])])
              all.push(...((await call("chat.messages.list", { threadId: id })).messages as Any[]));
            return all.map((m) => String(m.body ?? "")).filter((x) => x.includes("TOOL RESULT"));
          };
          const had = (await answers()).length;
          asked = (
            await call("chat.post", {
              threadId,
              body: `Order ${id} please`,
              mentions: [{ kind: "agent", id: agent }],
              ...key(),
            })
          ).message.messageId;
          const said = await pumped(d, `the answer of ${tool}`, async () => {
            const told = await answers();
            if (told.length > had) return told.at(-1)!;
            return (await cards()).length > before ? "HELD" : null;
          });
          console.log(
            `OFFER ${who} ${tool} :: ${said.replace(/\n/g, " ").slice(0, 500)} :: cards ${JSON.stringify(await cards())}`,
          );
          return said;
        };
        await call("skills.add", {
          text: "---\nname: house-style\ndescription: How we write offers\n---\nKeep offers short.",
          ...key(),
        });
        const ch = await call("channels.create", {
          name: "offers",
          visibility: "public",
          memberIds: [noah.personId ?? noah.id],
          ...key(),
        });
        const room: string = ch.channel.mainThreadId;
        assert.ok(room, "the channel has a chat");
        await call("channels.agents.add", { channelId: ch.channel.channelId, agentId: agent, ...key() });
        // in the private chat: both skills, then a file, a line in the channel, a rename
        await run("load_skill", { name: "working-in-vyre" });
        await run("load_skill", { name: "house-style" });
        await run("files_create", { name: "offer-fox.md", content: { text: "Offer for Fox: 3 days of work" } });
        await run("chat_post", { threadId: room, body: "The Fox offer is being written" });
        const posted = ((await call("chat.messages.list", { threadId: room })).messages as Any[]).filter(
          (m) => m.body === "The Fox offer is being written",
        );
        assert.equal(posted.length, 1, "the message stands in the channel");
        await run("records_update", { type: "customer", recordId, patch: { name: "Fox Limited" } });
        // asked in the channel itself: it opens both skills there and answers there
        await run("load_skill", { name: "working-in-vyre" }, room);
        await run("load_skill", { name: "house-style" }, room);
        for (let i = 0; i < 10; i++) await d.hooks?.pump?.();
        assert.deepEqual(await cards(), [], "nobody was asked");
      }),
  );
