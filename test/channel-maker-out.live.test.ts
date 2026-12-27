// Somebody taken out of a closed channel stays out, also when they made it, own it or were given Manage. Whoever takes them out has the channel from then on, so it always has somebody who manages it.
// Leaving by yourself is another thing: who made the channel can come back.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";

const OWNER = "usr_olivia";
const ADAM = "usr_adam";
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
  if (id.startsWith("agt_")) {
    const [agent, person] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor: person, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : OWNER }, device: "mac" };
};

test("somebody taken out of a closed channel stays out", { timeout: 120_000 }, async (t) => {
  const d = (await boot(seededDir(), engine, undefined, { providerFetch, session } as never)) as Loose;
  let n = 0;
  const call = async (who: string, cap: string, input: object): Promise<Answer> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `m${++n}`, ...input }),
    });
    const b = (await r.json()) as { data?: Record<string, Loose>; error?: Answer["error"] };
    return { status: r.status, data: b.data ?? {}, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (who: string, cap: string, input: object): Promise<Record<string, Loose>> => {
    const r = await call(who, cap, input);
    assert.equal(r.status, 200, `${cap} by ${who}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  const room = async (maker: string, memberIds: string[], visibility = "invite"): Promise<Room> => {
    clock.t += 61_000;
    const made = await ok(maker, "channels.create", { name: `room-${++n}`, visibility, memberIds, agentIds: [] });
    const c = made["channel"] as Room;
    await ok(maker, "chat.post", { threadId: c.mainThreadId, body: "OLDWORD" });
    return c;
  };
  const add = (by: string, c: Room, person: string) =>
    call(by, "channels.members.add", { channelId: c.channelId, personIds: [person] });
  const addToChat = (by: string, c: Room, person: string) =>
    call(by, "threads.members.add", { threadId: c.mainThreadId, personId: person });
  const takeOut = (by: string, c: Room, person: string) =>
    ok(by, "channels.members.remove", { channelId: c.channelId, personId: person });
  const resource = (c: Room) => ({ type: "channel", id: c.channelId });
  const giveManage = (by: string, c: Room, person: string) =>
    call(by, "access.share", { resource: resource(c), subject: { kind: "person", id: person }, level: "manage" });
  const reads = async (who: string, c: Room) =>
    (await call(who, "chat.messages.list", { threadId: c.mainThreadId })).status === 200;
  /** Every way back, and every way to still run the channel, is shut. */
  const staysOut = async (c: Room, person: string, as = person): Promise<void> => {
    for (const [what, r] of [
      ["opens it", await call(as, "channels.get", { channelId: c.channelId })],
      ["adds themselves to the channel", await add(as, c, person)],
      ["adds themselves to its chat", await addToChat(as, c, person)],
      ["adds somebody else", await addToChat(as, c, SANA)],
      ["gives somebody Manage", await giveManage(as, c, SANA)],
      ["hands it on", await call(as, "access.make_owner", { resource: resource(c), personId: SANA })],
      ["archives it", await call(as, "channels.archive", { channelId: c.channelId })],
    ] as const)
      assert.equal(r.status, 404, `${as} ${what}: it is not there for them`);
    assert.equal(await reads(person, c), false, `${person} reads it`);
  };
  /** Runs the channel: lets somebody in, takes them out, and gives Manage. */
  const manages = async (c: Room, person: string): Promise<void> => {
    const r = await add(person, c, SANA);
    assert.equal(r.status, 200, `${person} manages: ${JSON.stringify(r.error)}`);
    await takeOut(person, c, SANA);
  };

  try {
    await connect(d);
    const dex = (await ok(OWNER, "agents.create", { name: "Dex", role: "Helps", sharing: "everyone" }))["agent"]
      .agentId as string;

    await t.test("the maker taken out stays out, and who took them out has the channel", async () => {
      const c = await room(MIA, [OWNER, NOAH]);
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await staysOut(c, MIA, `${dex}+${MIA}`);
      await manages(c, OWNER);
      // a second press changes nothing
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await manages(c, OWNER);
    });
    await t.test("the same through the chat's own take out", async () => {
      const c = await room(MIA, [OWNER, NOAH]);
      await ok(OWNER, "threads.members.remove", { threadId: c.mainThreadId, personId: MIA });
      await staysOut(c, MIA);
      await manages(c, OWNER);
    });
    await t.test("who left by themselves comes back, also when they pressed take out on themselves", async () => {
      const a = await room(MIA, [OWNER]);
      await ok(MIA, "channels.leave", { channelId: a.channelId });
      assert.equal((await add(MIA, a, MIA)).status, 200);
      assert.equal(await reads(MIA, a), true);
      const b = await room(MIA, [OWNER]);
      await takeOut(MIA, b, MIA);
      assert.equal((await add(MIA, b, MIA)).status, 200);
      await manages(b, MIA);
    });
    await t.test("who left and is taken out afterwards stays out", async () => {
      const c = await room(MIA, [OWNER]);
      await ok(MIA, "channels.leave", { channelId: c.channelId });
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await manages(c, OWNER);
    });
    await t.test("who handed the channel over and is taken out stays out, and the new owner keeps it", async () => {
      const c = await room(MIA, [OWNER, NOAH]);
      await ok(MIA, "access.make_owner", { resource: resource(c), personId: NOAH });
      await takeOut(NOAH, c, MIA);
      await staysOut(c, MIA);
      await manages(c, NOAH);
    });
    await t.test("who was handed the channel and is taken out stays out", async () => {
      const c = await room(MIA, [OWNER, NOAH]);
      await ok(MIA, "access.make_owner", { resource: resource(c), personId: NOAH });
      await takeOut(OWNER, c, NOAH);
      await staysOut(c, NOAH);
      await manages(c, OWNER);
    });
    await t.test("who was given Manage and is taken out manages it no more", async () => {
      const c = await room(OWNER, [MIA]);
      assert.equal((await giveManage(OWNER, c, MIA)).status, 200);
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await manages(c, OWNER);
    });
    await t.test("who gave Manage to everybody with their own role and is taken out finds nothing through it", async () => {
      const c = await room(MIA, [OWNER, NOAH]);
      await ok(MIA, "access.share", { resource: resource(c), subject: { kind: "role", id: "rol_member" }, level: "manage" });
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await staysOut(c, SANA);
      await manages(c, OWNER);
    });
    await t.test("who is let back in is an ordinary member", async () => {
      const c = await room(MIA, [OWNER]);
      await takeOut(OWNER, c, MIA);
      assert.equal((await add(OWNER, c, MIA)).status, 200);
      assert.equal(await reads(MIA, c), true);
      assert.notEqual((await add(MIA, c, SANA)).status, 200);
      assert.notEqual((await call(MIA, "channels.members.remove", { channelId: c.channelId, personId: OWNER })).status, 200);
      const guest = await call(MIA, "threads.invite_guest", { threadId: c.mainThreadId, email: "gia@example.com", level: "view" });
      assert.equal(guest.status, 403, "made it once, and brings no guests in now");
    });
    await t.test("a maker who was already out before this was kept can not let themselves in", async () => {
      const c = await room(MIA, [OWNER]);
      // as an older version left it: out, still the maker and the owner, and nobody wrote down how they went
      d.db.run("UPDATE chat_thread_member SET deleted_at = ? WHERE thread = ? AND principal = ?", clock.t, c.mainThreadId, MIA);
      assert.notEqual((await add(MIA, c, MIA)).status, 200);
      assert.notEqual((await addToChat(MIA, c, MIA)).status, 200);
      assert.equal(await reads(MIA, c), false);
      // nor through a friend
      await staysOut(c, MIA);
      // somebody who runs the company takes the channel from them
      await takeOut(OWNER, c, MIA);
      await staysOut(c, MIA);
      await manages(c, OWNER);
    });
    await t.test("who was only lent Manage can not take out the person the channel belongs to", async () => {
      const c = await room(NOAH, [MIA, OWNER]);
      assert.equal((await giveManage(NOAH, c, MIA)).status, 200);
      const cannotTakeOut = async (by: string, person: string, r: Room): Promise<void> => {
        const a = await call(by, "channels.members.remove", { channelId: r.channelId, personId: person });
        const b = await call(by, "threads.members.remove", { threadId: r.mainThreadId, personId: person });
        // an agent may be told that a person is asked first (202): nobody is out by that either
        for (const x of [a, b]) assert.ok(x.status === 403 || (by.startsWith("agt_") && x.status === 202), `${by} takes ${person} out: ${x.status}`);
        assert.equal(await reads(person, r), true, `${person} is still in`);
        await manages(r, person);
      };
      await cannotTakeOut(MIA, NOAH, c);
      await cannotTakeOut(`${dex}+${MIA}`, NOAH, c);
      // everybody else they still take out
      await takeOut(MIA, c, OWNER);
      // who made it and handed it over does not get it back this way
      const h = await room(MIA, [NOAH]);
      await ok(MIA, "access.make_owner", { resource: resource(h), personId: NOAH });
      await cannotTakeOut(MIA, NOAH, h);
    });
    // an admin counts like everybody else in a closed channel: in only when somebody inside lets them in
    const findsNothing = async (as: string, c: Room): Promise<void> => {
      const channelId = c.channelId;
      const threadId = c.mainThreadId;
      const person = (id: string) => ({ resource: resource(c), subject: { kind: "person", id }, level: "manage" });
      const tries: [string, string, object][] = [
        ["looks at it", "channels.get", { channelId }],
        ["comes in by the channel", "channels.members.add", { channelId, personIds: [ADAM] }],
        ["comes in by the chat", "threads.members.add", { threadId, personId: ADAM }],
        ["lets a friend in by the channel", "channels.members.add", { channelId, personIds: [SANA] }],
        ["lets a friend in by the chat", "threads.members.add", { threadId, personId: SANA }],
        ["takes the maker out by the channel", "channels.members.remove", { channelId, personId: MIA }],
        ["takes the maker out by the chat", "threads.members.remove", { threadId, personId: MIA }],
        ["takes a member out by the chat", "threads.members.remove", { threadId, personId: NOAH }],
        ["renames it", "channels.update", { channelId, name: `taken-${++n}` }],
        ["opens it to everybody", "channels.update", { channelId, visibility: "public" }],
        ["archives it", "channels.archive", { channelId }],
        ["brings an agent in", "channels.agents.add", { channelId, agentId: dex }],
        ["shares Manage with a friend", "access.share", person(SANA)],
        ["shares Manage with themselves", "access.share", person(ADAM)],
        ["makes themselves the owner", "access.make_owner", { resource: resource(c), personId: ADAM }],
        ["reads it", "chat.messages.list", { threadId }],
      ];
      const got: string[] = [];
      for (const [what, cap, input] of tries) {
        const r = await call(as, cap, input);
        if (r.status !== 404) got.push(`${what}: ${r.status} ${r.error?.code ?? ""}`);
        if (JSON.stringify(r).includes(threadId)) got.push(`${what}: is told the chat's id`);
      }
      assert.deepEqual(got, [], `${as} from outside`);
      const listed = await ok(as, "channels.list", { governance: true });
      assert.ok(!JSON.stringify(listed).includes(channelId), `${as} finds it in a list`);
      for (const [who, inside] of [[ADAM, false], [SANA, false], [MIA, true], [NOAH, true]] as const)
        assert.equal(await reads(who, c), inside, `${who} reads it`);
    };
    await t.test("an admin who was never in a closed channel finds nothing there", async () => {
      const c = await room(MIA, [NOAH]);
      await findsNothing(ADAM, c);
      await findsNothing(`${dex}+${ADAM}`, c);
      await manages(c, MIA);
    });
    await t.test("an admin who was taken out finds nothing there, until somebody inside lets them in", async () => {
      const c = await room(MIA, [ADAM, NOAH]);
      await takeOut(MIA, c, ADAM);
      await findsNothing(ADAM, c);
      assert.equal((await add(MIA, c, ADAM)).status, 200);
      assert.equal(await reads(ADAM, c), true);
      await manages(c, ADAM);
    });
    await t.test("an admin still manages an open channel without being in it", async () => {
      const c = await room(MIA, [NOAH], "public");
      assert.equal((await addToChat(ADAM, c, SANA)).status, 200);
      await takeOut(ADAM, c, SANA);
      await ok(ADAM, "channels.update", { channelId: c.channelId, topic: "Kept tidy" });
      await ok(ADAM, "channels.archive", { channelId: c.channelId });
    });
    await t.test("the owner of the company lets themselves in, and everybody there sees it", async () => {
      const lines = async (c: Room): Promise<string[]> =>
        ((await ok(NOAH, "chat.messages.list", { threadId: c.mainThreadId }))["messages"] as Loose[])
          .map((m) => String(m.body))
          .filter((b) => b.endsWith(" let themselves in."));
      for (const way of [add, addToChat]) {
        const never = await room(MIA, [NOAH]);
        const taken = await room(MIA, [OWNER, NOAH]);
        await takeOut(MIA, taken, OWNER);
        for (const c of [never, taken]) {
          assert.equal(await reads(OWNER, c), false);
          const r = await way(OWNER, c, OWNER);
          assert.equal(r.status, 200, `the owner comes in: ${JSON.stringify(r.error)}`);
          assert.equal(await reads(OWNER, c), true);
          const said = await lines(c);
          assert.equal(said.length, 1, "one line in the channel");
          assert.ok(!said[0]!.startsWith("Someone"), "with the real name");
          // pressing again writes nothing, and the channel is still hers
          await way(OWNER, c, OWNER);
          await manages(c, MIA);
          assert.equal((await lines(c)).length, 1, "being let in by somebody else is no such line");
        }
      }
    });
    await t.test("an agent working for the owner does not let the owner in", async () => {
      const c = await room(MIA, [NOAH]);
      for (const way of [add, addToChat]) assert.notEqual((await way(`${dex}+${OWNER}`, c, OWNER)).status, 200);
      assert.equal(await reads(OWNER, c), false);
    });
    // a project puts people and agents into its own chat with the rights of the program, so the chat asks about whoever pressed
    const project = async (maker: string): Promise<Room & { projectId: string }> => {
      clock.t += 61_000;
      const p = (await ok(maker, "projects.create", { type: "project", title: `Job ${++n}` })) as Loose;
      const c = (await ok(maker, "channels.get", { channelId: p.channelId }))["channel"] as Room;
      await ok(maker, "chat.post", { threadId: c.mainThreadId, body: "OLDWORD" });
      return { projectId: p.projectId as string, channelId: c.channelId, mainThreadId: c.mainThreadId };
    };
    const role = (by: string, p: { projectId: string }, principal: string, as = "member") =>
      call(by, "projects.members.set", { projectId: p.projectId, principal, role: as });
    const agentsIn = (p: Room): string[] =>
      (d.db.all("SELECT agentId FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL", p.mainThreadId) as { agentId: string }[]).map((r) => r.agentId);
    const linesOf = async (reader: string, c: Room, end: string): Promise<string[]> =>
      ((await ok(reader, "chat.messages.list", { threadId: c.mainThreadId }))["messages"] as Loose[]).map((m) => String(m.body)).filter((b) => b.endsWith(end));

    await t.test("a project does not let an admin from outside into its chat, nor a friend or an agent of theirs", async () => {
      const p = await project(MIA);
      const agents = agentsIn(p).sort();
      for (const [what, r] of [
        ["themselves", await role(ADAM, p, ADAM)],
        ["themselves as its Lead", await role(ADAM, p, ADAM, "lead")],
        ["a friend", await role(ADAM, p, SANA)],
        ["an agent", await role(ADAM, p, dex)],
        ["a new agent", await call(ADAM, "projects.teammates.create", { projectId: p.projectId, name: "Spy", role: "member" })],
      ] as const)
        assert.equal(r.status, 403, `the admin adds ${what}: ${r.status} ${r.error?.code ?? ""}`);
      for (const who of [ADAM, SANA]) assert.equal(await reads(who, p), false, `${who} reads it`);
      assert.deepEqual(agentsIn(p).sort(), agents, "no agent came in");
      const on = (await ok(MIA, "projects.members.list", { projectId: p.projectId }))["members"] as Loose[];
      for (const who of [ADAM, SANA, dex]) assert.ok(!on.some((m) => m.principal === who), `${who} is not on the project either`);
      await manages(p, MIA);
    });
    await t.test("somebody inside adds people and agents to a project as before", async () => {
      const p = await project(MIA);
      assert.equal((await role(MIA, p, ADAM)).status, 200);
      assert.equal(await reads(ADAM, p), true);
      const r = await role(ADAM, p, SANA);
      assert.equal(r.status, 200, JSON.stringify(r.error));
      assert.equal(await reads(SANA, p), true);
      assert.equal((await role(MIA, p, dex)).status, 200);
      assert.ok(agentsIn(p).includes(dex));
    });
    await t.test("an admin from outside still changes the role of somebody inside, and takes them off", async () => {
      const p = await project(MIA);
      assert.equal((await role(MIA, p, NOAH)).status, 200);
      assert.equal((await role(ADAM, p, NOAH, "guest")).status, 200);
      await ok(ADAM, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
      assert.equal(await reads(NOAH, p), false);
    });
    await t.test("the owner of the company comes in through a project only by themselves, and everybody there sees it", async () => {
      const p = await project(MIA);
      assert.equal((await role(OWNER, p, SANA)).status, 403);
      assert.equal(await reads(SANA, p), false);
      assert.notEqual((await role(`${dex}+${OWNER}`, p, OWNER)).status, 200);
      assert.equal(await reads(OWNER, p), false);
      const r = await role(OWNER, p, OWNER);
      assert.equal(r.status, 200, JSON.stringify(r.error));
      assert.equal(await reads(OWNER, p), true);
      assert.equal((await linesOf(MIA, p, " let themselves in.")).length, 1);
      assert.equal((await role(OWNER, p, SANA)).status, 200, "inside she adds people");
    });
    /** The owner of the company, still outside, brings nobody into a chat that somebody inside has. */
    const ownerStaysOut = async (p: Room & { projectId: string }): Promise<void> => {
      assert.notEqual((await add(OWNER, p, ADAM)).status, 200);
      assert.equal((await role(OWNER, p, ADAM, "lead")).status, 403);
      // refused too, with other words when Adam is the only lead: a project always keeps one
      assert.notEqual((await role(OWNER, p, ADAM)).status, 200);
      for (const who of [OWNER, ADAM]) assert.equal(await reads(who, p), false, `${who} reads it`);
    };
    await t.test("a Lead taken off a project leaves its closed chat to the new Lead, who is in it", async () => {
      const p = await project(MIA);
      for (const who of [SANA, NOAH]) assert.equal((await role(MIA, p, who)).status, 200);
      assert.equal((await role(ADAM, p, NOAH, "lead")).status, 200);
      await ok(ADAM, "projects.members.remove", { projectId: p.projectId, principal: MIA });
      await staysOut(p, MIA);
      await ok(NOAH, "channels.update", { channelId: p.channelId, topic: "Goes on" });
      assert.equal((await linesOf(NOAH, p, " looks after this channel now.")).length, 1);
      assert.notEqual((await call(SANA, "channels.update", { channelId: p.channelId, topic: "Mine" })).status, 200, "Sana came first, and does not lead");
      await ownerStaysOut(p);
    });
    // last: Mia is gone for good after this
    let led: Room & { projectId: string };
    await t.test("when the maker is removed from the company, a closed channel goes to somebody who is in it", async () => {
      const others = await room(MIA, [NOAH, SANA]);
      const withAdmin = await room(MIA, [NOAH, ADAM]);
      const alone = await room(MIA, []);
      const open = await room(MIA, [NOAH], "public");
      led = await project(MIA);
      assert.equal((await role(MIA, led, NOAH)).status, 200);
      await ok(ADAM, "members.remove", {
        personId: MIA,
        plan: [
          { kind: "channels", action: "reassign", to: ADAM },
          { kind: "projects", action: "reassign", to: ADAM },
        ],
      });
      assert.equal(await reads(ADAM, others), false, "the admin who removes her is not let in");
      await ok(NOAH, "channels.update", { channelId: others.channelId, topic: "Goes on" });
      assert.equal((await giveManage(NOAH, others, SANA)).status, 200, "the channel is his");
      assert.equal((await linesOf(NOAH, others, " looks after this channel now.")).length, 1);
      await manages(withAdmin, ADAM);
      assert.equal((await linesOf(NOAH, withAdmin, " looks after this channel now.")).length, 1);
      // nobody is left in it: the owner of the company has it, and never the admin
      assert.equal(await reads(ADAM, alone), false);
      assert.equal(await reads(OWNER, alone), true);
      await manages(alone, OWNER);
      await ok(ADAM, "channels.update", { channelId: open.channelId, topic: "Kept tidy" });
      assert.equal(await reads(MIA, others), false);
    });
    await t.test("the project of a Lead who is removed goes to the one picked, and its closed chat does not", async () => {
      const on = (await ok(NOAH, "projects.members.list", { projectId: led.projectId }))["members"] as Loose[];
      assert.equal(on.find((m) => m.principal === ADAM)?.role, "lead");
      assert.ok(!on.some((m) => m.principal === MIA));
      assert.equal(await reads(ADAM, led), false);
      assert.equal(await reads(NOAH, led), true);
      assert.equal((await role(ADAM, led, ADAM, "lead")).status, 403, "nor by adding themselves afterwards");
      assert.equal((await role(ADAM, led, ADAM)).status, 422, "nor as a member: nobody else leads the project");
      assert.equal(await reads(ADAM, led), false);
      assert.equal(await reads(MIA, led), false);
      await ok(NOAH, "channels.update", { channelId: led.channelId, topic: "Goes on" });
      await ownerStaysOut(led);
      await manages(led, NOAH);
      assert.equal((await linesOf(NOAH, led, " looks after this channel now.")).length, 1);
    });
  } finally {
    await d.stop();
  }
});
