// A closed channel is there only for who is in it: an admin outside finds nothing, and manages it once somebody let them in. The owner of the company sees that it exists (Console, restricted) and lets themselves in.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, LEO, MAYA, codeOf, harness } from "../fixtures/harness.ts";

type Fn = (ctx: any, input: any) => Promise<any>;
const h = handlers as unknown as Record<string, Fn>;
let n = 0;
const key = (): string => `gv-${++n}`;
const admin = (hn: ReturnType<typeof harness>, id: string, allow = true) => ({
  ...hn.person(id),
  authorize: () => ({ effect: allow ? "allow" : "deny" }),
});

async function world() {
  const hn = harness({ calls: { "agents.get": () => ({ agent: {} }) } });
  const ch = (
    await h["channels.create"]!(hn.ctx, {
      name: "secret",
      visibility: "invite",
      memberIds: [MAYA],
      idempotencyKey: key(),
    })
  ).channel;
  await h["chat.post"]!(hn.ctx, { threadId: ch.mainThreadId, body: "hush", idempotencyKey: key() });
  return { hn, ch };
}

/** The owner of the company: the one who has the role now. */
const owner = (hn: ReturnType<typeof harness>, id: string) => ({
  ...admin(hn, id),
  inSeat: (seat: { kind: string; id: string }, who: string) => seat.kind === "role" && seat.id === "rol_owner" && who === id,
});

test("only the owner of the company sees a closed channel they are not in, marked restricted, and only when Console asks", async () => {
  const { hn, ch } = await world();
  const o = owner(hn, LEO);
  assert.deepEqual((await h["channels.list"]!(o, {})).channels, [], "the sidebar list hides it");
  const gov = (await h["channels.list"]!(o, { governance: true })).channels;
  assert.deepEqual(
    gov.map((c: any) => [c.channelId, c.restricted]),
    [[ch.channelId, true]],
  );
  assert.equal(gov[0].unread, 0, "no message counts");
  for (const allow of [true, false])
    assert.deepEqual(
      (await h["channels.list"]!(admin(hn, LEO, allow), { governance: true })).channels,
      [],
      "nobody else outside sees it, an admin neither",
    );
});

test("from outside an admin can do nothing with a closed channel, and the owner of the company only lets themselves in", async () => {
  const { hn, ch } = await world();
  const channelId = ch.channelId;
  const threadId = ch.mainThreadId;
  const nothing = async (ctx: unknown): Promise<void> => {
    for (const [cap, input] of [
      ["channels.get", { channelId }],
      ["channels.members.add", { channelId, personIds: ["usr_sam"] }],
      ["channels.members.add", { channelId, personIds: [LEO, "usr_sam"] }],
      ["channels.members.remove", { channelId, personId: MAYA }],
      ["channels.update", { channelId, visibility: "public" }],
      ["channels.archive", { channelId }],
      ["threads.members.add", { threadId, personId: "usr_sam" }],
      ["threads.members.remove", { threadId, personId: MAYA }],
      ["chat.messages.list", { threadId }],
      ["chat.post", { threadId, body: "hi", idempotencyKey: key() }],
      ["threads.get", { threadId }],
    ] as const)
      assert.equal(codeOf(await h[cap]!(ctx, input).catch((e: unknown) => e)), "validation.not_found", `${cap} stays closed`);
  };
  const a = admin(hn, LEO);
  await nothing(a);
  for (const [cap, input] of [
    ["channels.members.add", { channelId, personIds: [LEO] }],
    ["threads.members.add", { threadId, personId: LEO }],
  ] as const)
    assert.equal(codeOf(await h[cap]!(a, input).catch((e: unknown) => e)), "validation.not_found", "an admin does not let themselves in");
  const o = owner(hn, LEO);
  await nothing(o);
  await h["threads.members.add"]!(o, { threadId, personId: LEO });
  const said = (await h["chat.messages.list"]!(o, { threadId })).messages.map((m: { body: string }) => m.body);
  assert.ok(said.some((b: string) => b.endsWith(" let themselves in.")), "a line says so");
});

test("an admin who was let in manages the channel", async () => {
  const { hn, ch } = await world();
  const a = admin(hn, LEO);
  await h["channels.members.add"]!(admin(hn, DANA), { channelId: ch.channelId, personIds: [LEO] });
  await h["threads.members.add"]!(a, { threadId: ch.mainThreadId, personId: "usr_sam" });
  await h["threads.members.remove"]!(a, { threadId: ch.mainThreadId, personId: "usr_sam" });
  await h["channels.archive"]!(a, { channelId: ch.channelId });
  await h["channels.unarchive"]!(a, { channelId: ch.channelId });
});
