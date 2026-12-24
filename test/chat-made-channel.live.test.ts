// "Start a channel instead": a private chat becomes a channel. Everybody put in it can open it, read it and write in it, and the private chat it came from stays private, both ways.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { boot, clock, seededDir } from "./memory-live-kit.ts";
import { PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";

const OLIVIA = "usr_olivia";
const MIA = "usr_mia";
const NOAH = "usr_noah";
const SANA = "usr_sana";
type Loose = any; // standard-ok: answers of many calls, read loosely as a client would
interface Answer {
  status: number;
  data: Record<string, Loose>;
  error?: { code?: string; message?: string };
}
type Room = { channelId: string; mainThreadId: string };

const engine = (async () => ({
  warm: true,
  async *send() {
    yield { type: "text", text: "Fine." };
    yield { type: "done" };
  },
  sendToolResult() {},
  inject() {},
  async cancel() {},
  async close() {},
})) as never;
const session = (h: Record<string, unknown>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : OLIVIA }, device: "mac" };
};

test("a private chat made into a channel", { timeout: 120_000 }, async (t) => {
  const dir = seededDir();
  const d = (await boot(dir, engine, undefined, { providerFetch, session } as never)) as Loose;
  let n = 0;
  const call = async (who: string, cap: string, input: object): Promise<Answer> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `k${++n}`, ...input }),
    });
    const b = (await r.json()) as { data?: Record<string, Loose>; error?: Answer["error"] };
    return { status: r.status, data: b.data ?? {}, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (who: string, cap: string, input: object): Promise<Record<string, Loose>> => {
    const r = await call(who, cap, input);
    assert.equal(r.status, 200, `${cap} by ${who}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  /** Olivia's chat with Mia, with a private line in it, made into a channel with Noah. */
  const made = async (by = OLIVIA): Promise<{ chat: string; room: Room; name: string }> => {
    clock.t += 61_000;
    const chat = (await ok(OLIVIA, "threads.start", { kind: "chat", agentIds: [], personId: MIA, title: `talk ${++n}` }))["thread"]
      .threadId as string;
    await ok(OLIVIA, "chat.post", { threadId: chat, body: "PRIVATEWORD" });
    const name = `room ${++n}`;
    const room = (await ok(by, "threads.make_channel", { threadId: chat, personId: NOAH, name }))[
      "channel"
    ] as Room;
    return { chat, room, name };
  };
  const uses = async (who: string, room: Room, why: string): Promise<void> => {
    await ok(who, "channels.get", { channelId: room.channelId });
    await ok(who, "threads.get", { threadId: room.mainThreadId });
    await ok(who, "chat.post", { threadId: room.mainThreadId, body: `hello from ${who}` });
    const read = await ok(who, "chat.messages.list", { threadId: room.mainThreadId });
    assert.ok(JSON.stringify(read).includes(`hello from ${who}`), why);
  };
  const shut = async (who: string, threadId: string, why: string): Promise<void> => {
    for (const cap of ["threads.get", "chat.messages.list"])
      assert.notEqual((await call(who, cap, { threadId })).status, 200, `${why}: ${cap}`);
    assert.notEqual((await call(who, "chat.post", { threadId, body: "in" })).status, 200, `${why}: chat.post`);
  };

  try {
    await t.test("everybody in it opens it, reads it and writes in it", async () => {
      const { room } = await made();
      for (const who of [OLIVIA, MIA, NOAH]) await uses(who, room, `${who} reads what they wrote`);
    });

    await t.test("the other person of the chat can make it too", async () => {
      const { room } = await made(MIA);
      for (const who of [OLIVIA, MIA, NOAH]) await uses(who, room, `${who} reads what they wrote`);
    });

    await t.test("who came for the channel reads nothing of the private chat, and is not told which it was", async () => {
      const { chat, room } = await made();
      await shut(NOAH, chat, "the old chat");
      for (const [cap, input] of [
        ["channels.get", { channelId: room.channelId }],
        ["threads.get", { threadId: room.mainThreadId }],
        ["chat.messages.list", { threadId: room.mainThreadId }],
      ] as const) {
        const seen = JSON.stringify(await ok(NOAH, cap, input));
        assert.ok(!seen.includes(chat) && !seen.includes("PRIVATEWORD"), `${cap} names the private chat: ${seen}`);
      }
    });

    await t.test("the old chat has one line that opens the channel, for who is in both", async () => {
      const { chat, room, name } = await made();
      for (const who of [OLIVIA, MIA]) {
        const lines = ((await ok(who, "chat.messages.list", { threadId: chat }))["messages"] as Loose[]).filter((m) => m.kind === "system");
        const cards = lines.flatMap((m) => m.blocks ?? []).filter((b: Loose) => b.data?.target?.id === room.mainThreadId);
        assert.equal(cards.length, 1, `${who} reads one link: ${JSON.stringify(lines)}`);
        assert.notEqual(cards[0].data.reach, "none", `${who} may press it`);
        assert.equal(cards[0].data.title, name, `${who} reads the channel's name on the link`);
      }
      // who comes into the old chat later is not in the channel: they read the line and get no way in
      await ok(OLIVIA, "threads.members.add", { threadId: chat, personId: SANA });
      const seen = ((await ok(SANA, "chat.messages.list", { threadId: chat }))["messages"] as Loose[]).flatMap((m) => m.blocks ?? []);
      for (const b of seen.filter((b: Loose) => b.data?.target?.id === room.mainThreadId)) assert.equal(b.data.reach, "none");
      for (const [cap, input] of [["chat.messages.list", { threadId: chat }], ["threads.get", { threadId: chat }], ["chat.catch_up", { threadId: chat }]] as const) {
        const got = JSON.stringify((await call(SANA, cap, input)));
        assert.ok(!got.includes(name), `${cap} tells who is outside the channel's name: ${got}`);
      }
    });

    await t.test("somebody in neither opens neither", async () => {
      const { chat, room } = await made();
      await shut(SANA, room.mainThreadId, "the channel");
      await shut(SANA, chat, "the old chat");
      assert.notEqual((await call(SANA, "channels.get", { channelId: room.channelId })).status, 200);
    });

    await t.test("somebody added to the private chat later does not get the channel with it", async () => {
      const { chat, room } = await made();
      await ok(OLIVIA, "threads.members.add", { threadId: chat, personId: SANA });
      await ok(SANA, "threads.get", { threadId: chat });
      await shut(SANA, room.mainThreadId, "the channel");
      assert.notEqual((await call(SANA, "channels.get", { channelId: room.channelId })).status, 200);
    });

    await t.test("who leaves the private chat keeps the channel", async () => {
      const { chat, room } = await made();
      await ok(MIA, "threads.members.remove", { threadId: chat, personId: MIA });
      await uses(MIA, room, "still in the channel");
    });

    await t.test("a channel made before this, whose chat access never heard of, opens too", async () => {
      const { room } = await made();
      const db = new DatabaseSync(path.join(dir, "modules.db"));
      const old = "thr_01aaaaaaaaaaaaaaaaaaaaaaaa";
      const cols = (table: string, skip: string[]) =>
        (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[])
          .map((c) => `"${c.name}"`)
          .filter((c) => !skip.includes(c));
      const thread = cols("chat_thread", [`"id"`]).join(", ");
      db.exec(`INSERT INTO chat_thread ("id", ${thread}) SELECT '${old}', ${thread} FROM chat_thread WHERE id = '${room.mainThreadId}'`);
      db.exec(`UPDATE chat_thread_member SET "thread" = '${old}' WHERE "thread" = '${room.mainThreadId}'`);
      db.exec(`UPDATE chat_channel SET "mainThread" = '${old}' WHERE id = '${room.channelId}'`);
      db.close();
      for (const who of [OLIVIA, MIA, NOAH]) await uses(who, { ...room, mainThreadId: old }, `${who} in the old one`);
      await shut(SANA, old, "the old channel");
    });
  } finally {
    await d.stop();
  }
});
