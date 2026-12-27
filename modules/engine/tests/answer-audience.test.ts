// The audience check at the answer-posting step (agent-visibility gap 6): what a turn's tools read is compared against everyone who reads the chat. An answer built on something one of them may not
// open goes to the asker privately and the chat gets one line; an answer everyone may see is posted as it is. A check that cannot be made shares nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { NOT_ANY_MORE, PRIVATELY, screenAnswer, NOT_FOR_YOU } from "../answer-audience.ts";
import type { AnswerAudienceDeps } from "../answer-audience.ts";
import { hasReads, noteRead, takeReads } from "../../../host/src/seams/answer-reads.ts";
import { keepReadsIn } from "../../../host/src/seams/answer-kept.ts";

const DANA = "usr_dana",
  MAYA = "usr_maya",
  GUS = "usr_gus",
  AGENT = "agt_x";
const person = (id: string) => ({ kind: "person", id });

function deps(o: {
  members: string[];
  channel?: "invite" | "public";
  /** a chat open to everybody who sees project prj_1 */
  project?: boolean;
  /** the chat an agent answers a comment on this record from; `under`: a chat it opened there */
  commentsOn?: string;
  under?: boolean;
  closedTo?: Record<string, string[]>;
  /** the records each person opens with a field missing */
  lacks?: Record<string, string[]>;
  space?: string[];
  /** the door's list of the whole company; null: it has none */
  everyone?: (() => string[]) | null;
  noMayAll?: boolean;
  postFails?: boolean;
  agentClass?: string;
}) {
  const posts: Array<{ agentId: string; threadId: string; from?: string; body: string; actingFor?: string }> = [];
  const asked: string[] = [];
  let n = 0;
  const d: AnswerAudienceDeps = {
    async call(cap, input, as) {
      asked.push(`${cap}:${as ?? ""}`);
      if (cap === "threads.get" && o.under && (input as { threadId: string }).threadId !== "thr_ask")
        return { thread: { kind: "chat", parentThreadId: "thr_ask", members: o.members.map(person) } };
      if (cap === "threads.get" && o.commentsOn)
        return { thread: { kind: "ask", recordId: o.commentsOn, starter: o.members[0], members: o.members.map(person) } };
      if (cap === "threads.get")
        return {
          thread: o.channel
            ? { kind: "channel", channelId: "chn_1", members: [] }
            : {
                kind: "chat",
                starter: o.members[0],
                members: o.members.map(person),
                ...(o.project ? { projectId: "prj_1", reach: "project" } : {}),
              },
        };
      if (cap === "channels.get") return { channel: { visibility: o.channel, members: o.members.map(person) } };
      if (cap === "chat.start") return { thread: { threadId: "thr_private" } };
      if (cap === "agents.share_class") {
        if (!o.agentClass) throw new Error("no such agent");
        return { class: o.agentClass, ownerId: DANA, people: [] };
      }
      throw new Error(`unexpected ${cap}`);
    },
    ...(o.noMayAll
      ? {}
      : { mayAll: (people, _a, r) => people.every((p) => !(o.closedTo?.[p] ?? []).includes(`${r.type}:${r.id}`)) }),
    readsChat: () => true,
    nothingMissing: (people, r, askers) => people.every((p) => !(o.lacks?.[p] ?? []).includes(r.id!) || (askers.length > 0 && askers.every((a) => (o.lacks?.[a] ?? []).includes(r.id!)))),
    ...(o.everyone === null ? {} : { everyone: o.everyone ?? (() => o.space ?? o.members) }),
    postAs: async (agentId, post) => {
      if (o.postFails) throw new Error("down");
      posts.push({
        agentId,
        threadId: post.threadId,
        ...(post.from ? { from: post.from } : {}),
        body: post.body,
        ...(post.actingFor ? { actingFor: post.actingFor } : {}),
      });
      return {};
    },
    newId: () => `msg_brg${++n}`,
  };
  return { d, posts, asked };
}
const reply = "The Henderson file says the walk-away number is 310k.";
const read = (thread: string, type: string, id: string) =>
  noteRead({ thread, agent: AGENT, asker: DANA, resource: { type, id } });

test("an answer built on a record Gus may not open goes to Dana privately; the chat gets one line", async () => {
  const w = deps({ members: [DANA, MAYA, GUS], channel: "invite", closedTo: { [GUS]: ["record:rec_h"] } });
  read("thr_a", "record", "rec_h");
  read("thr_a", "space", "spc_1");
  const s = await screenAnswer(w.d, { threadId: "thr_a", agentId: AGENT, asker: DANA, reply });
  assert.equal(s.withheld, true);
  assert.equal(s.body, PRIVATELY);
  assert.deepEqual(s.closed, [{ type: "record", id: "rec_h" }]);
  assert.deepEqual(
    w.posts,
    [{ agentId: AGENT, threadId: "thr_private", from: "thr_a", body: reply, actingFor: DANA }],
    "the whole answer, in Dana's own chat with the agent",
  );
  assert.ok(w.asked.includes(`chat.start:${DANA}`), "the private chat is Dana's");
  assert.equal(hasReads("thr_a", AGENT, DANA), true, "the chat still holds what was read");
});

test("when everyone in the chat may open what was read, the answer is posted as it is", async () => {
  const w = deps({ members: [DANA, MAYA], channel: "invite", closedTo: { [GUS]: ["record:rec_h"] } });
  read("thr_b", "record", "rec_h");
  const s = await screenAnswer(w.d, { threadId: "thr_b", agentId: AGENT, asker: DANA, reply });
  assert.deepEqual(s, { body: reply, withheld: false, closed: [] });
  assert.equal(w.posts.length, 0);
});

test("a turn that read nothing, and a chat only Dana reads, are posted as they are", async () => {
  const w = deps({ members: [DANA, GUS], closedTo: { [GUS]: ["record:rec_h"] } });
  assert.equal((await screenAnswer(w.d, { threadId: "thr_c", agentId: AGENT, asker: DANA, reply })).withheld, false);
  const alone = deps({ members: [DANA], closedTo: { [GUS]: ["record:rec_h"] } });
  read("thr_d", "record", "rec_h");
  assert.equal(
    (await screenAnswer(alone.d, { threadId: "thr_d", agentId: AGENT, asker: DANA, reply })).withheld,
    false,
  );
});

test("a public channel is read by the whole Space: everyone in it is checked, not only those present", async () => {
  const w = deps({
    members: [DANA, MAYA],
    channel: "public",
    space: [DANA, MAYA, GUS],
    closedTo: { [GUS]: ["file:fil_1"] },
  });
  read("thr_e", "file", "fil_1");
  const s = await screenAnswer(w.d, { threadId: "thr_e", agentId: AGENT, asker: DANA, reply });
  assert.equal(s.withheld, true);
  assert.ok(!w.asked.some((x) => x.startsWith("access.principals.list")), "a list the caller asks for holds only whom the caller may see");
});

test("an answer to a comment on a record: whoever reads it there can open that record, so a guest who can not does not hold it back", async () => {
  const commentsOn = "rec_h", space = [DANA, MAYA, GUS];
  const withheld = async (thread: string, reads: Array<[string, string]>, o: Partial<Parameters<typeof deps>[0]> = {}): Promise<boolean> => {
    for (const [type, id] of reads) read(thread, type, id);
    const w = deps({ members: [DANA], commentsOn, space, closedTo: { [GUS]: ["record:rec_h", "record:rec_other", "file:rec_h"] }, ...o });
    return (await screenAnswer(w.d, { threadId: thread, agentId: AGENT, asker: DANA, reply })).withheld;
  };
  assert.equal(await withheld("thr_c1", [["record", "rec_h"]]), false, "the record itself");
  assert.equal(await withheld("thr_c2", [["record", "rec_h"]], { under: true }), false, "from a chat the agent opened there");
  // everything else is judged for the whole company, as before
  assert.equal(await withheld("thr_c3", [["record", "rec_h"], ["record", "rec_other"]]), true, "another record somebody may not open");
  assert.equal(await withheld("thr_c4", [["file", "rec_h"]]), true, "only the record, not another kind of thing with its id");
  // the people of the chat itself read the answer there too
  assert.equal(await withheld("thr_c5", [["record", "rec_h"]], { members: [DANA, MAYA], closedTo: { [MAYA]: ["record:rec_h"] } }), true, "somebody in the chat who may not open the record");
  assert.equal(await withheld("thr_c6", [["record", "rec_h"]], { everyone: null }), true, "nobody can say who is in the company");
});

test("a field of the record that is hidden from somebody who reads the answer keeps it private, in a comment and in a shared chat", async () => {
  const space = [DANA, MAYA, GUS];
  const withheld = async (thread: string, o: Parameters<typeof deps>[0]): Promise<boolean> => {
    read(thread, "record", "rec_h");
    return (await screenAnswer(deps(o).d, { threadId: thread, agentId: AGENT, asker: DANA, reply })).withheld;
  };
  const comment = { members: [DANA], commentsOn: "rec_h", space };
  assert.equal(await withheld("thr_h1", { ...comment, lacks: { [MAYA]: ["rec_h"] } }), true, "a comment, no guest");
  assert.equal(await withheld("thr_h2", { ...comment, lacks: { [MAYA]: ["rec_h"] }, closedTo: { [GUS]: ["record:rec_h"] } }), true, "a comment, with a guest who can not open the record");
  assert.equal(await withheld("thr_h3", { ...comment, lacks: { [MAYA]: ["rec_other"] } }), false, "a field of another record");
  const chat = { members: [DANA, MAYA], space };
  assert.equal(await withheld("thr_h4", { ...chat, lacks: { [MAYA]: ["rec_h"] } }), true, "a shared chat");
  assert.equal(await withheld("thr_h5", { ...chat, lacks: { [GUS]: ["rec_h"] } }), false, "somebody who is not in the chat");
  assert.equal(await withheld("thr_h6", { ...chat, lacks: { [DANA]: ["rec_h"], [MAYA]: ["rec_h"] } }), false, "the person asking does not see it either, so the agent never read it");
  // first read for Dana, who sees the field; then Maya, who does not, asks about the same record in the same chat
  read("thr_h7", "record", "rec_h");
  noteRead({ thread: "thr_h7", agent: AGENT, asker: MAYA, resource: { type: "record", id: "rec_h" } });
  const w = deps({ ...chat, lacks: { [MAYA]: ["rec_h"], [GUS]: ["rec_h"] } });
  const s = await screenAnswer(w.d, { threadId: "thr_h7", agentId: AGENT, asker: MAYA, reply });
  assert.deepEqual([s.body, w.posts.length], [NOT_FOR_YOU, 0], "Maya gets nothing of it, also not privately");
});

test("when nobody can say who reads the chat, it counts as closed; a company of one is not that", async () => {
  const ask = async (thread: string, o: Parameters<typeof deps>[0]) => {
    read(thread, "record", "rec_h");
    return (await screenAnswer(deps(o).d, { threadId: thread, agentId: AGENT, asker: DANA, reply })).withheld;
  };
  const down = () => {
    throw new Error("access is being read again");
  };
  for (const [i, everyone] of [null, down, () => []].entries()) {
    assert.equal(await ask(`thr_u${i}`, { members: [DANA, MAYA], channel: "public", everyone }), true, `public channel ${i}`);
    assert.equal(await ask(`thr_v${i}`, { members: [DANA], project: true, everyone }), true, `chat of a project ${i}`);
  }
  assert.equal(await ask("thr_w", { members: [], channel: "invite" }), true, "an invited channel whose people did not come back");
  assert.equal(await ask("thr_x", { members: [DANA], channel: "public", everyone: () => [DANA] }), false, "Dana is the whole company");
});

test("a check that cannot be made shares nothing: no per-person answer, or no private chat to send it to", async () => {
  const w = deps({ members: [DANA, MAYA], noMayAll: true });
  read("thr_f", "record", "rec_h");
  assert.equal((await screenAnswer(w.d, { threadId: "thr_f", agentId: AGENT, asker: DANA, reply })).body, PRIVATELY);
  const down = deps({ members: [DANA, MAYA], closedTo: { [MAYA]: ["record:rec_h"] }, postFails: true });
  read("thr_g", "record", "rec_h");
  await assert.rejects(
    screenAnswer(down.d, { threadId: "thr_g", agentId: AGENT, asker: DANA, reply }),
    "the engine then posts ANSWER_HELD, never the answer",
  );
  assert.deepEqual(takeReads("thr_g", AGENT, DANA), [{ type: "record", id: "rec_h" }], "a failed answer forgets nothing");
});

test("a later answer in the same chat still rests on what was read before", async () => {
  const w = deps({ members: [DANA, MAYA], closedTo: { [MAYA]: ["record:rec_h"] } });
  read("thr_later", "record", "rec_h");
  await screenAnswer(w.d, { threadId: "thr_later", agentId: AGENT, asker: DANA, reply });
  const s = await screenAnswer(w.d, { threadId: "thr_later", agentId: AGENT, asker: DANA, reply: "As I said, 310k." });
  assert.equal(s.withheld, true);
  assert.equal(s.body, PRIVATELY);
});

test("someone else asking next, who may not open it, gets nothing of it, not even privately", async () => {
  const w = deps({ members: [DANA, MAYA], closedTo: { [MAYA]: ["record:rec_h"] } });
  read("thr_next", "record", "rec_h");
  await screenAnswer(w.d, { threadId: "thr_next", agentId: AGENT, asker: DANA, reply });
  const before = w.posts.length;
  const s = await screenAnswer(w.d, { threadId: "thr_next", agentId: AGENT, asker: MAYA, reply: "310k." });
  assert.equal(s.withheld, true);
  assert.equal(s.body, NOT_FOR_YOU);
  assert.equal(w.posts.length, before, "no private copy to someone who may not open it");
});

// ---- review S1 (12 Nov): what an agent read with no computer named is judged by what it really was

test("a channel answer after the agent read the person's own Chrome (inMyChrome) goes to the asker privately: nobody else may open that computer", async () => {
  // the kernel answers "no" for every person on the computer "my-chrome": it is no resource of the Space; here the stand-in says the same
  const w = deps({
    members: [DANA, MAYA, GUS],
    channel: "public",
    closedTo: { [MAYA]: ["computer:my-chrome"], [GUS]: ["computer:my-chrome"] },
  });
  read("thr_s1", "computer", "my-chrome");
  const s = await screenAnswer(w.d, { threadId: "thr_s1", agentId: AGENT, asker: DANA, reply });
  assert.equal(s.withheld, true);
  assert.deepEqual(s.closed, [{ type: "computer", id: "my-chrome" }]);
});

test("a team agent browses and answers in a channel: shared when every reader may ask it, private when one may not (lead, 12 Nov)", async () => {
  const open = deps({ members: [DANA, MAYA, GUS], channel: "invite", agentClass: "space" });
  read("thr_s2", "browser_profile", AGENT);
  assert.equal(
    (await screenAnswer(open.d, { threadId: "thr_s2", agentId: AGENT, asker: DANA, reply })).withheld,
    false,
    "everyone there may ask the agent: shared",
  );
  assert.ok(!open.asked.some((a) => a.startsWith("computers.browser.profiles")), "no call per reader: one kernel pass");
  const closed = deps({
    members: [DANA, MAYA, GUS],
    channel: "invite",
    agentClass: "shared",
    closedTo: { [GUS]: [`agent:${AGENT}`] },
  });
  read("thr_s3", "browser_profile", AGENT);
  const s = await screenAnswer(closed.d, { threadId: "thr_s3", agentId: AGENT, asker: DANA, reply });
  assert.equal(s.withheld, true, "Gus may not ask it: private to the asker");
  assert.deepEqual(s.closed, [{ type: "browser_profile", id: AGENT }]);
});

test("an Assistant's or a private agent's browser read in a channel stays private, and so does one whose agent cannot be read", async () => {
  for (const agentClass of ["personal", "private", undefined]) {
    const w = deps({ members: [DANA, MAYA], channel: "public", ...(agentClass ? { agentClass } : {}) });
    read("thr_s5", "browser_profile", AGENT);
    assert.equal(
      (await screenAnswer(w.d, { threadId: "thr_s5", agentId: AGENT, asker: DANA, reply })).withheld,
      true,
      String(agentClass),
    );
  }
});

test("nothing built on a read the gateway could not place (the agent's own computer, id left out) is ever shared", async () => {
  const w = deps({ members: [DANA, MAYA], channel: "invite" });
  read("thr_s4", "*", "");
  assert.equal((await screenAnswer(w.d, { threadId: "thr_s4", agentId: AGENT, asker: DANA, reply })).withheld, true);
});

test("a chat open to its project is checked against everybody who sees the project, and nobody else", async () => {
  const base = { members: [DANA], project: true, space: [DANA, MAYA, GUS] };
  // Gus does not see the project, so what is closed to him does not matter; Maya does
  const fine = deps({ ...base, closedTo: { [GUS]: ["project:prj_1", "record:rec_h"] } });
  read("thr_p1", "record", "rec_h");
  assert.equal((await screenAnswer(fine.d, { threadId: "thr_p1", agentId: AGENT, asker: DANA, reply })).withheld, false);
  const shut = deps({ ...base, closedTo: { [GUS]: ["project:prj_1"], [MAYA]: ["record:rec_h"] } });
  read("thr_p2", "record", "rec_h");
  const s = await screenAnswer(shut.d, { threadId: "thr_p2", agentId: AGENT, asker: DANA, reply });
  assert.equal(s.withheld, true, "Maya reads the chat through the project and may not open the record");
  assert.equal(s.body, PRIVATELY);
});

test("words that are not finished are checked without using up the turn's reads: the finished answer is still checked", async () => {
  const w = deps({ members: [DANA, GUS], channel: "invite", closedTo: { [GUS]: ["record:rec_h"] } });
  read("thr_keep", "record", "rec_h");
  assert.equal((await screenAnswer(w.d, { threadId: "thr_keep", agentId: AGENT, asker: DANA, reply, keep: true })).withheld, true);
  assert.equal((await screenAnswer(w.d, { threadId: "thr_keep", agentId: AGENT, asker: DANA, reply })).withheld, true);
});

test("a mail read for Dana while she could open it, and closed to her since, is not told to her, in her own chat or privately", async (t) => {
  t.after(() => keepReadsIn(null));
  keepReadsIn(null, () => true);
  for (const members of [[DANA], [DANA, GUS]]) {
    const thread = `thr_shut_${members.length}`;
    read(thread, "mail_message", "eml_1");
    const open = deps({ members });
    assert.equal((await screenAnswer(open.d, { threadId: thread, agentId: AGENT, asker: DANA, reply })).withheld, false);
    const shut = deps({ members, closedTo: { [DANA]: ["mail_message:eml_1"], [GUS]: ["mail_message:eml_1"] } });
    const s = await screenAnswer(shut.d, { threadId: thread, agentId: AGENT, asker: DANA, reply });
    assert.equal(s.body, NOT_ANY_MORE);
    assert.equal(shut.posts.length, 0);
  }
});

test("Vyre's line about a held-back answer goes with the private copy, and to nobody when there is no copy", async () => {
  const sent: unknown[] = [];
  const w = deps({ members: [DANA, MAYA], closedTo: { [MAYA]: ["record:rec_l"] } });
  const d = { ...w.d, postAs: async (_a: string, post: { blocks: unknown[] }) => void sent.push(post.blocks) } as AnswerAudienceDeps;
  read("thr_line", "record", "rec_l");
  await screenAnswer(d, { threadId: "thr_line", agentId: AGENT, asker: DANA, reply, line: "Not found in Vyre: x." });
  assert.deepEqual(sent, [[{ type: "turn_status", v: 1, data: { state: "note", text: "Not found in Vyre: x." } }]]);
  assert.equal((await screenAnswer(d, { threadId: "thr_line", agentId: AGENT, asker: MAYA, reply, line: "Not found in Vyre: x." })).body, NOT_FOR_YOU);
  assert.equal(sent.length, 1);
});
