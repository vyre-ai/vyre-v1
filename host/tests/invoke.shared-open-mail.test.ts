// In a chat others read, mail that somebody there may not open is not there, and no first words of it are shown.
import test from "node:test";
import assert from "node:assert/strict";
import { makeError, VyreErr } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import { chat } from "./shared-open-kit.ts";

const namedThere = async (_asker: string, _thread: string, id: string): Promise<"open" | "closed"> => (id.startsWith("cnv_shut") ? "closed" : "open");
const mailRow = (id: string) => ({ id, address: `${id}@x.test`, displayName: id, lastPreview: `Limit is 310k ${id}`, unreadCount: 7 });
const answered = (c: ReturnType<typeof chat>, name: string, gives: object, input: object = {}): Promise<string> =>
  c.call(name, { ...input, gives: JSON.stringify(gives) }).then((r) => JSON.stringify((r as { output: unknown }).output), (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));

test("a list of mail shows a chat others read only conversations everybody there may open, and no first words", async () => {
  const c = chat(true, { namedThere });
  for (const [name, rows] of [
    ["inbox.list_by_contact", [mailRow("cnv_shut"), mailRow("cnv_open")]],
    ["inbox.needs_match", [{ conversation: mailRow("cnv_shut"), suggestions: [{ name: "shut guess" }] }, { conversation: mailRow("cnv_open"), suggestions: [] }]],
  ] as const) {
    const said = await answered(c, name, { rows, total: 2 });
    assert.match(said, /cnv_open@x.test/, `${name}: the open one stays`);
    assert.doesNotMatch(said, /shut|310k|unreadCount/, `${name}: nothing of the closed one, and no first words`);
    assert.match(said, /"total":1/, `${name}: the count is of what is left`);
    assert.equal(c.told(), true, `${name}: who asked hears of it in private`);
    assert.match(await answered(chat(false), name, { rows, total: 2 }), /310k cnv_shut/, "alone with the agent nothing changes");
  }
});
test("a search of mail that finds only closed mail answers as one that finds nothing", async () => {
  const c = chat(true, { namedThere });
  const search = (rows: object[], more: object = {}) => answered(c, "inbox.list_by_contact", { rows, total: rows.length, ...more }, { query: "310" });
  assert.equal(await search([mailRow("cnv_shut")]), await search([]));
});
test("a search that finds one closed mail and one other closed thing, with more to come, answers as one that finds nothing", async () => {
  const c = chat(true, { namedThere });
  const search = (rows: object[], total: number, nextCursor: string | null) => answered(c, "notes.list", { rows, total, nextCursor }, { filter: { name: "310k" } });
  assert.equal(await search([mailRow("cnv_shut"), { id: "fil_dana", name: "Limits" }], 9, "p2"), await search([], 0, null));
});
/** Every action answers with what stands under its name; without it, it is not there. */
const answers = (by: Record<string, object>): Partial<InvokeDeps> => ({
  namedThere,
  handler: ((name: string) => async (_ctx: unknown, input: unknown) => {
    const gives = (input as { gives?: string }).gives;
    if (gives !== undefined) return JSON.parse(gives) as unknown;
    if (!by[name]) throw new Error("not there");
    return by[name];
  }) as never,
});
test("from an email thread to its conversation: closed is the same as not found, and the subject stays out", async () => {
  const look = (conversationId: string, id: string) =>
    answered(chat(true, answers({ "mail.thread.get": { messages: [{ id: "fil_open" }, { id }] } })), "inbox.thread_conversation", { conversationId, subject: "Limit is 310k" }, { threadId: "<p1@x.test>" });
  const none = await answered(chat(true, answers({})), "inbox.thread_conversation", {}, { threadId: "<p1@x.test>" });
  assert.equal(await look("cnv_shut", "fil_open"), none);
  assert.equal(await look("cnv_open", "fil_dana"), none, "a closed mail in a conversation that is open for its other mail");
  assert.equal(await answered(chat(true, answers({})), "inbox.thread_conversation", { conversationId: "cnv_open" }, { threadId: "<p1@x.test>" }), none, "when the mail can not be asked for");
  assert.equal(await look("cnv_open", "fil_open"), `{"conversationId":"cnv_open"}`);
});
test("a search does not say that a word is in a closed mail of an open conversation", async () => {
  const search = (query: string, id: string, rows: object[] = [mailRow("cnv_open")]) =>
    answered(chat(true, answers({ "inbox.thread": { items: [{ id: "fil_open" }, { id }] } })), "inbox.list_by_contact", { rows, total: rows.length }, { query });
  assert.equal(await search("310k", "fil_dana"), await search("310k", "fil_dana", []));
  assert.match(await search("310k", "fil_open"), /cnv_open@x.test/, "words everybody here may read are still found");
  assert.match(await search("CNV_open@", "fil_dana"), /cnv_open@x.test/, "and so is a name or an address the chat gets to see");
});
test("a whole conversation that is closed to somebody here is not there, also when it was named by its contact", async () => {
  const c = chat(true, { namedThere });
  for (const [name, lines] of [["inbox.thread", "items"], ["inbox.threads", "threads"]] as const) {
    assert.match(await answered(c, name, { conversation: mailRow("cnv_shut"), [lines]: [{ id: "fil_open" }] }), /permission.not_found/, name);
    const open = await answered(c, name, { conversation: mailRow("cnv_open"), [lines]: [{ id: "fil_open" }] });
    assert.match(open, /cnv_open@x.test/, name);
    assert.doesNotMatch(open, /310k/, `${name}: the newest words can be of another page`);
  }
  assert.match(await answered(c, "inbox.threads", { conversation: mailRow("cnv_open"), threads: [{ subject: "Limit is 310k", messages: [{ id: "fil_dana" }] }] }), /permission.not_found/, "one closed mail in a thread");
});
test("an answer that is one closed conversation sounds like one that is not there, whatever the action", async () => {
  const c = chat(true, { namedThere });
  assert.match(await answered(c, "inbox.match_suggestions", mailRow("cnv_shut")), /permission.not_found/);
  assert.equal(c.told(), true, "who asked hears of it in private");
  assert.match(await answered(c, "inbox.match_suggestions", mailRow("cnv_open")), /cnv_open@x.test/);
});
test("when nobody can say who may open a conversation, or the asking breaks, it is not shown", async () => {
  const list = { rows: [mailRow("cnv_open")] };
  assert.doesNotMatch(await answered(chat(), "inbox.list_by_contact", list), /cnv_open/);
  await assert.rejects(chat(true, { namedThere: async () => { throw new Error("no answer"); } }).call("inbox.list_by_contact", { gives: JSON.stringify(list) }));
});

test("mail with a line closed to somebody here is not there at all: no subject, no first words", async () => {
  // the stand-in files are the mails; a real mail is judged by its mailbox in the same place
  const mail = (...ids: string[]) => ({ threadId: "t1", subject: "Limit is 310k", messages: ids.map((id) => ({ id })) });
  const inbox = (...ids: string[]) => ({ conversation: { id: "cnv_a", displayName: "Sam", lastPreview: "Limit is 310k", unreadCount: 7 }, items: ids.map((id) => ({ id })), total: 9 });
  const say = (c: ReturnType<typeof chat>, name: string, gives: object): Promise<string> =>
    c.call(name, { gives: JSON.stringify(gives) }).then((r) => JSON.stringify(r), (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  for (const [name, of] of [["mail.thread.get", mail], ["inbox.thread", inbox]] as const) {
    const c = chat(true, { namedThere });
    for (const shut of [of("fil_dana"), of("fil_open", "fil_dana"), of()]) {
      const said = await say(c, name, shut);
      assert.match(said, /permission.not_found/, name);
      assert.doesNotMatch(said, /310k/, name);
    }
    assert.equal(c.told(), true, "who asked hears of it in private");
    assert.match(await say(c, name, of("fil_open")), /fil_open/, `${name}, open to everybody here`);
    assert.match(await say(chat(false), name, of("fil_dana")), /310k/, "alone with the agent nothing changes");
  }
  const page = await say(chat(true, { namedThere }), "inbox.thread", inbox("fil_open"));
  assert.doesNotMatch(page, /310k|total|unreadCount/, "the newest words may be of a mail on another page");
});
test("mail that is not there and mail that is closed to somebody here are one answer", async () => {
  // the first is what mail itself says of a thread nobody ever had
  const gone = (said: "validation.not_found" | "permission.not_found") => chat(true, { handler: () => async () => { throw new VyreErr(makeError(said, "trc_x", { message: "Thread does not exist." })); } });
  const code = (c: ReturnType<typeof chat>, i: object): Promise<string> => c.call("mail.thread.get", i).then(() => "opened", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  for (const said of ["validation.not_found", "permission.not_found"] as const)
    assert.equal(await code(gone(said), {}), await code(chat(), { gives: '{"messages":[{"id":"fil_dana"}]}' }), said);
});
test("whether a mail was sent: closed to somebody here is the same as not there, and nothing is read", async () => {
  const c = chat(true);
  const said = (cap: string, input: object): Promise<string> => c.call(cap, input).then(() => "opened", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  const none = await said("mail.delivery_state", { messageId: "eml_nobody" });
  assert.match(none, /permission.not_found/);
  assert.equal(await said("mail.delivery_state", { messageId: "eml_dana" }), none);
  assert.deepEqual(c.ran, []);
  assert.equal(await said("mail.delivery_state", { messageId: "eml_open" }), "opened", "everybody here may open this one");
  assert.equal(await said("mail.delivery_state", {}), "opened", "the list names no mail");
  assert.equal(await said("email_builder.get", { emailId: "eml_design" }), "opened", "the design of an email is no mail");
  assert.equal(await chat(false).call("mail.delivery_state", { messageId: "eml_dana" }).then(() => "opened"), "opened", "nobody else reads the chat");
});

const threadRow = (threadId: string, more: object = {}) => ({ threadId, channel: "email", conversationId: "cnv_open", subject: "Limit is 310k", participants: ["sam@x.test"], ...more });
const threadList = (rows: object[], more: object = {}, input: object = { query: "310k" }): Promise<string> =>
  answered(
    chat(true, {
      namedThere,
      handler: ((name: string) => async (_ctx: unknown, asked: { gives?: string; threadId?: string }) => {
        if (asked.gives !== undefined) return JSON.parse(asked.gives) as unknown;
        if (name !== "mail.thread.get") throw new Error("not there");
        return { messages: asked.threadId === "<mixed>" ? [{ id: "fil_open" }, { id: "fil_dana" }] : [{ id: "fil_open" }] };
      }) as never,
    }),
    "inbox.list_by_thread",
    { threads: rows, total: rows.length, ...more },
    input,
  );
test("a search of email threads that finds only closed mail answers as one that finds nothing, also one at a time", async () => {
  const none = await threadList([]);
  // the conversation is open, the mailbox the thread is in is not
  const inShut = threadRow("<open>", { mailboxId: "fil_dana" });
  assert.equal(await threadList([inShut]), none);
});
test("an email thread with one mail closed to somebody here is not in the list, and one that is all open stays, as do text messages", async () => {
  assert.equal(await threadList([threadRow("<mixed>")]), await threadList([]));
  const all = await threadList([threadRow("<mixed>", { subject: "ZEBRA" }), threadRow("<open>"), threadRow("sms1", { channel: "sms", subject: "a text" })], {}, {});
  assert.doesNotMatch(all, /ZEBRA|mixed/);
  assert.match(all, /<open>/);
  assert.match(all, /a text/);
});
/** A list of mail that gives its pages as the real one does, with a plain number for the next. "<mixed>" and "cnv_mixed" hold one closed mail. */
const mailPages = (key: string, all: object[]): Partial<InvokeDeps> => ({
  namedThere,
  handler: ((name: string) => async (_ctx: unknown, asked: { threadId?: string; conversationId?: string; limit?: number; cursor?: string }) => {
    const mixed = asked.threadId === "<mixed>" || asked.conversationId === "cnv_mixed";
    if (name === "mail.thread.get") return { messages: [{ id: "fil_open" }, ...(mixed ? [{ id: "fil_dana" }] : [])] };
    if (name === "inbox.thread") return { conversation: { id: asked.conversationId }, items: [{ id: "fil_open" }, ...(mixed ? [{ id: "fil_dana" }] : [])] };
    const [at, size] = [Number(asked.cursor ?? 0), asked.limit ?? 50];
    return { [key]: all.slice(at, at + size), showing: "All", total: all.length, ...(at + size < all.length ? { next: String(at + size) } : {}) };
  }) as never,
});
const mailLists = [
  ["inbox.list_by_thread", "threads", threadRow("<mixed>"), (i: number) => threadRow(`<open${i}>`)],
  ["inbox.list_by_contact", "rows", mailRow("cnv_mixed"), (i: number) => mailRow(`cnv_open${i}`)],
  ["inbox.unmatched", "rows", mailRow("cnv_mixed"), (i: number) => mailRow(`cnv_open${i}`)],
] as const;
for (const [name, key, shut, open] of mailLists)
  test(`${name}: a word in a closed mail and an open one is answered as a word in the open one, however many are asked for`, async () => {
    const walk = async (rows: object[], limit?: number): Promise<string[]> => {
      const c = chat(true, mailPages(key, rows));
      const out: string[] = [];
      for (let cursor: string | undefined, go = true; go; go = cursor !== undefined) {
        const { output } = (await c.call(name, { query: "310k", ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }) })) as { output: { next?: string } };
        cursor = output.next;
        out.push(JSON.stringify({ ...output, ...(cursor === undefined ? {} : { next: "more" }) }));
      }
      return out;
    };
    for (const limit of [undefined, 1, 2]) {
      assert.deepEqual(await walk([shut, open(1)], limit), await walk([open(1)], limit), `closed first, ${limit}`);
      assert.deepEqual(await walk([shut, open(1), shut, open(2), open(3), shut], limit), await walk([open(1), open(2), open(3)], limit), `closed between, ${limit}`);
      assert.deepEqual(await walk([shut], limit), await walk([], limit), `only closed, ${limit}`);
      assert.deepEqual(await walk(Array<object>(70).fill(shut), limit), await walk([], limit), `only closed, and the list goes on, ${limit}`);
    }
    assert.match((await walk([...Array<object>(70).fill(shut), open(1)], 1))[0]!, /open1/, "more closed ones than a page holds");
    const c = chat(true, mailPages(key, [shut, open(1)]));
    await c.call(name, { query: "310k", limit: 1 });
    assert.equal(c.told(), true, "who asked hears of it in private");
    await assert.rejects(c.call(name, { query: "310k", limit: 1, cursor: "1" }), (e: { error: { code: string } }) => e.error.code === "validation.bad_input", "the list's own number tells how many were passed over");
    const alone = (await chat(false, mailPages(key, [shut, open(1)])).call(name, { query: "310k", limit: 1 })) as { output: { next?: string } };
    assert.equal(alone.output.next, "1", "alone with the agent nothing changes");
  });
