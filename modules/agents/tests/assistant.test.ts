// Every person gets a private assistant when their account exists, with or without an AI account; a repeat delivery makes no second one.
// @reads /modules/agents/impl.ts
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, periodic } from "../impl.ts";
import { assistantNames, possessive } from "../handlers/crud.ts";
import { DANA, LEO, harness } from "../fixtures/harness.ts";

const run = consumers["agents.ensure_assistant"].run;
const born = (id: string, name: string, kind = "person") => ({ payload: { principalId: id, kind, name } });

test("a person's account makes one private assistant owned by them, and a second delivery finds it", async () => {
  const hn = harness();
  const [id] = await run(hn.ctx, born(DANA, "Dana Reyes"));
  assert.match(id!, /^agt_/);
  const again = await run(hn.ctx, born(DANA, "Dana Reyes"));
  assert.deepEqual(again, [id]);
  const listed = (
    (await (
      await import("../impl.ts")
    ).handlers["agents.list"]!(hn.ctx as never, { section: "personal", limit: 100 })) as any
  ).agents;
  const mine = listed.filter((a: any) => a.ownerId === DANA);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].role, "assistant");
  assert.equal(mine[0].name, "Dana’s Assistant");
});

test("two people with the same first name each get their own; agents and services get none", async () => {
  const hn = harness();
  const a = await run(hn.ctx, born(DANA, "Dana Reyes"));
  const b = await run(hn.ctx, born(LEO, "Dana Okafor"));
  assert.notDeepEqual(a, b);
  assert.deepEqual(await run(hn.ctx, born("agt_x", "Helper", "agent")), []);
  assert.deepEqual(await run(hn.ctx, born("svc_x", "Service", "service")), []);
});

test("the assistant belongs to its person alone: another member's list does not show it, and the lookup is by what create stores", async () => {
  const { handlers } = await import("../impl.ts");
  const list = handlers["agents.list"] as unknown as (
    c: unknown,
    i: unknown,
  ) => Promise<{ agents: { agentId: string; ownerId: string; role?: string; name: string }[] }>;
  const get = handlers["agents.get"] as unknown as (c: unknown, i: unknown) => Promise<{ agent: { role?: string } }>;
  const hn = harness();
  const [id] = await run(hn.person(DANA), born(DANA, "Dana Reyes"));
  hn.allowOnly(() => true); // even a Space where everyone may view every agent, and an admin who sees all: the assistant stays its owner's
  // what the console assistant reads to find it: agentId, ownerId and role === "assistant"
  const mine = (await list(hn.person(DANA), { section: "personal", limit: 100 })).agents.find((a) => a.agentId === id);
  assert.deepEqual(mine && [mine.ownerId, mine.role], [DANA, "assistant"]);
  assert.equal(
    (await get(hn.person(DANA), { agentId: id! })).agent.role,
    "assistant",
    "create stores the role the lookup matches",
  );
  // another member: not in any section of their list, and a direct get answers as if it did not exist
  for (const section of ["personal", "shared", "space", undefined]) {
    const seen = (await list(hn.person(LEO), { ...(section ? { section } : {}), limit: 100 })).agents;
    assert.ok(!seen.some((a) => a.agentId === id), `not in ${section ?? "the default list"}`);
  }
  await assert.rejects(
    () => get(hn.person(LEO), { agentId: id! }),
    (e: any) => (e?.error?.code ?? e?.code) === "validation.not_found",
  );
  // a second delivery (and a delivery for a differently written name) finds it and makes no duplicate
  assert.deepEqual(await run(hn.person(DANA), born(DANA, "Dana R.")), [id]);
  const again = (await list(hn.person(DANA), { section: "personal", limit: 100 })).agents.filter(
    (a) => a.ownerId === DANA && a.role === "assistant",
  );
  assert.equal(again.length, 1);
});

test("the assistant name is possessive with a typographic apostrophe, and a name ending in s takes none", () => {
  assert.equal(possessive("Ilian"), "Ilian’s");
  assert.equal(possessive("James"), "James’");
  assert.deepEqual(assistantNames("usr_abcdefgh", "Ilian Ibarra"), [
    "Ilian’s Assistant",
    "Ilian’s Assistant abcd",
    "Assistant abcdef",
  ]);
  assert.deepEqual(assistantNames("usr_abcdefgh", "James Cross"), [
    "James’ Assistant",
    "James’ Assistant abcd",
    "Assistant abcdef",
  ]);
  assert.deepEqual(assistantNames("usr_abcdefgh", undefined), ["Assistant", "My Assistant", "Assistant abcdef"]);
  assert.deepEqual(assistantNames("usr_abcdefgh", "  "), ["Assistant", "My Assistant", "Assistant abcdef"]);
  assert.equal(assistantNames("usr_abcdefgh", "Ilian")[0], "Ilian’s Assistant");
  assert.deepEqual(
    assistantNames("usr_abcdefgh", "olivia reyes"),
    ["Olivia’s Assistant", "Olivia’s Assistant abcd", "Assistant abcdef"],
    "the first name only, its first letter capitalised, never the full name",
  );
  assert.equal(assistantNames("usr_abcdefgh", "olivia", false)[0], "olivia’s Assistant");
});

test("on boot an assistant still called by the old default is renamed with its folder; one the person renamed is not", async () => {
  const { handlers } = await import("../impl.ts");
  const get = handlers["agents.get"] as unknown as (
    c: unknown,
    i: unknown,
  ) => Promise<{ agent: { name: string; folderId?: string } }>;
  const rename = periodic["agents.assistant_names"].run;
  const hn = harness();
  const people = hn.world.principals as unknown as Array<{ id: string; kind: string; name: string; status: string }>;
  people.push(
    { id: DANA, kind: "person", name: "Dana Reyes", status: "active" },
    { id: LEO, kind: "person", name: "Leo James", status: "active" },
  );
  const [dana] = await run(hn.person(DANA), born(DANA, "Dana Reyes"));
  const [leo] = await run(hn.person(LEO), born(LEO, "Leo James"));
  // make both look like a Space from before the rule: the old default name, written the way the old code did
  const update = handlers["agents.update"] as unknown as (c: unknown, i: unknown) => Promise<unknown>;
  await update(hn.person(DANA), { agentId: dana!, patch: { name: "Dana Assistant" } });
  await update(hn.person(LEO), { agentId: leo!, patch: { name: "Leo Helper" } }); // renamed by hand: never touched
  assert.deepEqual(await rename(hn.ctx), [dana]);
  assert.equal((await get(hn.person(DANA), { agentId: dana! })).agent.name, "Dana’s Assistant");
  assert.equal((await get(hn.person(LEO), { agentId: leo! })).agent.name, "Leo Helper");
  assert.deepEqual(await rename(hn.ctx), [], "a second boot finds nothing to do");
  const folder = hn.world.calls
    .filter((c) => c.cap === "files.folder.rename")
    .map((c) => (c.input as { name: string }).name);
  assert.ok(folder.includes("Dana’s Assistant"), "the folder followed the name");
});

test("a changed display name moves an assistant that wears the default; one the person renamed stays", async () => {
  const { handlers } = await import("../impl.ts");
  const get = handlers["agents.get"] as unknown as (c: unknown, i: unknown) => Promise<{ agent: { name: string } }>;
  const update = handlers["agents.update"] as unknown as (c: unknown, i: unknown) => Promise<unknown>;
  const changed = consumers["agents.assistant_rename"].run;
  const hn = harness();
  const [dana] = await run(hn.person(DANA), born(DANA, "Dana Reyes"));
  const [leo] = await run(hn.person(LEO), born(LEO, "Leo James"));
  await update(hn.person(LEO), { agentId: leo!, patch: { name: "Scout" } });
  const ev = (person: string, before: string, after: string, key = "profile.display_name") => ({
    payload: { key, scope: "person", person, before, after },
  });
  assert.deepEqual(await changed(hn.ctx, ev(DANA, "Dana Reyes", "Ines Reyes")), [dana]);
  assert.equal((await get(hn.person(DANA), { agentId: dana! })).agent.name, "Ines’ Assistant");
  assert.deepEqual(await changed(hn.ctx, ev(LEO, "Leo James", "Leon James")), [], "a name the person chose is kept");
  assert.deepEqual(
    await changed(hn.ctx, ev(DANA, "Ines Reyes", "Ines Reyes", "profile.title")),
    [],
    "other settings are ignored",
  );
});

test("on boot with the people list not readable, the exact old shape '<First> Assistant' is still renamed; other names are not", async () => {
  const { handlers } = await import("../impl.ts");
  const get = handlers["agents.get"] as unknown as (c: unknown, i: unknown) => Promise<{ agent: { name: string } }>;
  const update = handlers["agents.update"] as unknown as (c: unknown, i: unknown) => Promise<unknown>;
  const hn = harness();
  const [dana] = await run(hn.person(DANA), born(DANA, "Dana Reyes"));
  const [leo] = await run(hn.person(LEO), born(LEO, "Leo James"));
  await update(hn.person(DANA), { agentId: dana!, patch: { name: "Dana Assistant" } });
  await update(hn.person(LEO), { agentId: leo!, patch: { name: "Leo Reyes Helper" } });
  assert.deepEqual(
    await periodic["agents.assistant_names"].run(hn.ctx),
    [dana],
    "no principals in the world, the name shape alone decides",
  );
  assert.equal((await get(hn.person(DANA), { agentId: dana! })).agent.name, "Dana’s Assistant");
  assert.equal((await get(hn.person(LEO), { agentId: leo! })).agent.name, "Leo Reyes Helper");
  assert.equal(
    periodic["agents.assistant_names"].everyMs,
    15 * 60_000,
    "it retries, so a list that was not ready at boot is not missed for a week",
  );
});

test("the server finds a person's Assistant (the meeting close-out a transcript starts); the person finds their own; nobody else learns it", async () => {
  const { handlers } = await import("../impl.ts");
  const of = handlers["agents.assistant_of"] as unknown as (c: unknown, i: unknown) => Promise<{ agentId?: string }>;
  const hn = harness();
  const [id] = await run(hn.person(DANA), born(DANA, "Dana Reyes"));
  assert.deepEqual(
    await of(hn.as({ kind: "service", id: "svc_host" }), { personId: DANA }),
    { agentId: id },
    "the host, with nobody at a screen",
  );
  assert.deepEqual(await of(hn.person(DANA), { personId: DANA }), { agentId: id }, "the person themself");
  assert.deepEqual(
    await of(hn.as({ kind: "agent", id: "agt_other1" }, DANA), { personId: DANA }),
    { agentId: id },
    "an agent acting for the person",
  );
  assert.deepEqual(await of(hn.person(LEO), { personId: DANA }), {}, "another member learns nothing");
  assert.deepEqual(
    await of(hn.as({ kind: "service", id: "svc_form_x" }), { personId: DANA }),
    {},
    "nor a tenant service",
  );
  assert.deepEqual(
    await of(hn.as({ kind: "service", id: "svc_host" }), { personId: LEO }),
    {},
    "a person with no Assistant has none",
  );
});

// Larkin, 30 Nov 2026: a removed member's assistant folder was still under Agents/ (its delete waits for an approval), so the new member's assistant could not make a folder of the same name; the
// consumer failed five times and skipped the event for good, and the person had no assistant. Now the next free name is taken, and a daily sweep makes any assistant that is missing.
const takeFolder = async (hn: ReturnType<typeof harness>, name: string): Promise<void> => {
  const found = (await hn.ctx.call!("files.folder.search", { q: "Agents", scope: "folders", limit: 20 })) as {
    folders: Array<{ folderId: string; name: string }>;
  };
  const root = found.folders.find((f) => f.name === "Agents")!.folderId;
  await hn.ctx.call!("files.folder.create", { parentId: root, name, idempotencyKey: `held-${name}` });
};

test("a folder that keeps a name does not stop the assistant: the next name is taken", async () => {
  const hn = harness();
  await takeFolder(hn, "Dana’s Assistant");
  const [id] = await run(hn.ctx, born(DANA, "Dana Reyes"));
  assert.match(id!, /^agt_/, "an assistant was made");
  const { handlers } = await import("../impl.ts");
  const mine = (
    (await handlers["agents.list"]!(hn.person(DANA) as never, { section: "personal", limit: 100 })) as {
      agents: Array<{ ownerId: string; name: string; role?: string }>;
    }
  ).agents.filter((a) => a.ownerId === DANA && a.role === "assistant");
  assert.equal(mine.length, 1);
  assert.notEqual(mine[0]!.name, "Dana’s Assistant", "not the taken one");
});

test("every name taken still ends in an assistant, with a numbered name", async () => {
  const hn = harness();
  for (const n of assistantNames(DANA, "Dana Reyes")) await takeFolder(hn, n);
  const [id] = await run(hn.ctx, born(DANA, "Dana Reyes"));
  assert.match(id!, /^agt_/);
});

test("the hourly sweep gives an assistant to an active person who has none, and leaves the rest alone", async () => {
  const hn = harness();
  const sweep = periodic["agents.assistants_sweep"];
  assert.equal(sweep.everyMs, 60 * 60_000);
  assert.notEqual((sweep as { immediate?: boolean }).immediate, true, "never at boot: the start-up stays light");
  const had = await run(hn.ctx, born(LEO, "Leo Okafor"));
  const people = hn.world.principals as unknown as Array<{ id: string; kind: string; name: string; status: string }>;
  people.push(
    { id: DANA, kind: "person", name: "Dana Reyes", status: "active" },
    { id: LEO, kind: "person", name: "Leo Okafor", status: "active" },
  );
  const made = await sweep.run(hn.ctx);
  assert.equal(made.length, 1, "only Dana was missing one");
  assert.notDeepEqual(made, had);
  assert.deepEqual(await sweep.run(hn.ctx), [], "a second pass finds nothing to make");
});
