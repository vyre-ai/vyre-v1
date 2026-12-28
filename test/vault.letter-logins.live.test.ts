// The logins of a letter, on a real server: a person asks in their own words and they are saved without a card; an agent that starts it itself waits for a press, and the card says which logins.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, call, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import type { RunTool } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as } from "./support/people.ts";

type Card = { id: string; title: string };

const block = (site: string, user: string, password: string): string => `Website: ${site}\nUsername: ${user}\nPassword: ${password}`;

test("asked for in words it is saved at once; otherwise the card names the logins and a press saves them", async () => {
  let messageId = "";
  let turns = 0;
  const got: unknown[] = [];
  const opened: unknown[] = [];
  const d = await boot(
    seededDir(),
    scriptedModel(async function* (_input: unknown, run: RunTool) {
      yield* run("tool_search", { query: "vault_letter_logins_save" });
      // an agent opens the letter first, in the same answer
      yield* run("tool_search", { query: "mail_message_get" });
      opened.push(yield* run("mail_message_get", { messageId }));
      got.push(yield* run("vault_letter_logins_save", { messageId }));
      yield { type: "text", text: "Done." };
      turns += 1;
    }),
    { vault: undefined } as never,
  );
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const owner = as(d, d.token);
    const did = async <T>(cap: string, input: Record<string, unknown>): Promise<T> => {
      const r = await owner(cap, input);
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
      return r.data as T;
    };
    const { mailbox } = await did<{ mailbox: { id: string } }>("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "private" });
    const letter = async (n: string, text: string): Promise<string> => {
      const m = await mailArrives(d, () =>
        did<{ messageId?: string; message?: { id: string } }>("mail.ingest", { source: "imap", mailboxId: mailbox.id, providerId: n, rfcMessageId: `<${n}@x.test>`, direction: "in", from: { address: "dana@stranger.test", name: "Dana" }, to: [{ address: "olivia@acme.test" }], subject: "Your logins", text, receivedAt: Date.now() }),
      );
      return m.messageId ?? m.message?.id ?? "";
    };
    const names = async (): Promise<string[]> => (await did<{ items: { name: string }[] }>("vault.items.list", { kind: "login" })).items.map((i) => i.name).sort();
    let n = 0;
    const post = async (body: string): Promise<void> => {
      const threadId = await startChat(d, agent, `c${++n}`);
      assert.equal((await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: `m${n}` })).status, 200);
      await ok(d, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `p${n}` });
    };
    const until = <T>(look: () => Promise<T | null>, what: string): Promise<T> =>
      waitFor(async () => (await d.hooks?.pump?.(), look()), 20_000, () => `${what} ${JSON.stringify(got)}`) as Promise<T>;

    messageId = await letter("one", `Hi\n\n${block("crm-a.harborfirm.io", "ann", "Maple-Tiger_41")}\n\n${block("portal-b.harborfirm.io", "ann", "Maple-Tiger_42")}`);
    await post("save the two logins from her mail and test them");
    await until(async () => (turns > 0 ? true : null), "the turn never ended");
    assert.deepEqual(await names(), ["crm-a.harborfirm.io ann", "portal-b.harborfirm.io ann"], JSON.stringify(got));

    assert.ok(JSON.stringify(opened).includes("crm-a.harborfirm.io"), JSON.stringify(opened));

    messageId = await letter("two", block("crm-c.harborfirm.io", "bob", "Maple-Tiger_43"));
    await post("look at my mail please");
    const card = await until(async () => {
      const { tasks } = await did<{ tasks: (Card & { task?: Card })[] }>("tasks.list", { scope: "all" });
      return tasks.map((t): Card => t.task ?? t).find((t) => JSON.stringify(t).includes("crm-c.harborfirm.io")) ?? null;
    }, "no card");
    const whole = JSON.stringify(await did("tasks.get", { taskId: card.id }));
    assert.ok(card.title.includes("crm-c.harborfirm.io (bob)"), card.title);
    assert.ok(whole.includes("dana@stranger.test") && !whole.includes("Maple-Tiger"), whole);
    assert.equal((await names()).length, 2, "nothing is saved before the press");
    await did("tasks.act", { taskId: card.id, action: "approve" });
    await until(async () => ((await names()).includes("crm-c.harborfirm.io bob") ? true : null), "the press saved nothing");

    // the same site and user name with another password: what is there stays, and it is not called saved
    messageId = await letter("three", block("crm-c.harborfirm.io", "bob", "Maple-Tiger_44"));
    const before = got.length;
    await post("save the login from that letter");
    await until(async () => (got.length > before ? true : null), "the second letter never ran");
    const again = JSON.stringify(got.at(-1));
    assert.match(again, /already[^a-z]+site[^a-z]+crm-c/, again);
    assert.equal((await names()).length, 3);
    assert.ok(!JSON.stringify(got).includes("Maple-Tiger"));
  } finally {
    await stop(d);
  }
});
