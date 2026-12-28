// A form for a login waits in a chat and the login is in an email, on a real server: "take it from the email na" fills the form and closes it without a card; other words give one card, and its press does the same.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, call, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import type { RunTool } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as } from "./support/people.ts";

const block = (site: string, user: string, password: string): string => `Website: ${site}\nUsername: ${user}\nPassword: ${password}`;

test("a waiting form is filled from the email, at once when asked in words, else after one press", async () => {
  let messageId = "";
  let asks = 0;
  let turns = 0;
  let login: { n: number; site: string; user: string } | undefined;
  const forms: string[] = [];
  const opened: string[] = [];
  const bodies: string[] = [];
  const got: string[] = [];
  const d = await boot(
    seededDir(),
    scriptedModel(async function* (input: { trigger?: { body?: string } }, run: RunTool) {
      turns += 1;
      bodies.push(input.trigger?.body ?? "none");
      if (/sign in/.test(input.trigger?.body ?? "")) {
        const r = yield* run("vault_request", { name: `Harbor_${++asks}`, fields: ["username", "password"], reason: "To sign in.", idempotencyKey: `form-${asks}` });
        forms.push(/vrq_[a-z0-9]+/.exec(JSON.stringify(r))?.[0] ?? JSON.stringify(r));
        yield { type: "text", text: "I need the login." };
        return;
      }
      if (/email|mail/.test(input.trigger?.body ?? "")) {
        yield* run("tool_search", { query: "mail_message_get" });
        opened.push(JSON.stringify(yield* run("mail_message_get", { messageId })));
        // not searched for: reading the mail made it ready
        got.push(JSON.stringify(yield* run("vault_letter_logins_save", { messageId, form: forms.at(-1), ...(login ? { login } : {}) })));
      }
      yield { type: "text", text: "Done." };
    } as never),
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
        did<{ messageId?: string; message?: { id: string } }>("mail.ingest", { source: "imap", mailboxId: mailbox.id, providerId: n, rfcMessageId: `<${n}@x.test>`, direction: "in", from: { address: "dana@stranger.test", name: "Dana" }, to: [{ address: "olivia@acme.test" }], subject: "Your login", text, receivedAt: Date.now() }),
      );
      return m.messageId ?? m.message?.id ?? "";
    };
    const until = <T>(look: () => Promise<T | null>, what: string): Promise<T> =>
      waitFor(async () => (await d.hooks?.pump?.(), look()), 20_000, () => `${what} ${JSON.stringify({ turns, bodies, forms, opened, got }).slice(0, 3000)}`) as Promise<T>;
    const names = async (): Promise<string[]> => (await did<{ items: { name: string }[] }>("vault.items.list", { kind: "login" })).items.map((i) => i.name).sort();
    const formState = async (requestId: string): Promise<string> => (await did<{ request: { state: string } }>("vault.requests.get", { requestId })).request.state;
    const cards = async (site: string): Promise<{ id: string; title: string }[]> =>
      (await did<{ tasks: { id: string; title: string; task?: { id: string; title: string } }[] }>("tasks.list", { scope: "all" })).tasks.map((t) => t.task ?? t).filter((t) => JSON.stringify(t).includes(site));
    let n = 0;
    const say = async (threadId: string, body: string): Promise<void> => {
      await ok(d, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `p${++n}` });
    };
    const waiting = async (): Promise<string> => {
      const threadId = await startChat(d, agent, `c${++n}`);
      assert.equal((await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: `m${n}` })).status, 200);
      const before = forms.length;
      await say(threadId, "please sign in to Harbor");
      await until(async () => (forms.length > before ? true : null), "no form");
      assert.match(forms.at(-1)!, /^vrq_/, `the form was not made: ${forms.at(-1)}`);
      assert.equal(await formState(forms.at(-1)!), "waiting");
      return threadId;
    };

    messageId = await letter("one", `Hi\n\n${block("crm-a.harborfirm.io", "ann", "Maple-Tiger_41")}`);
    const first = await waiting();
    const from = turns;
    await say(first, "take it from the email na");
    await until(async () => (got.length === 1 ? true : null), "the login was never saved");
    assert.match(got[0]!, /closedForm/, "the agent is told that it was saved and that the form closed");
    assert.match(opened[0]!, /vault_letter_logins_save/, "the read says which tool saves it");
    assert.deepEqual(await names(), ["crm-a.harborfirm.io ann"], got[0]);
    assert.equal(await formState(forms[0]!), "fulfilled", got[0]);
    assert.deepEqual(await cards("crm-a.harborfirm.io"), [], "no card");
    for (let i = 0; i < 20; i++) await d.hooks?.pump?.();
    assert.equal(turns, from + 1, "the closed form starts no second answer");

    messageId = await letter("two", block("crm-b.harborfirm.io", "bob", "Maple-Tiger_42"));
    const second = await waiting();
    await say(second, "maybe it is somewhere in my email");
    const [card] = await until(async () => { const c = await cards("crm-b.harborfirm.io"); return c.length > 0 ? c : null; }, "no card");
    assert.equal((await cards("crm-b.harborfirm.io")).length, 1);
    assert.ok(!JSON.stringify(await did("tasks.get", { taskId: card!.id })).includes("Maple-Tiger"));
    assert.equal((await names()).length, 1, "nothing is saved before the press");
    assert.equal(await formState(forms[1]!), "waiting");
    await did("tasks.act", { taskId: card!.id, action: "approve" });
    await until(async () => ((await names()).includes("crm-b.harborfirm.io bob") ? true : null), "the press saved nothing");
    await until(async () => ((await formState(forms[1]!)) === "fulfilled" ? true : null), "the press left the form open");

    // the letter does not say plainly whose password it is, so the agent worked it out: the same words are no yes for that
    messageId = await letter("three", "Hi, cat is your name at crm-c.harborfirm.io now.\nPassword: Maple-Tiger_43");
    login = { n: 1, site: "crm-c.harborfirm.io", user: "cat" };
    const third = await waiting();
    await say(third, "take it from the email na");
    await until(async () => (opened.length === 3 ? true : null), "the agent never read the third");
    await until(async () => ((await cards("crm-c.harborfirm.io")).length === 1 ? true : null), "what the agent worked out went without a card");
    assert.equal((await names()).length, 2, "nothing is saved before the press");
    assert.equal(await formState(forms[2]!), "waiting");
    assert.ok(!JSON.stringify(got).includes("Maple-Tiger"));
  } finally {
    await stop(d);
  }
});
