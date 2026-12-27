// In a chat others read, mail that somebody there may not open is not there, and no first words of it are shown.
import test from "node:test";
import assert from "node:assert/strict";
import { makeError, VyreErr } from "../src/invoke.ts";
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
  assert.equal(await search([mailRow("cnv_shut")], { next: "50" }), await search([]), "also when it goes on");
});
test("from an email thread to its conversation: closed is the same as not found, and the subject stays out", async () => {
  const c = chat(true, { namedThere });
  const look = (conversationId: string) => answered(c, "inbox.thread_conversation", { conversationId, subject: "Limit is 310k" });
  assert.equal(await look("cnv_shut"), await answered(c, "inbox.thread_conversation", {}));
  assert.equal(await look("cnv_open"), `{"conversationId":"cnv_open"}`);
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
