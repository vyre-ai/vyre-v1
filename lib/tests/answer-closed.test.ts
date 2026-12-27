// Who counts as a reader of a public channel when an agent's words go there (lib/answer-closed.ts): everybody who may open it, and nobody else. A guest of another chat is no reader; somebody who may open the
// channel and not what the agent read is one.
import test from "node:test";
import assert from "node:assert/strict";
import { besidesItself, closedFor, closedReads, closedToAsker } from "../answer-closed.ts";
import type { ClosedDeps } from "../answer-closed.ts";
import { anyClosed, theirsToGive } from "../closed-words.ts";

const OLIVIA = "usr_olivia";
const read = { type: "thread", id: "thr_read" };
const threads: Record<string, object> = {
  thr_pub: { kind: "channel", channelId: "chn_pub", members: [] },
  thr_reply: { kind: "thread", parentThreadId: "thr_pub", members: [] },
};

/** `opens`: what each person may open. */
const closed = (opens: Record<string, readonly string[]>, threadId = "thr_pub", people: readonly string[] | null = Object.keys(opens), chat: { readsChat?: ClosedDeps["readsChat"] } = { readsChat: () => true }) =>
  closedReads(
    {
      call: async (cap, input) => (cap === "channels.get" ? { channel: { visibility: "public", members: [{ kind: "person", id: OLIVIA }] } } : { thread: threads[(input as { threadId: string }).threadId] }),
      mayAll: (who, _action, r) => who.every((p) => opens[p]?.includes(r.id!) === true),
      ...chat,
      everyone: () => {
        if (people === null) throw new Error("not known");
        return people;
      },
    },
    [read],
    { threadId, asker: OLIVIA },
  );

test("a guest who may not open the public channel is no reader of it", async () => {
  assert.deepEqual(await closed({ [OLIVIA]: ["chn_pub", "thr_read"], usr_guest: [] }), []);
});

test("somebody who may open the public channel, or only the chat in it, and not what was read keeps the words out", async () => {
  assert.deepEqual(await closed({ [OLIVIA]: ["chn_pub", "thr_read"], usr_noah: ["chn_pub"] }), [read]);
  assert.deepEqual(await closed({ [OLIVIA]: ["chn_pub", "thr_read"], usr_guest: ["thr_pub"] }), [read]);
  assert.deepEqual(await closed({ [OLIVIA]: ["chn_pub", "thr_read"], usr_noah: ["chn_pub", "thr_read"] }), []);
});

test("a chat that does not let somebody in is closed to them, whatever their role may open", async () => {
  const opens = { [OLIVIA]: ["chn_pub", "thr_read"], usr_noah: ["chn_pub", "thr_read"] };
  const lets = (...who: string[]) => ({ readsChat: (people: readonly string[]) => people.every((p) => who.includes(p)) });
  assert.deepEqual(await closed(opens, "thr_pub", undefined, lets(OLIVIA)), [read]);
  assert.deepEqual(await closed(opens, "thr_reply", undefined, lets(OLIVIA)), [read]);
  assert.deepEqual(await closed(opens, "thr_pub", undefined, lets(OLIVIA, "usr_noah")), []);
  assert.deepEqual(await closed(opens, "thr_pub", undefined, {}), [read], "nobody to ask");
});

test("while it is not known who is in the company, nothing goes there", async () => {
  assert.deepEqual(await closed({ [OLIVIA]: ["chn_pub", "thr_read"] }, "thr_pub", null), [read]);
});

test("an agent's own profile is not something closed that it read, another agent's is", () => {
  const other = { type: "agent", id: "agt_other" };
  assert.deepEqual(besidesItself([{ type: "agent", id: "agt_me" }, other, read], "agt_me"), [other, read]);
});

test("a person's skill is closed to others, also when access would open it: access does not know who it was shared with", async () => {
  const skill = { type: "skill", id: "sko_1" };
  const deps: ClosedDeps = { call: async () => ({}), mayAll: () => true, readsChat: () => true };
  assert.equal(await closedFor(deps, skill, ["usr_noah"], OLIVIA), true);
  assert.equal(await closedFor(deps, { type: "file", id: "fil_1" }, ["usr_noah"], OLIVIA), false);
  assert.equal(await closedFor(deps, skill, [], OLIVIA), false, "nobody else reads the chat");
});

test("the skill of an agent is open to whoever may ask that agent: a private agent's stays closed, and it never counts as the agent's own profile", async () => {
  const skill = { type: "agent_skill", id: "agt_h" };
  const with_ = (cls: string, may = true): ClosedDeps => ({ call: async () => ({ class: cls }), mayAll: () => may, readsChat: () => true });
  assert.equal(await closedFor(with_("shared"), skill, ["usr_noah"], OLIVIA), false);
  assert.equal(await closedFor(with_("shared", false), skill, ["usr_guest"], OLIVIA), true, "a guest who may not ask the agent");
  assert.equal(await closedFor(with_("private"), skill, ["usr_noah"], OLIVIA), true);
  assert.deepEqual(besidesItself([skill, { type: "agent", id: "agt_h" }], "agt_h"), [skill]);
});

const MAIL = { type: "mail_message", id: "eml_1" };
/** Olivia, alone in a chat with an agent. `shut`: what is closed to her now. */
const alone = (shut: readonly string[]): ClosedDeps => ({
  call: async () => ({ thread: { kind: "chat", starter: OLIVIA, members: [{ kind: "person", id: OLIVIA }] } }),
  mayAll: (_who, _action, r) => !shut.includes(r.id!),
  readsChat: () => true,
});

test("what was read for the person asking while they could open it is closed to them once it is", async () => {
  const [q, was] = [{ threadId: "thr_own", asker: OLIVIA }, { ...MAIL, opened: true }];
  assert.deepEqual(await closedReads(alone(["eml_1"]), [was], q), [was]);
  assert.deepEqual(closedToAsker(alone(["eml_1"]), [was], OLIVIA), [was]);
  assert.deepEqual(await closedReads(alone([]), [was], q), []);
  assert.deepEqual(closedToAsker(alone([]), [was], OLIVIA), []);
});

test("what an agent was let into and its person never was is told as before", async () => {
  assert.deepEqual(await closedReads(alone(["eml_1"]), [MAIL], { threadId: "thr_own", asker: OLIVIA }), []);
});

test("words kept for the person alone are held to what is closed to them now, and no yes of theirs is asked for it", async () => {
  const was = { ...MAIL, opened: true };
  for (const [shut, closed] of [[["eml_1"], true], [[], false]] as const) {
    const ctx = alone(shut);
    assert.equal(await anyClosed(ctx, [was], [OLIVIA], OLIVIA), closed);
    assert.equal(await theirsToGive(ctx, [was], OLIVIA), !closed);
  }
  assert.equal(await theirsToGive(alone([]), [{ ...MAIL, others: true }], OLIVIA), false, "it was read for somebody else");
});

test("when it is known which fields were read, only those are asked about", async () => {
  const asked: unknown[] = [];
  const deps = (sees: boolean): ClosedDeps => ({
    call: async () => ({}),
    mayAll: (_who, _action, r) => (r.fieldsOnly === true ? (asked.push(r.fields), sees) : true),
    nothingMissing: () => assert.fail("the whole record is not asked about"),
  });
  const pay = { type: "record", id: "rec_deal", fields: ["pay"] };
  assert.equal(await closedFor(deps(false), pay, ["usr_noah"], OLIVIA), true);
  assert.equal(await closedFor(deps(true), pay, ["usr_noah"], OLIVIA), false);
  assert.deepEqual(asked, [["pay"], ["pay"]]);
});
