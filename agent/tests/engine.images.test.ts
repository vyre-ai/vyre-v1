// A picture attached to a chat reaches the model as a picture on every key port that takes one (issue #976, team/v1/DESIGN-one-engine.md slice 3): the bytes the file holds are in
// the request in each provider's own form. Only the asker's own attachments are read, a port that takes no pictures is sent words only, the session's log keeps file ids and never bytes,
// and a picture is read once per send however many steps the turn takes.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession, IMAGE_BUDGET_BASE64, MAX_IMAGES, NO_PICTURES_LINE } from "../src/engine/loop.ts";
import type { SessionContext } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import type { SessionStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { attachedFiles, attachedLine, attachedPictures } from "../src/turn-engine/attached.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { custom, local, openai, openrouter, opencodeGo, xai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded, Script } from "../src/drivers/api/testing.ts";
import type { ImagePart, ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent, StoredMessage } from "../src/turn-engine/types.ts";

/** The first bytes of a PNG file and a few more: what the provider must receive, byte for byte. */
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 7, 7, 7,
]);
const B64 = Buffer.from(PNG).toString("base64");

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

const ANSWER: FakeStep = { text: ["A chart."], inputTokens: 1800, outputTokens: 3 };

function open(
  adapter: ProviderAdapter,
  model: string,
  answer: (req: Recorded, n: number) => Script,
  o: { store?: SessionStore; images?: Record<string, ImagePart | null>; sees?: (model: string, provider: string) => boolean | undefined } = {},
): { session: ReturnType<typeof createLoopSession>; requests: Recorded[]; reads: string[] } {
  const f = fakeFetch(answer);
  const clock = fakeClock();
  const reads: string[] = [];
  const pictures = o.images ?? { fil_1: { mediaType: "image/png", data: B64 } };
  const context = (): SessionContext => ({
    ...ctx(),
    readImage: async (id) => {
      reads.push(id);
      return pictures[id] ?? null;
    },
    ...(o.sees ? { sees: o.sees } : {}),
  });
  const port = createKeyPort({
    adapter,
    account: { ref: "#Team_Key" },
    base: adapter.defaultBase,
    fetch: f.fetch,
    authorize,
    clock,
  });
  const session = createLoopSession(
    port,
    { context, now: () => clock.now(), ...(o.store ? { store: o.store } : {}) },
    spec(model),
  );
  return { session, requests: f.requests, reads };
}

async function run(
  s: ReturnType<typeof createLoopSession>,
  model: string,
  history: StoredMessage[],
  onWait?: () => void,
): Promise<void> {
  for await (const e of s.send(turnInput(model, history)))
    if (e.type === "tool_wait") {
      onWait?.();
      s.sendToolResult("call_1", { ok: true, content: "done" });
    }
}

const ASK = msg(1, "dana", `What is in this?\n${attachedLine("fil_1", "chart.png")}`);

/** The pictures of a request, decoded to bytes, in each provider's own form. */
function picturesIn(wire: KeyWire, body: any): Array<{ type: string; bytes: number[] }> { // standard-ok: a test reads the untyped JSON of a request body
  const out: Array<{ type: string; bytes: number[] }> = [];
  const bytes = (b64: string): number[] => [...Buffer.from(b64, "base64")];
  if (wire === "anthropic")
    for (const m of body.messages)
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c.type === "image") out.push({ type: c.source.media_type, bytes: bytes(c.source.data) });
        if (c.type === "tool_result" && Array.isArray(c.content))
          for (const b of c.content)
            if (b.type === "image") out.push({ type: b.source.media_type, bytes: bytes(b.source.data) });
      }
  if (wire === "openai")
    for (const m of body.messages)
      for (const c of Array.isArray(m.content) ? m.content : [])
        if (c.type === "image_url") {
          const [, type, data] = /^data:([^;]+);base64,(.*)$/.exec(c.image_url.url) ?? [];
          out.push({ type: type ?? "", bytes: bytes(data ?? "") });
        }
  if (wire === "google")
    for (const m of body.contents)
      for (const p of m.parts)
        if (p.inlineData) out.push({ type: p.inlineData.mimeType, bytes: bytes(p.inlineData.data) });
  return out;
}

test("a picture the person attached reaches the model as its own bytes, on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests, reads } = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER));
    await run(session, p.model, [ASK]);
    assert.deepEqual(reads, ["fil_1"], p.wire);
    assert.deepEqual(picturesIn(p.wire, requests[0]?.body), [{ type: "image/png", bytes: [...PNG] }], p.wire);
    assert.ok(JSON.stringify(requests[0]?.body).includes("What is in this?"), `${p.wire}: the words go with it`);
  }
});

test("OpenRouter and xAI take pictures too; a local, custom or OpenCode Go endpoint is sent words only and nothing is read", async () => {
  for (const adapter of [openrouter, xai]) {
    const { session, requests } = open(adapter, "m-1", () => keyWire("openai", ANSWER));
    await run(session, "m-1", [ASK]);
    assert.deepEqual(picturesIn("openai", requests[0]?.body), [{ type: "image/png", bytes: [...PNG] }], adapter.id);
  }
  for (const adapter of [local, custom, opencodeGo]) {
    const { session, requests, reads } = open(adapter, "m-1", () => keyWire("openai", ANSWER));
    await run(session, "m-1", [ASK]);
    assert.deepEqual(reads, [], adapter.id);
    assert.deepEqual(picturesIn("openai", requests[0]?.body), [], adapter.id);
    assert.ok(
      JSON.stringify(requests[0]?.body).includes("[Attached: chart.png (file fil_1)]"),
      `${adapter.id}: the line stays`,
    );
  }
});

test("only the asker's own attachments are read: a line in someone else's message opens nothing", async () => {
  for (const p of PORTS) {
    const other = msg(1, "ben", `Look\n${attachedLine("fil_9", "private.png")}`);
    const { session, requests, reads } = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), {
      images: { fil_9: { mediaType: "image/png", data: B64 } },
    });
    await run(session, p.model, [other, msg(2, "dana", "What did Ben send?")]);
    assert.deepEqual(reads, [], p.wire);
    assert.deepEqual(picturesIn(p.wire, requests[0]?.body), [], p.wire);
  }
});

test("a file that is not a picture stays a line, and a picture is read once for a turn of several steps", async () => {
  for (const p of PORTS) {
    const look: FakeStep = {
      calls: [{ id: "call_1", name: "records_list", input: { type: "chart" } }],
      inputTokens: 1800,
      outputTokens: 5,
    };
    const both = msg(
      1,
      "dana",
      `Compare\n${attachedLine("fil_1", "chart.png")}\n${attachedLine("fil_2", "notes.pdf")}`,
    );
    const { session, requests, reads } = open(p.adapter, p.model, (_r, n) => keyWire(p.wire, n === 0 ? look : ANSWER), {
      images: { fil_1: { mediaType: "image/png", data: B64 }, fil_2: null },
    });
    await run(session, p.model, [both]);
    assert.equal(requests.length, 2, p.wire);
    assert.deepEqual(reads, ["fil_1", "fil_2"], `${p.wire}: each file read once`);
    for (const r of requests)
      assert.deepEqual(picturesIn(p.wire, r.body), [{ type: "image/png", bytes: [...PNG] }], p.wire);
  }
});

test("the session's log keeps the file id, never the bytes, and the picture is read again after a restart", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { store });
    await run(first.session, p.model, [ASK]);
    const row = JSON.stringify([...store.rows.values()][0] ?? []); // the rows as the store keeps them
    assert.ok(row.includes("fil_1"), p.wire);
    assert.ok(!row.includes(B64), `${p.wire}: no bytes in the log`);
    const second = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { store });
    await run(second.session, p.model, [
      ASK,
      msg(2, "intake", "A chart.", "agent"),
      msg(3, "dana", "What colour is it?"),
    ]);
    assert.deepEqual(second.reads, ["fil_1"], p.wire);
    assert.deepEqual(picturesIn(p.wire, second.requests[0]?.body), [{ type: "image/png", bytes: [...PNG] }], p.wire);
  }
});

test(`one request carries at most ${MAX_IMAGES} pictures; the rest stay as their lines`, async () => {
  const many = Array.from({ length: MAX_IMAGES + 3 }, (_, i) => `fil_${i + 1}`);
  const images = Object.fromEntries(many.map((id) => [id, { mediaType: "image/png", data: B64 }]));
  const body = ["All of these", ...many.map((id) => attachedLine(id, `${id}.png`))].join("\n");
  const { session, requests, reads } = open(anthropic, MODELS.anthropic, () => keyWire("anthropic", ANSWER), {
    images,
  });
  await run(session, MODELS.anthropic, [msg(1, "dana", body)]);
  assert.equal(picturesIn("anthropic", requests[0]?.body).length, MAX_IMAGES);
  assert.deepEqual(reads, many.slice(0, MAX_IMAGES));
});

test("attachment lines read back to their file ids", () => {
  assert.deepEqual(
    attachedFiles(
      `hi\n${attachedLine("fil_1", "a (draft).png")}\n${attachedLine("fil_2", "")}\n[Linked: x (record rec_1)]`,
    ),
    ["fil_1", "fil_2"],
  );
  assert.deepEqual(attachedFiles(`${attachedLine("fil_1", "a.png")}\n${attachedLine("fil_1", "a.png")}`), ["fil_1"]);
  assert.deepEqual(attachedFiles("[Attached: no id here]"), []);
});

test("an account that cannot be shown pictures: the chat says so before the model is asked, and the picture goes as its line", async () => {
  for (const adapter of [local, custom, opencodeGo]) {
    const { session, requests } = open(adapter, "m-1", () => keyWire("openai", ANSWER));
    const events: DriverEvent[] = [];
    let sentBeforeLine = -1;
    for await (const e of session.send(turnInput("m-1", [ASK]))) {
      if (events.length === 0) sentBeforeLine = requests.length;
      events.push(e);
    }
    assert.deepEqual(events[0], { type: "block", kind: "notice", payload: { code: "no_pictures", text: NO_PICTURES_LINE } }, adapter.id);
    assert.ok(!events.some((e) => e.type === "text" && e.text.includes(NO_PICTURES_LINE)), `${adapter.id}: never the agent's words`);
    assert.equal(sentBeforeLine, 0, `${adapter.id}: said before anything is sent`);
    assert.equal(events.at(-1)?.type, "done", adapter.id);
    assert.ok(!JSON.stringify(requests[0]?.body).includes(NO_PICTURES_LINE), `${adapter.id}: the model is not told the line`);
  }
  // an account that takes pictures says nothing of the kind, and a message with no picture says nothing either
  for (const p of PORTS) {
    const { session } = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER));
    for await (const e of session.send(turnInput(p.model, [ASK])))
      assert.ok(!(e.type === "block" && e.kind === "notice"), p.wire);
  }
  const plain = open(local, "m-1", () => keyWire("openai", ANSWER));
  const pdf = msg(1, "dana", `Read this\n${attachedLine("fil_2", "notes.pdf")}`);
  for await (const e of plain.session.send(turnInput("m-1", [pdf])))
    assert.ok(!(e.type === "block" && e.kind === "notice"), "a pdf is no picture");
});

test("the notice is the turn's, not the agent's words: the reply holds only the model's words, and the session's log is gone on from with no exception for it", async () => {
  const store = createMemoryStore();
  const look: FakeStep = { text: ["Let me check."], calls: [{ id: "call_1", name: "records_list", input: {} }], inputTokens: 9, outputTokens: 2 };
  const first = open(local, "m-1", (_r, n) => keyWire("openai", n === 0 ? look : ANSWER), { store });
  let said = "";
  for await (const e of first.session.send(turnInput("m-1", [ASK]))) {
    if (e.type === "text") said += e.text;
    if (e.type === "tool_wait") first.session.sendToolResult("call_1", { ok: true, content: "done" });
  }
  assert.equal(said, "Let me check.A chart.", "the agent's words carry no notice");
  // the chat holds the reply as the agent said it
  const reply = msg(2, "intake", said, "agent");
  const second = open(local, "m-1", () => keyWire("openai", ANSWER), { store });
  await run(second.session, "m-1", [ASK, reply, msg(3, "dana", "Thanks.")]);
  assert.ok(JSON.stringify(second.requests[0]?.body).includes("done"), "the tool result of the first turn is still sent");
});

test("attachedPictures names only the lines whose file is a picture", () => {
  const body = [
    "Look",
    attachedLine("fil_1", "chart.PNG"),
    attachedLine("fil_2", "notes.pdf"),
    attachedLine("fil_3", "photo.jpeg"),
    attachedLine("fil_4", ""),
  ].join("\n");
  assert.deepEqual(attachedPictures(body), ["fil_1", "fil_3"]);
});

test("per model, by the catalog: a model it says cannot see gets the line and no pictures; one it does not know is sent them", async () => {
  for (const p of PORTS) {
    const asked: Array<[string, string]> = [];
    const blind = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), {
      sees: (model, provider) => {
        asked.push([model, provider]);
        return false;
      },
    });
    const events: DriverEvent[] = [];
    for await (const e of blind.session.send(turnInput(p.model, [ASK]))) events.push(e);
    assert.deepEqual(asked, [[p.model, p.adapter.id]], `${p.wire}: the catalog is asked for this model on this provider`);
    assert.deepEqual(events[0], { type: "block", kind: "notice", payload: { code: "no_pictures", text: NO_PICTURES_LINE } }, p.wire);
    assert.deepEqual(blind.reads, [], `${p.wire}: nothing is read`);
    assert.deepEqual(picturesIn(p.wire, blind.requests[0]?.body), [], p.wire);
    const unknown = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { sees: () => undefined });
    await run(unknown.session, p.model, [ASK]);
    assert.deepEqual(picturesIn(p.wire, unknown.requests[0]?.body), [{ type: "image/png", bytes: [...PNG] }], `${p.wire}: unknown is able`);
  }
});

test("a vendor that turns the pictures away is shown plainly", async () => {
  const refused = open(openrouter, "some/new-model", () => ({
    status: 400,
    text: '{"error":{"message":"This model does not support image input."}}',
  }));
  const events: DriverEvent[] = [];
  for await (const e of refused.session.send(turnInput("some/new-model", [ASK]))) events.push(e);
  const err = events.find((e) => e.type === "error") as { message: string } | undefined;
  assert.match(err?.message ?? "", /turned the pictures away: it cannot see them/);
});

test("a picture never crosses people on a shared log: Ben types a line naming Ana's file, and Ana's next turn sends no picture", async () => {
  // one log per chat and agent (option A, #985) is read by everyone in the chat; here Ana's turn reads the rows Ben's turn wrote
  for (const p of PORTS) {
    const store = createMemoryStore();
    const turn = async (asker: string, history: StoredMessage[], readable: Record<string, ImagePart | null>) => {
      const f = fakeFetch(() => keyWire(p.wire, ANSWER));
      const clock = fakeClock();
      const context = (): SessionContext => ({ ...ctx(), readImage: async (id) => readable[id] ?? null });
      const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
      const session = createLoopSession(port, { context, now: () => clock.now(), store }, { ...spec(p.model), asker });
      for await (const _ of session.send(turnInput(p.model, history, { asker }))) void _;
      return f.requests;
    };
    const ben = msg(1, "ben", `Look at this\n${attachedLine("fil_ana_private", "salary.png")}`);
    // Ben's turn: his read of Ana's file fails, so nothing is sent; the row keeps the file id
    const benReq = await turn("ben", [ben], {});
    assert.deepEqual(picturesIn(p.wire, benReq[0]?.body), [], `${p.wire}: Ben's turn sends nothing`);
    // the shared log: Ana's turn goes on from the same rows
    const [benKey] = [...store.rows.keys()];
    store.rows.set(benKey!.replace(/\|ben$/, "|dana"), structuredClone(store.rows.get(benKey!)!));
    const anaReq = await turn("dana", [ben, msg(2, "intake", "A chart.", "agent"), msg(3, "dana", "What do you see?")], {
      fil_ana_private: { mediaType: "image/png", data: B64 },
    });
    const body = JSON.stringify(anaReq[0]?.body);
    assert.ok(body.includes("Look at this"), `${p.wire}: Ben's words are the chat's, and stay`);
    assert.deepEqual(picturesIn(p.wire, anaReq[0]?.body), [], `${p.wire}: Ana's private picture is not sent on a line Ben wrote`);
  }
});

test("eight 5 MB pictures: the request stays under the picture budget, newest first, the oldest stay as lines, and the turn answers", async () => {
  const FIVE_MB = "A".repeat(5 * 1024 * 1024);
  const ids = Array.from({ length: 8 }, (_, i) => `fil_big_${i + 1}`);
  const images = Object.fromEntries(ids.map((id) => [id, { mediaType: "image/png", data: FIVE_MB }]));
  // one picture a message, oldest first
  const history = ids.map((id, i) => msg(i + 1, "dana", `Page ${i + 1}\n${attachedLine(id, `${id}.png`)}`));
  for (const p of PORTS) {
    const { session, requests } = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { images });
    const events: string[] = [];
    for await (const e of session.send(turnInput(p.model, history))) events.push(e.type);
    const sent = picturesIn(p.wire, requests[0]?.body);
    const total = sent.reduce((n, x) => n + Buffer.from(x.bytes).toString("base64").length, 0);
    assert.ok(total <= IMAGE_BUDGET_BASE64, `${p.wire}: ${total} bytes of pictures`);
    assert.equal(sent.length, Math.floor(IMAGE_BUDGET_BASE64 / FIVE_MB.length), `${p.wire}: as many of the newest as fit`);
    const body = JSON.stringify(requests[0]?.body);
    assert.ok(body.includes("fil_big_1.png") && body.includes("fil_big_6.png"), `${p.wire}: the older ones are there as their lines`);
    assert.equal(events.at(-1), "done", `${p.wire}: the turn answers`);
  }
});

test("pictures count in the window: a chat under the trigger in words and over with its pictures is compacted before the step", async () => {
  const { windowFor } = await import("../src/transcript/windows.ts");
  const { IMAGE_TOKENS, compactTrigger } = await import("../src/drivers/api/messages.ts");
  const p = PORTS[0]!;
  const window = windowFor(p.adapter.modelName(p.model), p.wire);
  const words = "the lease and its many terms ".repeat(1000); // about 7,250 tokens
  const pics = Array.from({ length: MAX_IMAGES }, (_, i) => `fil_p${i + 1}`);
  // the words alone stop short of the compaction trigger by less than the pictures weigh
  const trigger = compactTrigger(p.adapter.modelName(p.model), window);
  const parts = Math.floor((trigger - (MAX_IMAGES * IMAGE_TOKENS) / 2) / 7_260);
  const history: StoredMessage[] = [];
  for (let i = 0; i < parts; i++) {
    history.push(msg(2 * i + 1, "dana", `Part ${i}: ${words}`));
    history.push(msg(2 * i + 2, spec(p.model).agent.id, "Read.", "agent"));
  }
  history.push(msg(2 * parts + 1, "dana", ["These pages too", ...pics.map((id) => attachedLine(id, `${id}.png`))].join("\n")));
  const images = Object.fromEntries(pics.map((id) => [id, { mediaType: "image/png", data: B64 }]));
  const seeing = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { images });
  await run(seeing.session, p.model, history);
  assert.ok(JSON.stringify(seeing.requests[0]?.body).includes("Earlier in this conversation (shortened"), "with its pictures the chat is over the trigger: compacted");
  // the same chat on a model that is not shown pictures stays under the trigger: not compacted
  const blind = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { images, sees: () => false });
  await run(blind.session, p.model, history);
  assert.ok(!JSON.stringify(blind.requests[0]?.body).includes("Earlier in this conversation (shortened"), "words alone: not compacted");
});

test("a refusal is read as about pictures only when the request carried them, and a picture too large has its own line", async () => {
  const refusal = async (text: string, history: StoredMessage[], status = 400) => {
    const o = open(openrouter, "some/new-model", () => ({ status, text }));
    const events: DriverEvent[] = [];
    for await (const e of o.session.send(turnInput("some/new-model", history))) events.push(e);
    return (events.find((e) => e.type === "error") as { message: string } | undefined)?.message ?? "";
  };
  const plain = msg(1, "dana", "Who are my newest leads?");
  // no picture in the request: the vendor's words, not advice about pictures
  assert.doesNotMatch(await refusal('{"error":{"message":"This model does not support image input."}}', [plain]), /pictures/);
  // a picture too large is not a model that cannot see
  const big = await refusal('{"error":{"message":"image exceeds 5 MB maximum: 7340032 bytes > 5242880 bytes"}}', [ASK]);
  assert.match(big, /were too large for the model on this chat/);
  assert.doesNotMatch(big, /cannot see them/);
  assert.match(await refusal('{"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}', [ASK], 413), /were too large/);
  // and a model that cannot see still says so
  assert.match(await refusal('{"error":{"message":"This model does not support image input."}}', [ASK]), /turned the pictures away: it cannot see them/);
});


test("a picture a tool returns reaches the model as its own bytes, on every key port, and the log keeps only the file id", async () => {
  const look: FakeStep = {
    calls: [{ id: "call_1", name: "records_list", input: {} }],
    inputTokens: 1800,
    outputTokens: 5,
  };
  const shot = { mediaType: "image/png", data: B64 };
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p.adapter, p.model, (_r, n) => keyWire(p.wire, n === 0 ? look : ANSWER), {
      store,
      images: { fil_shot1: shot },
    });
    for await (const e of first.session.send(turnInput(p.model, [msg(1, "dana", "Look at the page.")]))) {
      if (e.type === "tool_wait")
        first.session.sendToolResult("call_1", {
          ok: true,
          content: { data: { fileId: "fil_shot1", width: 640, height: 4096 }, pictures: ["fil_shot1"] },
        });
    }
    assert.equal(first.requests.length, 2, p.wire);
    assert.deepEqual(first.reads, ["fil_shot1"], p.wire);
    assert.deepEqual(picturesIn(p.wire, first.requests[1]?.body), [{ type: "image/png", bytes: [...PNG] }], p.wire);
    const body = JSON.stringify(first.requests[1]?.body);
    assert.ok(!body.includes("\"pictures\""), `${p.wire}: the marker is not sent to the model`);
    assert.ok(body.includes("fil_shot1"), `${p.wire}: the file id stays in the answer the model reads`);
    assert.ok(!body.includes(UNSEEN_PAGE_LINE), `${p.wire}: no unseen line when the picture was sent`);
    const row = JSON.stringify([...store.rows.values()]);
    assert.ok(row.includes("fil_shot1"), p.wire);
    assert.ok(!row.includes(B64), `${p.wire}: no bytes in the log`);
    // after a restart the result row still carries the picture, read again from its id
    const second = open(p.adapter, p.model, () => keyWire(p.wire, ANSWER), { store, images: { fil_shot1: shot } });
    await run(second.session, p.model, [
      msg(1, "dana", "Look at the page."),
      msg(2, "intake", "A chart.", "agent"),
      msg(3, "dana", "What was on it?"),
    ]);
    assert.deepEqual(second.reads, ["fil_shot1"], `${p.wire}: read again after a restart`);
    assert.deepEqual(picturesIn(p.wire, second.requests[0]?.body), [{ type: "image/png", bytes: [...PNG] }], p.wire);
  }
});

test("a picture a tool returns is not read or sent for a model that cannot see pictures", async () => {
  const look: FakeStep = {
    calls: [{ id: "call_1", name: "records_list", input: {} }],
    inputTokens: 1800,
    outputTokens: 5,
  };
  const { session, requests, reads } = open(local, "m-1", (_r, n) => keyWire("openai", n === 0 ? look : ANSWER), {
    images: { fil_shot1: { mediaType: "image/png", data: B64 } },
  });
  for await (const e of session.send(turnInput("m-1", [msg(1, "dana", "Look at the page.")]))) {
    if (e.type === "tool_wait")
      session.sendToolResult("call_1", {
        ok: true,
        content: { data: { fileId: "fil_shot1", width: 640, height: 4096 }, pictures: ["fil_shot1"] },
      });
  }
  assert.deepEqual(reads, []);
  assert.deepEqual(picturesIn("openai", requests[1]?.body), []);
  assert.ok(JSON.stringify(requests[1]?.body).includes("fil_shot1"));
});

const UNSEEN_PAGE_LINE = "You have not seen this page. Say so, or look another way.";

test("a tool picture that cannot be given to the model says in plain words that the page was not seen", async () => {
  const look: FakeStep = {
    calls: [{ id: "call_1", name: "records_list", input: {} }],
    inputTokens: 1800,
    outputTokens: 5,
  };
  const sendShot = async (
    host: ReturnType<typeof open>,
    model: string,
  ): Promise<void> => {
    for await (const e of host.session.send(turnInput(model, [msg(1, "dana", "Look at the page.")]))) {
      if (e.type === "tool_wait")
        host.session.sendToolResult("call_1", {
          ok: true,
          content: { data: { fileId: "fil_shot1", width: 640, height: 4096 }, pictures: ["fil_shot1"] },
        });
    }
  };
  // a model that takes no pictures
  const blind = open(local, "m-1", (_r, n) => keyWire("openai", n === 0 ? look : ANSWER), {
    images: { fil_shot1: { mediaType: "image/png", data: B64 } },
  });
  await sendShot(blind, "m-1");
  assert.deepEqual(blind.reads, []);
  assert.equal(blind.requests.length, 2, "blind: the turn went on after the tool");
  assert.ok(JSON.stringify(blind.requests[1]?.body).includes(UNSEEN_PAGE_LINE), "blind: the tool says the page was not seen");
  // a picture that failed to load on a model that takes pictures
  for (const p of PORTS) {
    const failed = open(p.adapter, p.model, (_r, n) => keyWire(p.wire, n === 0 ? look : ANSWER), { images: {} });
    await sendShot(failed, p.model);
    assert.deepEqual(failed.reads, ["fil_shot1"], p.wire);
    assert.deepEqual(picturesIn(p.wire, failed.requests[1]?.body), [], p.wire);
    assert.ok(JSON.stringify(failed.requests[1]?.body).includes(UNSEEN_PAGE_LINE), `${p.wire}: the tool says the page was not seen`);
  }
});

test(`a tool picture dropped only because the request is full keeps its line and gets no unseen line`, async () => {
  const count = MAX_IMAGES + 1;
  const ids = Array.from({ length: count }, (_, i) => `fil_shot_${i + 1}`);
  const images = Object.fromEntries(ids.map((id) => [id, { mediaType: "image/png", data: B64 }]));
  const step = (n: number): FakeStep => ({
    calls: [{ id: `call_${n + 1}`, name: "records_list", input: { page: n + 1 } }],
    inputTokens: 100,
    outputTokens: 2,
  });
  const { session, requests } = open(anthropic, MODELS.anthropic, (_r, n) => keyWire("anthropic", n < count ? step(n) : ANSWER), {
    images,
  });
  let sent = 0;
  for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "Look at the pages.")]))) {
    if (e.type === "tool_wait") {
      sent += 1;
      const id = ids[sent - 1]!;
      session.sendToolResult(`call_${sent}`, { ok: true, content: { data: { fileId: id }, pictures: [id] } });
    }
  }
  assert.equal(sent, count);
  const last = requests.at(-1);
  assert.ok(last);
  assert.equal(picturesIn("anthropic", last.body).length, MAX_IMAGES);
  const body = JSON.stringify(last.body);
  assert.ok(body.includes(ids[0]!), "the oldest result still names its file");
  assert.ok(!body.includes(UNSEEN_PAGE_LINE), "the oldest picture was seen in an earlier step: no unseen line");
});

test("a batch of tool pictures over the limit says the oldest page was not seen", async () => {
  const sendBatch = async (ids: readonly string[], images: Record<string, ImagePart | null>) => {
    const calls = ids.map((id, i) => ({ id: `call_${i + 1}`, name: "records_list", input: { page: i + 1 } }));
    const batch: FakeStep = { calls, inputTokens: 100, outputTokens: 2 };
    const host = open(anthropic, MODELS.anthropic, (_r, n) => keyWire("anthropic", n === 0 ? batch : ANSWER), { images });
    for await (const e of host.session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "Look at the pages.")]))) {
      if (e.type === "tool_wait")
        ids.forEach((id, i) => host.session.sendToolResult(`call_${i + 1}`, { ok: true, content: { data: { fileId: id }, pictures: [id] } }));
    }
    return host;
  };
  const unseenCount = (body: unknown): number => JSON.stringify(body).split(UNSEEN_PAGE_LINE).length - 1;
  const shot = (id: string): ImagePart => ({ mediaType: "image/png", data: B64 });
  const many = Array.from({ length: MAX_IMAGES + 1 }, (_, i) => `fil_shot_${i + 1}`);
  // 21 results in one step: the oldest is over the 20-picture limit and was never sent
  const overCount = await sendBatch(many, Object.fromEntries(many.map((id) => [id, shot(id)])));
  assert.equal(overCount.requests.length, 2);
  assert.equal(picturesIn("anthropic", overCount.requests[1]?.body).length, MAX_IMAGES);
  assert.equal(unseenCount(overCount.requests[1]?.body), 1, "count limit: only the oldest says the page was not seen");
  assert.ok(JSON.stringify(overCount.requests[1]?.body).includes(many[0]!), "the oldest still names its file");
  // the dropped oldest could not be read at all: still says so
  const missing = await sendBatch(many, Object.fromEntries(many.slice(1).map((id) => [id, shot(id)])));
  assert.equal(unseenCount(missing.requests[1]?.body), 1, "unreadable oldest: the oldest says the page was not seen");
  // two results over the 12 MB budget in one step: the older one was never sent
  const big = Math.floor(IMAGE_BUDGET_BASE64 * 0.6);
  const two = ["fil_big_1", "fil_big_2"];
  const overBytes = await sendBatch(two, {
    fil_big_1: { mediaType: "image/png", data: "A".repeat(big) },
    fil_big_2: { mediaType: "image/png", data: "A".repeat(big) },
  });
  assert.equal(picturesIn("anthropic", overBytes.requests[1]?.body).length, 1);
  assert.equal(unseenCount(overBytes.requests[1]?.body), 1, "budget limit: only the older says the page was not seen");
  assert.ok(JSON.stringify(overBytes.requests[1]?.body).includes(two[0]!), "the older still names its file");
});

test("a tool picture bigger than the whole request budget says the page was not seen", async () => {
  const look: FakeStep = {
    calls: [{ id: "call_1", name: "records_list", input: {} }],
    inputTokens: 100,
    outputTokens: 2,
  };
  const { session, requests } = open(anthropic, MODELS.anthropic, (_r, n) => keyWire("anthropic", n === 0 ? look : ANSWER), {
    images: { fil_big: { mediaType: "image/png", data: "A".repeat(IMAGE_BUDGET_BASE64 + 1) } },
  });
  for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "Look at the page.")]))) {
    if (e.type === "tool_wait")
      session.sendToolResult("call_1", { ok: true, content: { data: { fileId: "fil_big" }, pictures: ["fil_big"] } });
  }
  assert.equal(requests.length, 2);
  assert.deepEqual(picturesIn("anthropic", requests[1]?.body), []);
  assert.ok(JSON.stringify(requests[1]?.body).includes(UNSEEN_PAGE_LINE));
});

test("a tool result with several pictures says the page was not seen when any one of them was left out", async () => {
  const shot = (): ImagePart => ({ mediaType: "image/png", data: B64 });
  const unseenCount = (body: unknown): number => JSON.stringify(body).split(UNSEEN_PAGE_LINE).length - 1;
  const stepWith = (ids: readonly string[]): FakeStep => ({
    calls: ids.map((_, i) => ({ id: `call_${i + 1}`, name: "records_list", input: { page: i + 1 } })),
    inputTokens: 100,
    outputTokens: 2,
  });
  // one step: the first call's result carries `pictures`; the optional newer calls each carry one of their own
  const sendGroup = async (
    pictures: readonly string[],
    images: Record<string, ImagePart | null>,
    newer: readonly string[] = [],
  ) => {
    const batch = stepWith(["pair", ...newer]);
    const host = open(anthropic, MODELS.anthropic, (_r, n) => keyWire("anthropic", n === 0 ? batch : ANSWER), { images });
    for await (const e of host.session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "Look at the pages.")]))) {
      if (e.type !== "tool_wait") continue;
      host.session.sendToolResult("call_1", { ok: true, content: { data: { results: {} }, pictures } });
      newer.forEach((id, i) => host.session.sendToolResult(`call_${i + 2}`, { ok: true, content: { data: { fileId: id }, pictures: [id] } }));
    }
    return host;
  };

  // two pictures in one result over the 12 MB budget: the first is shown, the second was never sent
  const big = Math.floor(IMAGE_BUDGET_BASE64 * 0.6);
  const overBudget = await sendGroup(
    ["fil_big_a", "fil_big_b"],
    { fil_big_a: { mediaType: "image/png", data: "A".repeat(big) }, fil_big_b: { mediaType: "image/png", data: "A".repeat(big) } },
  );
  assert.equal(overBudget.requests.length, 2);
  assert.equal(picturesIn("anthropic", overBudget.requests[1]?.body).length, 1);
  assert.equal(unseenCount(overBudget.requests[1]?.body), 1, "over budget: the result says a picture was not seen");

  // two pictures in one result and the second cannot be read: the first is shown, the result says so
  const unreadable = await sendGroup(["fil_a", "fil_b"], { fil_a: shot(), fil_b: null });
  assert.equal(unreadable.requests.length, 2);
  assert.equal(picturesIn("anthropic", unreadable.requests[1]?.body).length, 1);
  assert.equal(unseenCount(unreadable.requests[1]?.body), 1, "unreadable second: the result says a picture was not seen");

  // one picture slot left when the two-picture result is read: the first is shown, the second was never sent
  const newer = Array.from({ length: MAX_IMAGES - 1 }, (_, i) => `fil_new_${i + 1}`);
  const all = [...newer, "fil_pair_a", "fil_pair_b"];
  const oneSlot = await sendGroup(
    ["fil_pair_a", "fil_pair_b"],
    Object.fromEntries(all.map((id) => [id, shot()])),
    newer,
  );
  assert.equal(oneSlot.requests.length, 2);
  assert.equal(picturesIn("anthropic", oneSlot.requests[1]?.body).length, MAX_IMAGES);
  assert.equal(unseenCount(oneSlot.requests[1]?.body), 1, "one slot left: the older result says a picture was not seen");

  // both pictures attach: no unseen line now, and the result stays quiet after newer pictures push it out
  const next = Array.from({ length: MAX_IMAGES }, (_, i) => `fil_next_${i + 1}`);
  const bothIds = ["fil_pair_a", "fil_pair_b", ...next];
  const both = open(
    anthropic,
    MODELS.anthropic,
    (_r, n) =>
      keyWire(
        "anthropic",
        n === 0 ? stepWith(["pair"]) : n === 1 ? stepWith(next) : ANSWER,
      ),
    { images: Object.fromEntries(bothIds.map((id) => [id, shot()])) },
  );
  let waits = 0;
  for await (const e of both.session.send(turnInput(MODELS.anthropic, [msg(1, "dana", "Look at the pages.")]))) {
    if (e.type !== "tool_wait") continue;
    waits += 1;
    if (waits === 1)
      both.session.sendToolResult("call_1", { ok: true, content: { data: { results: {} }, pictures: ["fil_pair_a", "fil_pair_b"] } });
    else
      next.forEach((id, i) =>
        both.session.sendToolResult(`call_${i + 1}`, { ok: true, content: { data: { fileId: id }, pictures: [id] } }),
      );
  }
  assert.equal(both.requests.length, 3);
  assert.equal(picturesIn("anthropic", both.requests[1]?.body).length, 2);
  assert.ok(!JSON.stringify(both.requests[1]?.body).includes(UNSEEN_PAGE_LINE), "both pictures attached: no unseen line");
  assert.equal(picturesIn("anthropic", both.requests[2]?.body).length, MAX_IMAGES);
  assert.equal(unseenCount(both.requests[2]?.body), 0, "both pictures were seen earlier: the pushed-out result stays quiet");
});
