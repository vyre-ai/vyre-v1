// A task or file the reader may not open is not named to them by anything that reads messages back: the catch-up summary, the newest line in a list, and reading further back.
import test from "node:test";
import assert from "node:assert/strict";
import { questionBody } from "../../../lib/helper-result.ts";
import { handlers } from "../handlers/index.ts";
import { MAYA, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

interface Line { preview?: string }
interface Out { channel: { mainThreadId: string }; thread: { threadId: string }; message: { messageId: string }; today: Line[]; threads: Line[]; messages: Array<{ kind: string }>; tasks: unknown; unread: number }
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<Out>>;
let n = 0;
const key = (): string => `rl-${++n}`;

/** A channel with a task named in it and in a reply thread. `level` is what the reader may do with that task. */
async function world(level: () => string) {
  let asked = 0;
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "tasks.create": () => ({ task: { id: "tsk_1" } }),
      "access.reach": (input) => {
        asked++;
        return { items: (input["items"] as object[]).map((x) => ({ ...x, level: level() })) };
      },
    },
  });
  const main = (await h["channels.create"]!(hn.ctx, { name: "intake", visibility: "public", memberIds: [MAYA], agentIds: [], idempotencyKey: key() })).channel.mainThreadId as string;
  const say = async (threadId: string, body: string): Promise<string> => (await h["chat.post"]!(hn.person(MAYA), { threadId, body, idempotencyKey: key() })).message.messageId as string;
  const job = await say(main, "Fire Bob now");
  const reply = (await h["chat.thread"]!(hn.ctx, { threadId: main, messageId: job, idempotencyKey: key() })).thread.threadId as string;
  const inReply = await say(reply, "Fire Ann too");
  hn.advance(1000);
  await h["chat.make_task"]!(hn.person(MAYA), { threadId: reply, messageId: inReply, idempotencyKey: key() });
  hn.advance(1000);
  await h["chat.make_task"]!(hn.person(MAYA), { threadId: main, messageId: job, idempotencyKey: key() });
  return { hn, main, reply, asked: () => asked };
}

/** Everything the server says about the two task lines, without the words a person typed themselves. */
async function readBack(w: Awaited<ReturnType<typeof world>>) {
  const { hn, main, reply } = w;
  const caught = await h["chat.catch_up"]!(hn.ctx, { threadId: main });
  const recent = await h["chat.recent"]!(hn.ctx, {});
  const listed = await h["threads.list"]!(hn.ctx, { parentThreadId: main });
  const back = await h["chat.history.page"]!(hn.ctx, { threadId: main, before: 1000, limit: 100 });
  const lines = [...recent.today].map((r) => r.preview).concat(listed.threads.map((t) => t.preview));
  const cards = back.messages.filter((m) => m.kind === "system");
  return { tasks: JSON.stringify(caught.tasks), lines: JSON.stringify(lines), cards: JSON.stringify(cards), reply };
}

test("who may open a task reads its name in the summary, in the lists and further back", async () => {
  const w = await world(() => "view");
  const out = await readBack(w);
  assert.match(out.tasks, /Fire Bob now/);
  assert.match(out.lines, /Task created: Fire Bob now/);
  assert.match(out.lines, /Task created: Fire Ann too/);
  assert.match(out.cards, /Fire Bob now/);
});

test("who may no longer open it is not sent its name by any of them, also by a summary read before", async () => {
  let level = "view";
  const w = await world(() => level);
  await readBack(w);
  level = "none";
  const before = w.asked();
  const out = await readBack(w);
  assert.ok(w.asked() > before, "the check ran");
  assert.doesNotMatch(out.tasks, /Fire/, "the catch-up summary");
  assert.doesNotMatch(out.lines, /Fire/, "the newest line in a list");
  assert.doesNotMatch(out.cards, /Fire/, "reading further back");
});

test("a person catching up before anyone has read a chat gets an answer", async () => {
  const hn = harness();
  const main = (await h["channels.create"]!(hn.ctx, { name: "new", visibility: "public", memberIds: [], agentIds: [], idempotencyKey: key() })).channel.mainThreadId as string;
  assert.equal((await h["chat.catch_up"]!(hn.ctx, { threadId: main })).unread, 0);
});

test("a helper's question in a thread is its own words in the list of threads, without the lines written for the agent", async () => {
  const { hn, main, reply } = await world(() => "view");
  hn.advance(1000);
  await h["chat.post"]!(hn.person(MAYA), { threadId: reply, body: questionBody("Read the page", "Which year?"), idempotencyKey: key() });
  const listed = await h["threads.list"]!(hn.ctx, { parentThreadId: main });
  assert.deepEqual(listed.threads.map((t) => t.preview), ['Helper "Read the page" asks. Which year?']);
});
