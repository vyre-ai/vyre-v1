// The Chief of Staff's daily look: a person's own switch and ideas, in their Personal Space, off until they turn it on, once a day. No agent can touch it.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { contractErrors, failure, harness, DANA, NOW } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import type { AgentsCtx } from "../projections.ts";

type Answer = ReturnType<typeof JSON.parse>;
const h = handlers as unknown as Record<string, (ctx: AgentsCtx, input: unknown) => Promise<Answer>>;
const call = async (ctx: AgentsCtx, cap: string, input: Record<string, unknown> = {}): Promise<Answer> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};

/** A server with one dated task, one of the person's own AI accounts, a search and a model that picks the one result. */
function world(kind: "personal" | "team" = "personal"): Harness {
  const hn = harness();
  Object.assign(hn.world.handlers, {
    "spaces.get": () => ({ space: { kind } }),
    "calendar.list_calendars": () => ({ calendars: [] }),
    "members.list": () => ({ people: [{ name: "Dana Reyes" }] }),
    "records.query": () => ({ rows: [{ fields: { name: "Maya Chen" } }] }),
    "tasks.list": () => ({ tasks: [{ title: "Visa run to Penang", due: NOW + 5 * 86_400_000 }] }),
    "engine.my_ai": () => ({ accounts: [{ ref: "acc_1", usable: true, kind: "subscription" }] }),
    "engine.complete": (i: { system: string }) => ({
      text: i.system.startsWith("You look ahead")
        ? JSON.stringify([{ place: "Penang", date: "2025-10-14", topic: "consulate holiday" }])
        : JSON.stringify([{ idea: "The consulate is closed on Friday.", about: 1, link: 1 }]),
    }),
    "computers.chrome.search": () => ({ results: [{ title: "Holidays", url: "https://example.org/h", snippet: "closed Friday" }] }),
  });
  return hn;
}
let n = 0;
const failures: unknown[] = [];
const noted = (e: unknown): void => void failures.push(e);
const key = () => ({ idempotencyKey: `k${++n}` });
const asked = (hn: Harness, cap: string) => hn.world.calls.filter(c => c.cap === cap);

test("off until the person turns it on, and nothing is read or searched while it is off", async () => {
  const hn = world();
  assert.deepEqual(await call(hn.ctx, "agents.look.get"), { available: true, on: false, ideas: [] });
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 });
  assert.equal(asked(hn, "tasks.list").length + asked(hn, "computers.chrome.search").length, 0);
});

test("turned on, it runs once a day and keeps the ideas for that person, who can mark them", async () => {
  const hn = world();
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: true, ideas: 1 });
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 }, "opening Home again the same day does nothing");
  const got = await call(hn.ctx, "agents.look.get");
  assert.equal(got.on, true);
  assert.equal(got.ideas[0].text, "The consulate is closed on Friday.");
  assert.equal(got.ideas[0].url, "https://example.org/h");
  await call(hn.ctx, "agents.look.mark", { ideaId: got.ideas[0].ideaId, mark: "knew" });
  assert.equal((await call(hn.ctx, "agents.look.get")).ideas[0].mark, "knew");
  await call(hn.ctx, "agents.look.missed", { idempotencyKey: "k1", text: "My passport runs out in May." });
  assert.equal(hn.rows("SELECT text FROM agents_missed WHERE personId = ?", DANA).length, 1);
  // somebody else sees none of it and cannot mark it
  const other = hn.person("usr_maya");
  assert.deepEqual((await call(other, "agents.look.get")).ideas, []);
  assert.equal(await failure(() => h["agents.look.mark"]!(other, { ideaId: got.ideas[0].ideaId, mark: "no" })), "validation.not_found");
});

test("turned off, Home asking starts nothing", async () => {
  const hn = world();
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  await call(hn.ctx, "agents.look.set", { on: false });
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 });
  assert.equal(asked(hn, "engine.complete").length, 0);
});

test("two devices opening at the same moment make one look", async () => {
  const hn = world();
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  const both = await Promise.all([call(hn.ctx, "agents.look.run", key()), call(hn.ctx, "agents.look.run", key())]);
  assert.deepEqual(both.map((x: { ran: boolean }) => x.ran).sort(), [false, true]);
  assert.equal(asked(hn, "computers.chrome.search").length, 1);
});

test("a look that failed can be made at the next opening", async () => {
  const hn = world();
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  const handlers = hn.world.handlers as Record<string, unknown>;
  const fine = handlers["engine.complete"];
  handlers["engine.complete"] = () => {
    throw new Error("the model is down");
  };
  await assert.rejects(call(hn.ctx, "agents.look.run", key()));
  handlers["engine.complete"] = fine;
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: true, ideas: 1 });
});

test("an agent is refused on every one of them, even one acting for the person", async () => {
  const hn = world();
  const agent = hn.as({ kind: "agent", id: "agt_chief" }, DANA);
  const all: [string, Record<string, unknown>][] = [
    ["agents.look.get", {}],
    ["agents.look.set", { on: true }],
    ["agents.look.run", {}],
    ["agents.look.mark", { ideaId: "ida_x", mark: "no" }],
    ["agents.look.missed", { idempotencyKey: "k2", text: "x" }],
  ];
  for (const [cap, input] of all) assert.equal(await failure(() => h[cap]!(agent, input)), "permission.no_grant", cap);
});

test("a Space that cannot be told apart has no switch and cannot be given one", async () => {
  const hn = world();
  (hn.world.handlers as Record<string, unknown>)["spaces.get"] = () => { throw new Error("busy"); };
  assert.deepEqual(await call(hn.ctx, "agents.look.get"), { available: false, on: false, ideas: [] });
  assert.equal(await failure(() => h["agents.look.set"]!(hn.ctx, { on: true })), "validation.precondition_failed");
});

const events = (hn: Harness, list: Record<string, unknown>[], mine: Record<string, string>): void => {
  Object.assign(hn.world.handlers, {
    "calendar.list_calendars": () => ({ calendars: [{ id: "cal_1" }] }),
    "calendar.list_events": () => ({ events: list }),
    "calendar.get_event": (i: { eventId: string }) => (mine[i.eventId] ? { mine: { response: mine[i.eventId] } } : i.eventId === "e5" ? { own: true } : {}),
    "tasks.list": () => ({ tasks: [] }),
  });
};
const turnedOn = async (hn: Harness): Promise<void> => void (await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" }));

test("an invite the person has not accepted is never read", async () => {
  const hn = world();
  const at = NOW + 86_400_000;
  const guests = [{ email: "dana@example.com" }];
  events(hn, [
    { id: "e1", title: "Stranger invite", startsAt: at, attendees: guests, organizer: "x@evil.test" },
    { id: "e2", title: "Declined party", startsAt: at, attendees: guests },
    { id: "e3", title: "Added by someone else", startsAt: at, organizer: "x@evil.test" },
    { id: "e4", title: "Accepted dinner", startsAt: at, attendees: guests, organizer: "a@example.com" },
    { id: "e5", title: "My own dentist", startsAt: at },
  ], { e1: "needs_action", e2: "declined", e4: "accepted" });
  await turnedOn(hn);
  await call(hn.ctx, "agents.look.run", key());
  const prompt = (asked(hn, "engine.complete")[0] as { input: { prompt: string } }).input.prompt;
  for (const title of ["Accepted dinner", "My own dentist"]) assert.ok(prompt.includes(title), title);
  for (const title of ["Stranger invite", "Declined party", "Added by someone else"]) assert.ok(!prompt.includes(title), title);
});

test("no search holds the name of a person from the Space, the guests or the contacts, and none is made when names cannot be read", async () => {
  const hn = world();
  events(hn, [{ id: "e1", title: "Lunch", startsAt: NOW + 86_400_000, attendees: [{ email: "zorblat.quimby@example.com" }] }], { e1: "accepted" });
  const handlers = hn.world.handlers as Record<string, unknown>;
  handlers["engine.complete"] = (i: { system: string }) => ({
    text: i.system.startsWith("You look ahead")
      ? JSON.stringify(["lawyer Dana", "offer Maya", "quimby offer"].map(topic => ({ place: "Penang", date: "2025-10-14", topic })))
      : "[]",
  });
  await turnedOn(hn);
  await call(hn.ctx, "agents.look.run", key());
  assert.equal(asked(hn, "computers.chrome.search").length, 0);
  for (const cap of ["members.list", "records.query"]) {
    const other = world();
    delete (other.world.handlers as Record<string, unknown>)[cap];
    await turnedOn(other);
    await assert.rejects(call(other.ctx, "agents.look.run", key()), cap);
    assert.equal(asked(other, "computers.chrome.search").length, 0);
  }
});

test("a look that keeps failing is tried twice a day and no more", async () => {
  const hn = world();
  await turnedOn(hn);
  (hn.world.handlers as Record<string, unknown>)["engine.complete"] = () => { throw new Error("down"); };
  for (let i = 0; i < 5; i++) await call(hn.ctx, "agents.look.run", key()).catch(noted);
  assert.equal(asked(hn, "engine.complete").length, 2);
  hn.advance(86_400_000);
  await call(hn.ctx, "agents.look.run", key()).catch(noted);
  assert.equal(asked(hn, "engine.complete").length, 3, "tomorrow it tries again");
});

test("changing the time zone back and forth makes no extra looks", async () => {
  const hn = world();
  let ran = 0;
  for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Pacific/Kiritimati"]) {
    await call(hn.ctx, "agents.look.set", { on: true, zone });
    if ((await call(hn.ctx, "agents.look.run", key())).ran) ran++;
  }
  assert.equal(ran, 1);
});

test("the run does nothing in a Space that cannot be told apart, also with a switch left on", async () => {
  const hn = world();
  await turnedOn(hn);
  (hn.world.handlers as Record<string, unknown>)["spaces.get"] = () => { throw new Error("busy"); };
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 });
  assert.equal(asked(hn, "tasks.list").length, 0);
});

test("a person who leaves takes the switch, the ideas and what they wrote with them", async () => {
  const hn = world();
  await turnedOn(hn);
  await call(hn.ctx, "agents.look.run", key());
  await call(hn.ctx, "agents.look.missed", { idempotencyKey: "z", text: "private" });
  const left = consumers["agents.person_left"] as unknown as { run(ctx: AgentsCtx, event: unknown): Promise<unknown> };
  await left.run(hn.as({ kind: "service", id: "svc_host" } as unknown as AgentsCtx["principal"]), { payload: { personId: DANA } });
  for (const table of ["agents_look", "agents_idea", "agents_missed"]) assert.equal(hn.rows(`SELECT 1 FROM ${table}`).length, 0, table);
});

test("Hide this is remembered for the person, so the offer stays away on their other devices too", async () => {
  const hn = world();
  await call(hn.ctx, "agents.look.set", { on: false, hide: true });
  assert.deepEqual(await call(hn.ctx, "agents.look.get"), { available: true, on: false, hidden: true, ideas: [] });
  await turnedOn(hn);
  assert.equal((await call(hn.ctx, "agents.look.get")).hidden, undefined);
});

for (const [what, stop] of [
  ["leaves", async (hn: Harness) => void (await (consumers["agents.person_left"] as unknown as { run(ctx: AgentsCtx, event: unknown): Promise<unknown> }).run(hn.ctx, { payload: { personId: DANA } }))],
  ["turns it off", async (hn: Harness) => void (await call(hn.ctx, "agents.look.set", { on: false }))],
] as const)
  test(`a person who ${what} while a look is running gets nothing saved, and nothing more is sent out`, async () => {
    for (const at of [1, 2]) {
      const hn = world();
      const complete = (hn.world.handlers as Record<string, (i: unknown) => unknown>)["engine.complete"]!;
      let n = 0;
      (hn.world.handlers as Record<string, unknown>)["engine.complete"] = async (i: unknown) => {
        if (++n === at) await stop(hn);
        return complete(i);
      };
      await turnedOn(hn);
      assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 });
      assert.equal(hn.rows("SELECT * FROM agents_idea").length, 0);
      if (at === 1) assert.equal(asked(hn, "computers.chrome.search").length, 0);
    }
  });

test("a person who turns it off before the AI is asked has nothing sent to it", async () => {
  const hn = world();
  const handlers = hn.world.handlers as Record<string, (i: unknown) => unknown>;
  const members = handlers["members.list"]!;
  handlers["members.list"] = async (i: unknown) => {
    await call(hn.ctx, "agents.look.set", { on: false });
    return members(i);
  };
  await turnedOn(hn);
  assert.deepEqual(await call(hn.ctx, "agents.look.run", key()), { ran: false, ideas: 0 });
  assert.equal(asked(hn, "engine.complete").length, 0);
});

test("an event counts when the calendar says it is the person's own or they said yes, and not otherwise", async () => {
  const hn = world();
  const event = (id: string, title: string) => ({ id, title, startsAt: NOW + 86_400_000 });
  const answers: Record<string, unknown> = { a: { own: true }, b: { mine: { response: "accepted" } }, c: { mine: { response: "needs_action" } }, d: {} };
  Object.assign(hn.world.handlers, {
    "calendar.list_calendars": () => ({ calendars: [{ id: "cld_1" }] }),
    "calendar.list_events": () => ({ events: [event("a", "Own dentist"), event("b", "Accepted dinner"), event("c", "Unanswered offer"), event("d", "Somebody else's")] }),
    "calendar.get_event": (i: { eventId: string }) => answers[i.eventId],
  });
  await turnedOn(hn);
  await call(hn.ctx, "agents.look.run", key());
  const read = JSON.stringify(asked(hn, "engine.complete")[0]);
  assert.match(read, /Own dentist/);
  assert.match(read, /Accepted dinner/);
  assert.doesNotMatch(read, /Unanswered offer|Somebody else/);
});

test("a contact on a later page of contacts is kept out of searches too", async () => {
  const hn = world();
  Object.assign(hn.world.handlers, {
    "records.query": (i: { cursor?: string }) => (i.cursor ? { rows: [{ fields: { name: "Quimby Ash" } }] } : { rows: [], next: "p2" }),
    "engine.complete": (i: { system: string }) => ({
      text: i.system.startsWith("You look ahead") ? JSON.stringify([{ place: "Penang", date: "2025-10-14", topic: "Quimby offer" }]) : "[]",
    }),
  });
  await turnedOn(hn);
  await call(hn.ctx, "agents.look.run", key());
  assert.equal(asked(hn, "computers.chrome.search").length, 0);
});

test("the look uses the small model of the person's own account", async () => {
  const hn = world();
  Object.assign(hn.world.handlers, {
    "engine.my_ai": () => ({ accounts: [{ ref: "acc_1", usable: true, kind: "subscription", driver: "claude_code" }] }),
    "engine.models.list": () => ({ models: [{ model: "claude-opus-5-6" }, { model: "claude-haiku-5-5" }] }),
  });
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok", ...key() });
  await call(hn.ctx, "agents.look.run", key());
  const used = asked(hn, "engine.complete").map(c => (c as { input: { model?: string } }).input.model);
  assert.deepEqual(used, ["claude-haiku-5-5", "claude-haiku-5-5"]);
});

test("something new wakes another look when the day has found nothing, at most three in a day", async () => {
  const hn = world();
  const due = NOW + 5 * 86_400_000;
  let tasks: { title: string; due: number }[] = [];
  let finds = false;
  Object.assign(hn.world.handlers, {
    "tasks.list": () => ({ tasks }),
    "engine.complete": (i: { system: string }) => ({
      text: i.system.startsWith("You look ahead")
        ? JSON.stringify([{ place: "Penang", date: "2025-10-14", topic: "consulate holiday" }])
        : JSON.stringify(finds ? [{ idea: "The consulate is closed on Friday.", about: 1, link: 1 }] : []),
    }),
  });
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  const run = () => call(hn.ctx, "agents.look.run", key());
  assert.deepEqual(await run(), { ran: true, ideas: 0 }, "an empty morning");
  assert.deepEqual(await run(), { ran: false, ideas: 0 }, "nothing new, nothing runs");
  tasks = [{ title: "Visa run to Penang", due }];
  assert.deepEqual(await run(), { ran: true, ideas: 0 }, "a new task wakes it");
  assert.deepEqual(await run(), { ran: false, ideas: 0 }, "the same task does not wake it twice");
  tasks = [];
  assert.deepEqual(await run(), { ran: false, ideas: 0 }, "a thing taken away wakes nothing");
  finds = true;
  tasks = [{ title: "Renew passport", due }];
  assert.deepEqual(await run(), { ran: true, ideas: 1 }, "the third look");
  const spent = asked(hn, "engine.complete").length;
  tasks = [...tasks, { title: "Fly home", due }];
  assert.deepEqual(await run(), { ran: false, ideas: 0 }, "ideas are there, and three looks are the most");
  assert.equal(asked(hn, "engine.complete").length, spent);
});

test("a woken look that fails is tried again only while looks are left", async () => {
  const hn = world();
  let tasks: { title: string; due: number }[] = [];
  let broken = false;
  Object.assign(hn.world.handlers, {
    "tasks.list": () => ({ tasks }),
    "engine.complete": () => {
      if (broken) throw new Error("the account did not answer");
      return { text: "[]" };
    },
  });
  await call(hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
  const run = () => call(hn.ctx, "agents.look.run", key());
  await run();
  broken = true;
  tasks = [{ title: "Visa run to Penang", due: NOW + 5 * 86_400_000 }];
  await assert.rejects(run());
  await assert.rejects(run());
  assert.deepEqual(await run(), { ran: false, ideas: 0 });
});
