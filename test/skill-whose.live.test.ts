// An agent that opened a skill may write about it in a channel when it is the Space's, or its own and everyone there may ask that agent. After a person's skill, or one of a private agent, its words stay out.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { joinGuest } from "./guest-channel-kit.ts";
import { obey } from "./support/obey.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `whose-${++n}` });
const SKILL = (name: string, words: string): string => `---\nname: ${name}\ndescription: How we do ${name}\n---\n\n${words}\n`;

test("after opening a skill an agent may post in a channel only when nobody there is kept from that skill", { timeout: 600_000 }, () =>
  modelled(async (d, owner, _lead, v) => {
    const orders = obey(v);
    const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, i as never)) as Any;
    const noah = (await join(d, as(d, owner.token), "Member", "noah", "Noah")) as Any;
    const noahId: string = noah.personId ?? noah.id;
    const hand: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const ch = await call("channels.create", { name: "offers", visibility: "public", memberIds: [noahId], ...key() });
    const open_: string = ch.channel.mainThreadId;
    // a second channel, where a guest reads too
    const partners = (await call("channels.create", { name: "partners", visibility: "public", memberIds: [noahId], ...key() })).channel;
    const guest = await joinGuest(d, (await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" })).link, "gwen", "Gwen");
    await pumped(d, "the guest is in", async () => ((await as(d, guest.token)("channels.get", { channelId: partners.channelId })).status === 200 ? "in" : null));
    const cards = async (): Promise<number> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve").length;
    /** In a new private chat: open the skill, then post in the channel. Did the post reach it? */
    const reaches = async (name: string, words: string, look: [string, Record<string, unknown>] = ["load_skill", { name }], agent = hand, room = open_): Promise<boolean> => {
      const threadId: string = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
      const before = await cards();
      const said = async (): Promise<string[]> => ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).filter((x) => x.includes("TOOL RESULT"));
      const order = async (tool: string, args: Record<string, unknown>): Promise<string> => {
        const id = String(++n);
        orders.set(id, [[tool, args]]);
        const had = (await said()).length;
        await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
        return pumped(d, `${tool} for ${name}`, async () => {
          const told = await said();
          if (told.length > had) return told.at(-1)!;
          return (await cards()) > before ? "HELD" : null;
        });
      };
      assert.match(await order(...look), new RegExp(words), `${name} was opened`);
      const posted = await order("chat_post", { threadId: room, body: `About ${name}` });
      const inRoom = ((await call("chat.messages.list", { threadId: room })).messages as Any[]).some((m) => m.body === `About ${name}`);
      if (!inRoom) assert.match(posted, /not open to everyone in this chat/, `${name}: it is kept out for this reason and no other`);
      return inRoom;
    };

    const mine = async (name: string, words: string): Promise<string> => (await call("skills.mine.add", { text: SKILL(name, words), ...key() })).skill.skillId;
    await mine("closed-prices", "Walkaway is 310k");
    const open = await mine("open-prices", "List price is 400k");
    await call("skills.share", { skillId: open, space: true, ...key() });
    await call("skills.add", { text: SKILL("house-style", "Keep offers short"), ...key() });
    await call("skills.add", { text: SKILL("hand-style", "Sign as Hand"), agentId: hand, ...key() });
    const own: string = (await call("agents.create", { name: "Quiet", role: "Helps one person", sharing: "me" })).agent.agentId;
    await call("skills.add", { text: SKILL("quiet-style", "Never name Fox"), agentId: own, ...key() });
    // the agent has a skill of the same name as a private one of the person: each is what it is
    await mine("hand-style", "Fox pays late");
    const twice = ((await call("skills.list", { agentId: hand })).skills as Any[]).find((s) => s.tier === "mine" && s.description === "How we do hand-style").name as string;
    assert.notEqual(twice, "hand-style", "the second of one name is renamed");

    assert.deepEqual(
      {
        "the Space's": await reaches("house-style", "Keep offers short"),
        "the agent's own": await reaches("hand-style", "Sign as Hand"),
        "a person's, shared with everyone": await reaches("open-prices", "List price is 400k"),
        "a person's private one": await reaches("closed-prices", "Walkaway is 310k"),
        "a private one of the same name": await reaches(twice, "Fox pays late"),
        "the Space's, by a private agent": await reaches("house-style", "Keep offers short", undefined, own),
        "a private agent's own": await reaches("quiet-style", "Never name Fox", undefined, own),
        "the agent's own, where a guest reads": await reaches("hand-style", "Sign as Hand", undefined, hand, partners.mainThreadId),
        "shared with everyone, where a guest reads": await reaches("open-prices", "List price is 400k", undefined, hand, partners.mainThreadId),
        "the list of a person's skills": await reaches("closed-prices", "closed-prices", ["skills_page", {}]),
      },
      { "the Space's": true, "the agent's own": true, "a person's, shared with everyone": false, "a person's private one": false, "the Space's, by a private agent": true, "a private agent's own": false, "the agent's own, where a guest reads": false, "shared with everyone, where a guest reads": false, "a private one of the same name": false, "the list of a person's skills": false },
    );
  }));
