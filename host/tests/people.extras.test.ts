// The ctx extras the removal wizard and the Space tile use (P-L7_21): members.owned gathers every kind from the module that owns it and routes a plan step to that module, and spaces.attention adds
// Needs you from tasks and unread from chat, asked as the person, counting a module that is not live as zero.
import test from "node:test";
import assert from "node:assert/strict";
import { createPeopleExtras } from "../src/seams/people.ts";
import { NoHostCall } from "../../lib/host-call.ts";

type Call = { name: string; input: unknown; as: unknown };
function build(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const extras = createPeopleExtras({
    access: () => ({ info: () => null, groupsOf: () => [], allResources: () => [{ type: "space", owner_id: "usr_owner" }] }) as never,
    db: { all: () => [] },
    call: async (name, input, as) => {
      calls.push({ name, input, as });
      const a = answers[name];
      if (a instanceof Error) throw a;
      if (a === undefined) throw new NoHostCall(name);
      return a;
    },
  });
  return { calls, extras };
}
const admin = { principal: { kind: "person" as const, id: "usr_admin" } };

test("owned gathers files, channels, private chats, memory and mailbox connections from the modules that own them, and a module that is not live adds nothing", async () => {
  const { extras, calls } = build({
    "files.owned_by": { files: { count: 3, sample: [], ids: ["fil_1"] } },
    "chat.owned_by": {
      channels: { count: 1, sample: [], ids: ["chn_1"] },
      private_chats: { count: 2, sample: [], ids: ["thr_1"] },
    },
    "memory.owned_by": { memory_from_you: { count: 4, sample: [], ids: [] } },
    "mail.owned_by": { mailbox_connections: { count: 1, sample: [], ids: ["mbx_1"] } },
  });
  const owned = (extras("members", {}) as { owned: { of(p: string): Promise<Record<string, { count: number }>> } })
    .owned;
  const seen = await owned.of("usr_pat");
  assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.count])), {
    files: 3,
    channels: 1,
    private_chats: 2,
    memory_from_you: 4,
    mailbox_connections: 1,
  });
  assert.ok(
    calls.some((c) => c.name === "chat.owned_by"),
    "chat is asked once for both of its kinds",
  );
  assert.equal(calls.filter((c) => c.name === "chat.owned_by").length, 1);
  void admin;
});

test("a plan step goes to the module of its kind: files and channels and private chats and memory and mailboxes each reach their own reassign_owned", async () => {
  const { extras, calls } = build({
    "files.owned_things": [{ type: "file", id: "fil_1" }],
    "files.reassign_owned": 5,
    "chat.owned_by": { heirs: { chn_open: "usr_admin", chn_closed: "usr_inside" } },
    "access.transfer_ownership": {},
    "chat.reassign_owned": 2,
    "memory.reassign_owned": 4,
    "mail.reassign_owned": 1,
  });
  const owned = (
    extras("members", {}) as { owned: { apply(p: string, kind: string, action: string, to?: string): Promise<number> } }
  ).owned;
  assert.equal(await owned.apply("usr_pat", "files", "reassign", "usr_admin"), 5);
  assert.equal(await owned.apply("usr_pat", "channels", "reassign", "usr_admin"), 2);
  assert.equal(await owned.apply("usr_pat", "private_chats", "delete"), 2);
  assert.equal(await owned.apply("usr_pat", "memory_from_you", "delete"), 4);
  assert.equal(await owned.apply("usr_pat", "mailbox_connections", "revoke"), 1);
  assert.deepEqual(
    calls.map((c) => c.name),
    [
      // the access of each file and folder moves first, then the rows in Files
      "files.owned_things",
      "access.transfer_ownership",
      "files.reassign_owned",
      // chat says who gets each channel, the access moves, and the channel's own row goes last: a try that stops before it finds what is left
      "chat.owned_by",
      "access.transfer_ownership",
      "access.transfer_ownership",
      "chat.reassign_owned",
      "chat.reassign_owned",
      "memory.reassign_owned",
      // the sign-ins first: a try that stops there still finds the mailbox row the next time
      "google.reassign_owned",
      "microsoft.reassign_owned",
      "mail.reassign_owned",
    ],
  );
  assert.deepEqual(calls[1]!.input, { resources: [{ type: "file", id: "fil_1" }], from: "usr_pat", to: "usr_admin" });
  assert.deepEqual(calls[2]!.input, { person: "usr_pat", kind: "files", action: "reassign", to: "usr_admin" });
  // a closed channel goes to somebody inside it, not to the admin who was named
  const heirs = { chn_open: "usr_admin", chn_closed: "usr_inside" };
  assert.deepEqual(calls[3]!.input, { person: "usr_pat", heirs: { to: "usr_admin", owner: "usr_owner" } });
  assert.deepEqual(calls[4]!.input, { resource: { type: "channel", id: "chn_open" }, from: "usr_pat", to: "usr_admin" });
  assert.deepEqual(calls[5]!.input, { resource: { type: "channel", id: "chn_closed" }, from: "usr_pat", to: "usr_inside" });
  assert.deepEqual(calls[6]!.input, { person: "usr_pat", kind: "channels", action: "reassign", to: "usr_admin", heirs });
  assert.equal(await owned.apply("usr_pat", "nonesuch", "reassign"), 0);
});

test("a team agent's access moves before the agent itself, and one whose access can not move stays with its person and is written in the log", async () => {
  const order: string[] = [];
  let kept: unknown;
  const warned: unknown[] = [];
  const row = (n: string) => ({ agentId: `agt_${n}`, folderId: `fld_${n}`, name: n, kind: "agent", runtime: "vyre", paused: false, madeFor: "prj_1" });
  const extras = createPeopleExtras({
    access: () => ({ info: () => null, groupsOf: () => [], grantsOn: () => [] }) as never,
    db: { all: () => [] },
    warn: (_m, f) => void warned.push(f),
    call: (name, input) => {
      if (name === "agents.folders_of") return Promise.resolve([row("a"), row("b")]);
      const id = (input as { resource?: { id: string } }).resource?.id;
      if (id === "agt_b") return Promise.reject(new Error("the disk is full"));
      order.push(id ?? name);
      if (name === "agents.reassign_owned") kept = (input as { keep?: string[] }).keep;
      return Promise.resolve(1);
    },
  });
  const { owned } = extras("members", {}) as {
    owned: { apply(p: string, kind: string, action: string, to?: string): Promise<number> };
  };
  assert.equal(await owned.apply("usr_pat", "agents", "reassign", "usr_admin"), 1);
  assert.deepEqual(order, ["fld_a", "agt_a", "agents.reassign_owned", "fld_b", "fld_b"], "one agent at a time, its own row last, and a move that fails is tried once more");
  assert.deepEqual(kept, ["agt_b"]);
  assert.deepEqual(warned, [{ agentId: "agt_b", code: "internal.unexpected" }]);
});

test("a removal plan still opens when nobody can say how many private agents pause, and the log says so", async () => {
  const warned: unknown[] = [];
  const extras = createPeopleExtras({
    access: () => ({ info: () => null, groupsOf: () => [], grantsOn: () => [] }) as never,
    db: { all: () => [] },
    warn: (_m, f) => void warned.push(f),
    call: () => Promise.reject(new Error("the agents are not there")),
  });
  const { owned } = extras("members", {}) as { owned: { pausesPrivate(p: string): Promise<number> } };
  assert.equal(await owned.pausesPrivate("usr_pat"), 0);
  assert.deepEqual(warned, [{ person: "usr_pat", code: "internal.unexpected" }]);
});

test("attention is Needs you from tasks plus unread from chat, asked as the person, with a module that is not live counting zero and a bad answer counting zero", async () => {
  const live = build({ "tasks.attention": 3, "chat.attention": 7 });
  const a = (
    live.extras("spaces", {}) as { attention: { of(p: string): Promise<{ needsYou: number; unread: number }> } }
  ).attention;
  assert.deepEqual(await a.of("usr_maya"), { needsYou: 3, unread: 7 });
  assert.deepEqual(
    live.calls.map((c) => [c.name, c.as]),
    [
      ["tasks.attention", { principal: { kind: "person", id: "usr_maya" } }],
      ["chat.attention", { principal: { kind: "person", id: "usr_maya" } }],
    ],
  );
  const partly = build({ "tasks.attention": 2 });
  const b = (
    partly.extras("spaces", {}) as { attention: { of(p: string): Promise<{ needsYou: number; unread: number }> } }
  ).attention;
  assert.deepEqual(await b.of("usr_maya"), { needsYou: 2, unread: 0 });
  const odd = build({ "tasks.attention": -4, "chat.attention": "x" });
  const c = (
    odd.extras("spaces", {}) as { attention: { of(p: string): Promise<{ needsYou: number; unread: number }> } }
  ).attention;
  assert.deepEqual(await c.of("usr_maya"), { needsYou: 0, unread: 0 });
});

test("somebody who leaves gets out when nobody can say which agents they have, and it is written in the log; an admin's removal stops there instead", async () => {
  const warned: string[] = [];
  const extras = createPeopleExtras({
    access: () => ({ info: () => null, groupsOf: () => [] }) as never,
    db: { all: () => [] },
    call: async (name) => {
      if (name.startsWith("agents.")) throw new Error("disk trouble");
      throw new NoHostCall(name);
    },
    warn: (msg) => void warned.push(msg),
  });
  const leaver = extras("spaces", { principal: { kind: "person", id: "usr_pat" } }) as {
    handMyAgentsTo(to: string): Promise<{ count: number; names: string[]; stayed: string[]; unknown?: true }>;
  };
  assert.deepEqual(await leaver.handMyAgentsTo("usr_admin"), { count: 0, names: [], stayed: [], unknown: true });
  assert.equal(warned.length, 1);
  const { owned } = extras("members", admin) as { owned: { handOnClosedAgents(p: string): Promise<void> } };
  await assert.rejects(owned.handOnClosedAgents("usr_pat"), /disk trouble/);
});
