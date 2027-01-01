// On a booted server: whoever ends somebody's role in a project is told which of its chats that person was given by name and still has. Taking them out closes the chat, keeping them leaves it open,
// and somebody who leaves the company loses all of it without a question.
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent } from "./memory-live-kit.ts";
import { callFor, doneFor, factsOf, type Call } from "../ui/src/v2/chatmenu/chatmenu.ts";
import { chatMenuMaps } from "../ui/src/v2/chatmenu/live.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

type World = { d: Daemon };
const person = (id: string) => ({ kind: "person", id });
const settle = async (w: World) => void (await w.d.hooks?.pump?.());
const reads = (w: World, who: string, threadId: string): Promise<boolean> =>
  okAs(w.d, who, "chat.messages.list", { threadId }).then(
    () => true,
    () => false,
  );

/** A closed project with Mia on it, a chat for chosen people with Mia in it, a second one without Mia, one that is open to the project, and one Mia started for Mia and Noah. */
async function project(w: World) {
  const agentId = String((await newAgent(w.d, "Mira")).id);
  const { projectId, recordId } = (await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" })) as Record<string, string>;
  for (const principal of ["usr_mia", "usr_noah"]) await ok(w.d, "projects.members.set", { projectId, principal, role: "member" });
  await settle(w);
  const chat = async (by: string, title: string, more: object) =>
    String((await okAs(w.d, by, "threads.start", { kind: "chat", projectId, agentIds: [agentId], title, first: "hello", ...more })).thread.threadId);
  const chosen = await chat("usr_olivia", "Just us", { reach: "people", people: ["usr_mia"] });
  await chat("usr_olivia", "Without Mia", { reach: "people", people: ["usr_noah"] });
  // open to the project: Mia writes in the first, which is no way to keep it, and is added to the second by name, which is
  const all = await chat("usr_olivia", "For everybody", { reach: "project" });
  await okAs(w.d, "usr_mia", "chat.post", { threadId: all, body: "hi" });
  const added = await chat("usr_olivia", "Open, and Mia added", { reach: "project" });
  await ok(w.d, "threads.members.add", { threadId: added, personId: "usr_mia" });
  const hidden = await chat("usr_mia", "Mia and Noah", { reach: "people", people: ["usr_noah"] });
  await ok(w.d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
  await settle(w);
  return { projectId: projectId!, chosen, hidden, all, added };
}
const endRole = (w: World, projectId: string) => ok(w.d, "projects.members.remove", { projectId, principal: "usr_mia" });

test("ending a role names the chats the person keeps; taking them out closes the chat", async () => {
  const w = await world();
  try {
    const p = await project(w);
    const said = await endRole(w, p.projectId);
    assert.equal(said.removed, true);
    assert.deepEqual(said.stillIn, [{ threadId: p.chosen, title: "Just us", ownerId: "usr_olivia", youMayRemove: true }], "not the open chat, not one without Mia, and no word of one Olivia cannot read");
    await ok(w.d, "threads.members.remove", { threadId: p.chosen, personId: "usr_mia" });
    await settle(w);
    assert.equal(await reads(w, "usr_mia", p.chosen), false);
    assert.equal((await endRole(w, p.projectId)).stillIn, undefined, "nothing is left to say");
  } finally {
    await w.stop();
  }
});

test("kept: the person still reads the chat they were given by name", async () => {
  const w = await world();
  try {
    const p = await project(w);
    assert.equal((await endRole(w, p.projectId)).stillIn.length, 1);
    await settle(w);
    assert.equal(await reads(w, "usr_mia", p.chosen), true);
    // the list says all Mia still has, and nothing Mia has not
    assert.deepEqual([await reads(w, "usr_mia", p.all), await reads(w, "usr_mia", p.added)], [false, false], "a chat open to the project goes with the role");
    assert.deepEqual((await okAs(w.d, "usr_noah", "threads.given_to", { projectId: p.projectId, personId: "usr_mia" })).chats.map((c: { title: string; youMayRemove: boolean }) => [c.title, c.youMayRemove]), [["Mia and Noah", false]], "Noah reads one of them, and it is Mia's own");
  } finally {
    await w.stop();
  }
});

test("an open chat that was shared with the person as well is one they keep, so it is named", async () => {
  const w = await world();
  try {
    const p = await project(w);
    await ok(w.d, "access.share", { resource: { type: "thread", id: p.added }, subject: person("usr_mia"), level: "view", idempotencyKey: "left-share" });
    await settle(w);
    const named = (await endRole(w, p.projectId)).stillIn.map((c: { title: string }) => c.title).sort();
    await settle(w);
    assert.equal(await reads(w, "usr_mia", p.added), true);
    assert.deepEqual(named, ["Just us", "Open, and Mia added"]);
    await ok(w.d, "threads.members.remove", { threadId: p.added, personId: "usr_mia" });
    await settle(w);
    assert.equal(await reads(w, "usr_mia", p.added), false, "taking the person out closes it, the share does not hold it open");
  } finally {
    await w.stop();
  }
});

test("somebody who leaves the company loses the chats too, without a question", async () => {
  const w = await world();
  try {
    const p = await project(w);
    assert.equal(await reads(w, "usr_mia", p.chosen), true);
    await ok(w.d, "members.remove", { personId: "usr_mia", plan: [], reason: "left the firm" });
    await settle(w);
    for (const threadId of [p.chosen, p.hidden]) assert.equal(await reads(w, "usr_mia", threadId), false);
  } finally {
    await w.stop();
  }
});

test("a side chat whose chat above is closed to the person is not named: they cannot open it any more", async () => {
  const w = await world();
  try {
    const p = await project(w);
    const { message } = await ok(w.d, "chat.post", { threadId: p.all, body: "carry on" });
    const side = String((await ok(w.d, "threads.continue_from", { threadId: p.all, messageId: String(message.id ?? message.messageId), title: "Side", reach: "people" })).thread.threadId);
    await ok(w.d, "threads.members.add", { threadId: side, personId: "usr_mia" });
    await settle(w);
    assert.equal(await reads(w, "usr_mia", side), true, "with the role Mia reads it");
    const said = await endRole(w, p.projectId);
    await settle(w);
    assert.equal(await reads(w, "usr_mia", side), false);
    assert.deepEqual(said.stillIn.map((c: { title: string }) => c.title), ["Just us"]);
  } finally {
    await w.stop();
  }
});

test("whoever ends their own role may leave a chat somebody else owns, and is told so; asked twice, the answer is the same", async () => {
  const w = await world();
  try {
    const p = await project(w);
    const mine = () => okAs(w.d, "usr_noah", "projects.members.remove", { projectId: p.projectId, principal: "usr_noah" });
    await ok(w.d, "projects.members.set", { projectId: p.projectId, principal: "usr_noah", role: "lead" });
    await settle(w);
    const said = await mine();
    assert.equal(said.removed, true);
    assert.deepEqual(said.stillIn.map((c: { title: string; youMayRemove: boolean }) => [c.title, c.youMayRemove]).sort(), [["Mia and Noah", true], ["Without Mia", true]]);
    await settle(w);
    const again = await okAs(w.d, "usr_olivia", "projects.members.remove", { projectId: p.projectId, principal: "usr_noah" });
    assert.deepEqual([again.removed, again.stillIn.map((c: { title: string }) => c.title)], [false, ["Without Mia"]], "a repeated request still names what Olivia may read");
    await okAs(w.d, "usr_noah", "threads.members.remove", { threadId: p.hidden, personId: "usr_noah" });
    await settle(w);
    assert.equal(await reads(w, "usr_noah", p.hidden), false);
    // Mia is alone in it now, and a chat keeps one person
    const alone = (await okAs(w.d, "usr_mia", "threads.given_to", { projectId: p.projectId, personId: "usr_mia" })).chats.find((c: { title: string }) => c.title === "Mia and Noah");
    assert.equal(alone.youMayRemove, false);
  } finally {
    await w.stop();
  }
});

test("the chat menu takes somebody off the project and, pressed once more, out of the chats it named", async () => {
  const w = await world();
  try {
    const p = await project(w);
    const facts = factsOf(
      { threadId: p.all, kind: "chat", project: { id: p.projectId, members: ["usr_olivia", "usr_mia", "usr_noah"], mayAdd: true } },
      { me: "usr_olivia", names: { usr_olivia: "Olivia", usr_mia: "Mia", usr_noah: "Noah" } },
    );
    const send = async (c: Call) => {
      const map = chatMenuMaps.act![`chatmenu.${c.act}`]!;
      const raw = await ok(w.d, map.cap, c.input);
      return map.out!(raw, c.input, undefined as never, undefined as never, undefined as never);
    };
    const done = doneFor("removeproject", facts, "usr_mia", await send(callFor("removeproject", facts, "usr_mia")));
    assert.equal(done.words, "Mia is off the project, but still in 1 chat of it.");
    await send(done.then!.call);
    await settle(w);
    assert.equal(await reads(w, "usr_mia", p.chosen), false);
    assert.equal((await ok(w.d, "projects.members.list", { projectId: p.projectId })).members.some((m: { principal: string }) => m.principal === "usr_mia"), false);
  } finally {
    await w.stop();
  }
});
