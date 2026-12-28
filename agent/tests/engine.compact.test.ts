// Compaction is the engine's, one path (team/v1/DESIGN-one-engine.md slice 5): the person's Compact and the automatic one at 80 percent both shorten the stored log of the
// session and leave the same mark, with "keep" at the head of the summary; the next step of the chat, on any key port, reads from the mark. A log with nothing to drop and a
// session with no log say so, and the compactor (modules/engine/compact.ts) then writes Vyre's summary instead.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import type { LogRow, SessionStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { compact } from "../src/drivers/api/messages.ts";
import type { Msg } from "../src/drivers/api/types.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent, StoredMessage, TurnInput } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];
const ANSWER: FakeStep = { text: ["Noted."], inputTokens: 100, outputTokens: 2 };

function open(p: (typeof PORTS)[number], store?: SessionStore) {
  const f = fakeFetch(() => keyWire(p.wire, ANSWER));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), ...(store ? { store } : {}) }, spec(p.model));
  return { session, requests: f.requests as Recorded[] };
}
async function all(it: AsyncIterable<DriverEvent>): Promise<DriverEvent[]> {
  const out: DriverEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}
/** What a load reads: the rows from the newest mark on (the SQL store also deletes those before it). */
function loaded(store: ReturnType<typeof createMemoryStore>): LogRow[] {
  const all = [...store.rows.values()][0] ?? [];
  let from = 0;
  all.forEach((r, i) => {
    if (r.kind === "mark") from = i;
  });
  return all.slice(from);
}
const compactInput = (model: string, keep: string): TurnInput => ({ ...turnInput(model, []), trigger: null, compact: { keep } });

/** A chat of `n` exchanges, each long enough that half of it is worth shortening. */
function chat(n: number): StoredMessage[] {
  const out: StoredMessage[] = [];
  for (let i = 0; i < n; i++) {
    out.push(msg(2 * i + 1, "dana", `Question ${i}: ${"about the lease and its terms ".repeat(20)}`));
    out.push(msg(2 * i + 2, "intake", `Answer ${i}: ${"the lease says this and that ".repeat(20)}`, "agent"));
  }
  return out;
}

test("the person's Compact shortens the stored log with what they keep at the head, and the next step on every key port reads from it", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const { session, requests } = open(p, store);
    const history = [...chat(6), msg(13, "dana", "And the deposit?")];
    await all(session.send(turnInput(p.model, history)));
    const sent = requests.length;
    const got = await all(session.send(compactInput(p.model, "the lease dates")));
    assert.equal(requests.length, sent, `${p.wire}: a compact asks the model nothing (no summarize given: the extractive summary)`);
    const block = got.find((e) => e.type === "block") as { kind: string; payload: { before: number; after: number } } | undefined;
    assert.equal(block?.kind, "compacted", p.wire);
    assert.ok(block!.payload.after < block!.payload.before, `${p.wire}: ${JSON.stringify(block!.payload)}`);
    assert.equal(got.at(-1)?.type, "done", p.wire);
    const rows = loaded(store);
    assert.equal(rows.length, 1, `${p.wire}: the compact is one mark, and a load reads from it`);
    const mark = rows[0] as Extract<LogRow, { kind: "mark" }>;
    assert.equal(mark.kind, "mark", p.wire);
    assert.equal(mark.chatSeq, 13, `${p.wire}: it covers the chat up to the last message the log was given`);
    const head = mark.base[0];
    assert.ok(head?.role === "user" && head.text.includes("The person asked to keep this through every compaction: the lease dates"), p.wire);
    // the next turn reads from the mark
    await all(session.send(turnInput(p.model, [...history, msg(14, "intake", "Noted.", "agent"), msg(15, "dana", "Thanks.")])));
    const body = JSON.stringify(requests.at(-1)?.body);
    assert.ok(body.includes("Earlier in this conversation (shortened"), p.wire);
    assert.ok(body.includes("Thanks."), p.wire);
    assert.ok(!body.includes(`Answer 0: ${"the lease says this and that ".repeat(10)}`), `${p.wire}: an older reply is in the summary only (its first 200 characters)`);
  }
});

test("a log with nothing to shorten, or none at all, says so and changes nothing", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const empty = open(p, store);
    const e1 = await all(empty.session.send(compactInput(p.model, "")));
    assert.deepEqual(e1.map((e) => (e as { code?: string }).code ?? e.type), ["engine.nothing_to_compact"], p.wire);
    assert.equal(store.rows.size, 0, p.wire);
    const none = open(p);
    const e2 = await all(none.session.send(compactInput(p.model, "")));
    assert.deepEqual(e2.map((e) => (e as { code?: string }).code ?? e.type), ["engine.compact_unsupported"], p.wire);
    assert.equal(none.requests.length, 0, p.wire);
  }
});

test("one path: a second Compact shortens what the first left, and the next step reads only from the newest mark", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  const { session, requests } = open(p, store);
  let history = [...chat(6), msg(13, "dana", "And now?")];
  await all(session.send(turnInput(p.model, history)));
  await all(session.send(compactInput(p.model, "the dates")));
  history = [...history, msg(14, "intake", "Noted.", "agent"), ...chat(12).slice(12).filter((m) => m.author.kind === "person").map((m, i) => ({ ...m, id: `msg_${15 + i}`, threadSeq: 15 + i })), msg(21, "dana", "Next?")];
  await all(session.send(turnInput(p.model, history)));
  const got = await all(session.send(compactInput(p.model, "the deposit")));
  assert.equal(got.at(-1)?.type, "done");
  const rows = loaded(store);
  assert.equal(rows.length, 1);
  const head = (rows[0] as Extract<LogRow, { kind: "mark" }>).base[0];
  assert.ok(head?.role === "user" && head.text.includes("keep this through every compaction: the deposit"));
  await all(session.send(turnInput(p.model, [...history, msg(22, "intake", "Noted.", "agent"), msg(23, "dana", "Done?")])));
  const body = JSON.stringify(requests.at(-1)?.body);
  // the newest summary heads the conversation; the first one is carried inside it, without its own line of what to keep
  assert.equal(body.split("keep this through every compaction: the deposit").length - 1, 1, "the newest summary, once");
  assert.ok(!body.includes("every compaction: the dates"), "what to keep is the newest wish only");
  assert.ok(body.indexOf("compaction: the deposit") >= 0, "and it is there, at the head");
  assert.ok(body.includes("Done?"));
});

test("a long chat with no stored log (every chat on the day this ships): Compact shortens the chat itself, and the next request reads from the mark", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const { session, requests } = open(p, store);
    const history = [...chat(6), msg(13, "dana", "And the deposit?")];
    const got = await all(session.send({ ...turnInput(p.model, history), trigger: null, compact: { keep: "the lease dates" } }));
    assert.equal(got.at(-1)?.type, "done", `${p.wire}: ${JSON.stringify(got)}`);
    assert.equal(requests.length, 0, `${p.wire}: no model step`);
    const rows = loaded(store);
    assert.equal(rows.length, 1, `${p.wire}: the log starts at the mark`);
    assert.equal(rows[0]?.kind, "mark", p.wire);
    await all(session.send(turnInput(p.model, [...history, msg(14, "dana", "Thanks.")])));
    const body = JSON.stringify(requests.at(-1)?.body);
    assert.ok(body.includes("Earlier in this conversation (shortened"), `${p.wire}: the next request reads from the mark`);
    assert.ok(!body.includes(`Answer 0: ${"the lease says this and that ".repeat(10)}`), `${p.wire}: not the whole chat again`);
  }
});

test("a store that cannot be written: Compact says so in a plain line and does not throw", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  const { session } = open(p, store);
  const history = [...chat(6), msg(13, "dana", "And the deposit?")];
  await all(session.send(turnInput(p.model, history))); // a log the compact goes on from
  // then the disk fills
  store.append = () => {
    throw new Error("disk full");
  };
  let got: DriverEvent[] = [];
  let threw: unknown = null;
  try {
    got = await all(session.send({ ...turnInput(p.model, history), trigger: null, compact: { keep: "" } }));
  } catch (e) {
    threw = e;
  }
  assert.equal(threw, null, "the generator does not throw");
  const err = got.find((e) => e.type === "error") as { code?: string; message?: string } | undefined;
  assert.equal(err?.code, "engine.compact_failed");
  assert.match(err?.message ?? "", /could not be compacted.*Nothing changed; try again\./);
});

test("what the person asked first, a long wish and what an earlier summary said all survive being shortened again and again, and the summary stays small", () => {
  const user = (text: string): Msg => ({ role: "user", text });
  const said = (text: string): Msg => ({ role: "assistant", text, calls: [] });
  const wish = `Build the booking page. ${"Mind every detail of the form. ".repeat(20)}END OF THE WISH`;
  let messages: Msg[] = [user(wish), said("I start."), user("Use green, not blue."), said("Changed to green.")];
  const shorten = async (): Promise<string> => {
    const c = await compact(0, messages, 200_000, undefined, "", true);
    messages = c.messages;
    const head = messages[0];
    assert.ok(head?.role === "user" && messages.length === 1);
    return head.text;
  };
  return (async () => {
    for (let round = 1; round <= 40; round++) {
      const text = await shorten();
      assert.ok(text.includes("END OF THE WISH"), `round ${round}: the first ask, whole`);
      assert.ok(round > 5 || text.includes("Use green, not blue."), `round ${round}: a correction made before an earlier summary`);
      if (round > 1) assert.ok(text.includes(`Step ${round - 1} is checked`), `round ${round}: where the work stood`);
      assert.ok(text.length < 40_000, `round ${round}: ${text.length} characters`);
      messages.push(user(`Next ${round}. ${"more words ".repeat(150)}`), said(`Step ${round} is checked`));
    }
  })();
});

test("on a small window the summary does not fill the window again", async () => {
  const messages: Msg[] = [];
  for (let i = 0; i < 12; i++) messages.push({ role: "user", text: `Ask ${i} ${"word ".repeat(600)}` }, { role: "assistant", text: "Done.", calls: [] });
  const c = await compact(1_000, messages, 8_000);
  assert.ok(c.dropped > 0);
  const head = c.messages[0];
  assert.ok(head?.role === "user" && head.text.length / 4 < 8_000 * 0.5, `${head?.role === "user" ? head.text.length : 0} characters`);
});

test("a wish made in the middle of a job with very many steps outlives every later shortening", async () => {
  let messages: Msg[] = [
    { role: "user", text: "Build the booking page." },
    { role: "assistant", text: "I start.", calls: [] },
  ];
  for (let round = 1; round <= 6; round++) {
    for (let i = 0; i < 150; i++)
      messages.push(
        { role: "assistant", text: "", calls: [{ id: `c${i}`, name: "files_read", input: { path: "x".repeat(300) } }] },
        { role: "tool", id: `c${i}`, name: "files_read", ok: true, content: "y".repeat(500) } as Msg,
      );
    if (round === 1)
      messages.push({ role: "user", text: "Use green, not blue." }, { role: "assistant", text: "Yes.", calls: [] });
    messages = (await compact(0, messages, 200_000, undefined, "", true)).messages;
    const head = messages[0];
    assert.ok(head?.role === "user" && head.text.includes("Build the booking page."), `round ${round}: the first ask`);
    assert.ok(head.text.includes("Use green, not blue."), `round ${round}: the wish in the middle`);
    assert.ok(head.text.length < 100_000, `round ${round}: ${head.text.length} characters`);
  }
});
