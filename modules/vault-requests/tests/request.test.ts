// Vault requests through the real handlers (spec 2.17, ARCH 7.8): a missing key is asked for by name, goes to the folder's managers as a card each, and is supplied either by attaching an
// item or by saving new fields in the folder; the requester gets Use (a handle) and a waiting Run resumes. The value of a key never appears in the thread: not in the request, a card, an event,
// a log line or the table. The in-memory db reads the module's migration and refuses a table the host's module guard would refuse.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import { handlers } from "../impl.ts";
import { columns, MIGRATION } from "../fixtures/db.ts";
import { FOLDER, NOW, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

interface RegCap {
  name: string;
  input: JsonSchema;
  output: JsonSchema;
}
const registry = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as {
  $defs: Record<string, JsonSchema>;
  capabilities: RegCap[];
};
const outputOk = (cap: string, out: unknown): void => {
  const c = registry.capabilities.find((x) => x.name === cap)!;
  assert.deepEqual(validate(c.output, out, "", registry.$defs), [], `${cap} output`);
};
const codeOf = (e: unknown): string | undefined =>
  e && typeof e === "object" && "error" in e ? (e as { error?: { code?: string } }).error?.code : undefined;
const failed = (p: Promise<unknown>): Promise<string | undefined> =>
  p.then(
    () => undefined,
    (e: unknown) => codeOf(e) ?? String(e),
  );

const ask = (w: World, who = "agt_helper", extra: Record<string, unknown> = {}) =>
  handlers["vault.request"](w.as(who, who.startsWith("agt") ? "agent" : "person"), {
    name: "Dana_Lawmatics",
    reason: "The intake run needs the Lawmatics key",
    folderId: FOLDER,
    idempotencyKey: `k_${who}`,
    ...extra,
  } as never);

test("every capability has a real handler, the table is the module's own, and the migration names it", () => {
  for (const k of [
    "vault.request",
    "vault.requests.list",
    "vault.requests.get",
    "vault.requests.fulfil",
    "vault.requests.decline",
    "vault.requests.cancel",
  ])
    assert.equal(typeof (handlers as Record<string, unknown>)[k], "function", k);
  const tables = columns(readFileSync(MIGRATION, "utf8"));
  assert.deepEqual([...tables.keys()], ["vault_requests_requests"]);
  assert.ok(tables.get("vault_requests_requests")!.cols.every((c) => c.name.length > 0));
});

test("a request goes to the folder's managers as one card each, holds names and no value, and tells the requester its status", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] } });
  const out = await ask(w, "agt_helper", { forRun: "run_intake", fields: ["api_key", "account"] });
  outputOk("vault.request", out);
  const r = out.request;
  assert.deepEqual(
    [r.name, r.fields, r.reason, r.state, r.forRun, r.folderId],
    [
      "Dana_Lawmatics",
      ["api_key", "account"],
      "The intake run needs the Lawmatics key",
      "waiting",
      "run_intake",
      FOLDER,
    ],
  );
  assert.deepEqual(r.requester, { kind: "agent", id: "agt_helper" });
  const tasks = w.called("tasks.create");
  assert.equal(tasks.length, 2, "one card for each manager");
  assert.deepEqual(
    tasks.map((t) => t.input["assigned"]),
    [
      { kind: "person", id: "usr_mira" },
      { kind: "person", id: "usr_noah" },
    ],
  );
  const t = tasks[0]!.input;
  assert.equal(t["kind"], "unblock");
  assert.deepEqual(t["source"], { kind: "manual", id: r.id });
  assert.deepEqual(
    t["actions"],
    [{ key: "cannot", label: "Don't allow", note: "optional" }],
    "no bare resolve: a key request closes only through fulfil or decline",
  );
  const block = (t["blocks"] as { type: string; data: Record<string, unknown> }[])[0]!;
  assert.equal(block.type, "vault_request");
  assert.deepEqual(block.data, {
    requestId: r.id,
    name: "Dana_Lawmatics",
    fields: ["api_key", "account"],
    reason: "The intake run needs the Lawmatics key",
    requester: { kind: "agent", id: "agt_helper" },
    forRun: "run_intake",
    folderId: FOLDER,
    state: "waiting",
  });
  assert.equal(r.taskId, "tsk_1");
  assert.deepEqual(w.events, [
    {
      name: "vault.requested",
      subject: r.id,
      payload: {
        requestId: r.id,
        name: "Dana_Lawmatics",
        fields: ["api_key", "account"],
        requester: { kind: "agent", id: "agt_helper" },
        forRun: "run_intake",
        taskId: "tsk_1",
      },
    },
  ]);
});

test("the same idempotency key answers with the same request; asking again while it waits answers with it too, and draws its card in the chat asked from", async () => {
  const w = world();
  const a = await ask(w);
  const b = await ask(w);
  assert.equal(b.request.id, a.request.id);
  assert.equal(w.called("tasks.create").length, 1, "no second card");
  const again = await handlers["vault.request"](
    { ...w.as("agt_helper", "agent", "usr_dana"), thread: "thr_new" } as never,
    { name: "Dana_Lawmatics", reason: "Connect Lawmatics", folderId: FOLDER, idempotencyKey: "another" } as never,
  );
  assert.equal(again.request.id, a.request.id, "the waiting request answers");
  assert.equal(w.called("tasks.create").length, 1, "nobody gets a second task");
  const posted = w.called("chat.post");
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.input["threadId"], "thr_new");
  const block = (posted[0]!.input["blocks"] as { type: string; data: Record<string, unknown> }[])[0]!;
  assert.deepEqual(
    [block.type, block.data["requestId"], block.data["threadId"], block.data["asker"], block.data["state"]],
    ["vault_request", a.request.id, "thr_new", "usr_dana", "waiting"],
    "the same request's secure field, where the person is now",
  );
  assert.deepEqual(
    w
      .called("tasks.update")
      .map((c) => [c.input["taskId"], (c.input["blocks"] as { data: Record<string, unknown> }[])[0]!.data["threadId"]]),
    [["tsk_1", "thr_new"]],
    "once the key is saved the agent carries on in the newest chat",
  );
  assert.notEqual(
    (await ask(w, "agt_helper", { idempotencyKey: "k3", name: "Dana_Other" })).request.id,
    a.request.id,
    "a different key is a different request",
  );
});

test("a request needs a handle-like name, a reason and valid field names; field names default to value", async () => {
  const w = world();
  assert.equal(await failed(ask(w, "agt_helper", { name: "dana lawmatics" })), "validation.bad_input");
  assert.equal(await failed(ask(w, "agt_helper", { reason: "  " })), "validation.bad_input");
  assert.equal(await failed(ask(w, "agt_helper", { fields: ["api key"] })), "validation.bad_input");
  assert.deepEqual((await ask(w)).request.fields, ["value"]);
});

test("without a folder, or when the folder's managers cannot be read, the Space's owners and admins decide; the requester never decides their own", async () => {
  const w = world();
  const out = await ask(w, "agt_helper", { folderId: undefined });
  assert.deepEqual(
    w.called("tasks.create").map((t) => t.input["assigned"]),
    [
      { kind: "person", id: "usr_admin" },
      { kind: "person", id: "usr_owner" },
    ],
  );
  assert.equal(out.request.folderId, undefined);
  const w2 = world({ folderUnreadable: true });
  await ask(w2);
  assert.deepEqual(w2.called("tasks.create").length, 2, "the folder could not be read, so the Space managers get it");
  assert.match(w2.warnings.join("\n"), /the folder's managers could not be read/);
  // a manager who asks is not asked: see the placeholder test below
  const none = world({ owners: [], admins: [], managers: {} });
  assert.equal(await failed(ask(none)), "validation.precondition_failed");
  assert.equal(none.db.dump().includes("Dana_Lawmatics"), false, "a request nobody can decide is not saved");
});

test("ruling 74: a key no folder claims is decided by the Space owner, even when the Space names its roles differently and no role holds Owner or Admin", async () => {
  const w = world({ owners: [], admins: [], managers: {}, spaceOwner: "usr_olivia" });
  const out = await ask(w, "agt_helper", { folderId: undefined });
  assert.deepEqual(
    w.called("tasks.create").map((t) => t.input["assigned"]),
    [{ kind: "person", id: "usr_olivia" }],
    "the owner is the one decider",
  );
  assert.equal(out.request.folderId, undefined);
  // the owner asking for their own key has nobody else to decide: it is made for them now (larkin-setup finding 1; it was refused before)
  const own = world({
    owners: [],
    admins: [],
    managers: {},
    spaceOwner: "usr_olivia",
    folders: [{ id: "vfd_mine", name: "Mine", scope: "mine" }],
  });
  const made = await handlers["vault.request"](own.as("usr_olivia"), {
    name: "Mine",
    reason: "I need it",
    idempotencyKey: "own",
  } as never);
  assert.equal(made.request.placeholder, true);
  assert.equal(own.called("tasks.create").length, 0);
});

test("a manager supplies the key by saving fields in the folder: the value goes to the vault once, the requester gets Use, the cards close and the waiting Run resumes", async () => {
  const w = world();
  const { request } = await ask(w, "agt_helper", { forRun: "run_intake", fields: ["api_key"] });
  w.events.length = 0;
  const SECRET = "sk_live_9f8e7d6c5b4a";
  const done = await handlers["vault.requests.fulfil"](w.as("usr_mira"), {
    requestId: request.id,
    fields: [{ key: "api_key", value: SECRET }],
  });
  outputOk("vault.requests.fulfil", done);
  assert.deepEqual([done.request.state, done.request.itemId, done.request.decidedAt], ["fulfilled", "vit_new", NOW]);
  const put = w.called("vault.item.put");
  assert.equal(put.length, 1);
  assert.deepEqual(put[0]!.input, {
    folderId: FOLDER,
    name: "Dana_Lawmatics",
    kind: "api_key",
    fields: [{ key: "api_key", value: SECRET, secret: true }],
    idempotencyKey: `${request.id}:put`,
  });
  assert.deepEqual(
    w.called("vault.share").map((c) => c.input),
    [
      {
        resource: { type: "vault_item", id: "vit_new" },
        subject: { kind: "agent", id: "agt_helper" },
        level: "use",
        idempotencyKey: `${request.id}:use`,
      },
    ],
  );
  assert.deepEqual(
    w.called("tasks.transition").map((c) => [c.input["taskId"], c.input["to"]]),
    [["tsk_1", "done"]],
  );
  assert.deepEqual(
    w.called("runs.resume").map((c) => c.input),
    [{ runId: "run_intake", reason: "key" }],
  );
  assert.deepEqual(w.events, [
    {
      name: "vault.request_fulfilled",
      subject: request.id,
      payload: {
        requestId: request.id,
        itemId: "vit_new",
        name: request.name,
        forRun: "run_intake",
        agentId: "agt_helper",
      },
    },
  ]);
  // the value went to the vault service and nowhere else
  const everywhere = JSON.stringify({
    rows: w.db.dump(),
    events: w.events,
    warnings: w.warnings,
    others: w.calls.filter((c) => c.cap !== "vault.item.put"),
  });
  assert.equal(everywhere.includes(SECRET), false, "the value is in the vault call only");
  assert.equal(JSON.stringify(done).includes(SECRET), false);
  assert.equal(
    JSON.stringify(
      await handlers["vault.requests.get"](w.as("agt_helper", "agent"), { requestId: request.id }),
    ).includes(SECRET),
    false,
  );
});

test("who can use the key through the agent (owner ruling, 3 Nov): only the person who asked by default, anyone who asks the agent when the approver says so", async () => {
  const card = { threadId: "thr_chat", agentId: "agt_helper", asker: "usr_sam" };
  const byDefault = world({ card });
  const a = await ask(byDefault, "agt_helper", { fields: ["api_key"] });
  await handlers["vault.requests.fulfil"](byDefault.as("usr_mira"), {
    requestId: a.request.id,
    fields: [{ key: "api_key", value: "sk_test_1" }],
  });
  assert.deepEqual(
    byDefault.called("access.share").map((c) => c.input),
    [
      {
        resource: { type: "vault_item", id: "vit_new" },
        subject: { kind: "agent", id: "agt_helper" },
        level: "use",
        source: "through-agent:usr_sam",
        idempotencyKey: `${a.request.id}:through`,
      },
    ],
  );

  const anyone = world({ card });
  const b = await ask(anyone, "agt_helper", { fields: ["api_key"] });
  const input = {
    requestId: b.request.id,
    fields: [{ key: "api_key", value: "sk_test_2" }],
    audience: "anyone" as const,
  };
  const fulfilIn = registry.capabilities.find((x) => x.name === "vault.requests.fulfil")!.input;
  assert.deepEqual(validate(fulfilIn, input, "", registry.$defs), [], "audience is part of the contract");
  await handlers["vault.requests.fulfil"](anyone.as("usr_mira"), input);
  assert.deepEqual(
    anyone.called("access.share").map((c) => c.input["source"]),
    ["through-agent:anyone"],
  );

  // no chat to read the asker from: the agent alone, as before; a person who asked needs nothing more
  const noCard = world();
  const c = await ask(noCard, "agt_helper", { fields: ["api_key"] });
  await handlers["vault.requests.fulfil"](noCard.as("usr_mira"), {
    requestId: c.request.id,
    fields: [{ key: "api_key", value: "sk_test_3" }],
  });
  assert.deepEqual(noCard.called("access.share"), []);
  const person = world({ card });
  const d = await ask(person, "usr_sam", { fields: ["api_key"] });
  await handlers["vault.requests.fulfil"](person.as("usr_mira"), {
    requestId: d.request.id,
    fields: [{ key: "api_key", value: "sk_test_4" }],
    audience: "anyone",
  });
  assert.deepEqual(person.called("access.share"), [], "only an agent's request has a through");
});

test("a manager can attach an item that already exists; it must hold the fields asked for", async () => {
  const w = world();
  const { request } = await ask(w, "agt_helper", { fields: ["api_key"] });
  assert.equal(
    await failed(handlers["vault.requests.fulfil"](w.as("usr_mira"), { requestId: request.id, itemId: "vit_thin" })),
    "validation.precondition_failed",
    "that item has no api_key field",
  );
  assert.equal(
    await failed(handlers["vault.requests.fulfil"](w.as("usr_mira"), { requestId: request.id, itemId: "vit_none" })),
    "Error: no such item",
    "the vault refuses what the manager cannot see",
  );
  assert.equal(w.called("vault.share").length, 0, "nothing was shared by a refused attempt");
  const done = await handlers["vault.requests.fulfil"](w.as("usr_mira"), { requestId: request.id, itemId: "vit_have" });
  assert.deepEqual([done.request.state, done.request.itemId], ["fulfilled", "vit_have"]);
  assert.equal(w.called("vault.item.put").length, 0, "no new item for an attached one");
  assert.equal(w.called("vault.share")[0]!.input["level"], "use");
  assert.equal(w.called("runs.resume").length, 0, "no Run was waiting");
});

test("fulfil needs exactly one of an item and fields, every field asked for, and a folder for a new item", async () => {
  const w = world();
  const { request } = await ask(w, "agt_helper", { fields: ["api_key", "account"], folderId: undefined });
  const mgr = w.as("usr_admin");
  assert.equal(await failed(handlers["vault.requests.fulfil"](mgr, { requestId: request.id })), "validation.bad_input");
  assert.equal(
    await failed(
      handlers["vault.requests.fulfil"](mgr, {
        requestId: request.id,
        itemId: "vit_have",
        fields: [{ key: "api_key", value: "x" }],
      }),
    ),
    "validation.bad_input",
  );
  assert.equal(
    await failed(
      handlers["vault.requests.fulfil"](mgr, {
        requestId: request.id,
        fields: [{ key: "api_key", value: "x" }],
        folderId: FOLDER,
      }),
    ),
    "validation.precondition_failed",
    "account is missing",
  );
  assert.equal(
    await failed(
      handlers["vault.requests.fulfil"](mgr, {
        requestId: request.id,
        fields: [
          { key: "api_key", value: "x" },
          { key: "account", value: "y" },
        ],
      }),
    ),
    "validation.precondition_failed",
    "no folder was named by the request or the manager",
  );
  const done = await handlers["vault.requests.fulfil"](mgr, {
    requestId: request.id,
    fields: [
      { key: "api_key", value: "x" },
      { key: "account", value: "y" },
    ],
    folderId: FOLDER,
  });
  assert.equal(done.request.state, "fulfilled");
  assert.equal(w.called("vault.item.put")[0]!.input["folderId"], FOLDER);
});

test("only a manager decides: the requester, a bystander and an agent get no say; a decided request cannot be decided again", async () => {
  const w = world();
  const { request } = await ask(w);
  const fields = [{ key: "value", value: "v" }];
  assert.equal(
    await failed(handlers["vault.requests.fulfil"](w.as("agt_helper", "agent"), { requestId: request.id, fields })),
    "permission.no_grant",
    "the requester cannot supply their own key",
  );
  assert.equal(
    await failed(handlers["vault.requests.fulfil"](w.as("usr_bystander"), { requestId: request.id, fields })),
    "validation.not_found",
    "a stranger cannot even see it",
  );
  assert.equal(
    await failed(handlers["vault.requests.decline"](w.as("usr_bystander"), { requestId: request.id })),
    "validation.not_found",
  );
  assert.equal(
    await failed(
      handlers["vault.requests.fulfil"](w.as("usr_mira", "agent", "usr_mira"), { requestId: request.id, fields }),
    ),
    undefined,
    "an agent acting for the manager may",
  );
  assert.equal(
    await failed(handlers["vault.requests.fulfil"](w.as("usr_mira"), { requestId: request.id, fields })),
    "validation.precondition_failed",
    "already fulfilled",
  );
  assert.equal(
    await failed(handlers["vault.requests.decline"](w.as("usr_mira"), { requestId: request.id })),
    "validation.precondition_failed",
  );
  assert.equal(
    await failed(handlers["vault.requests.cancel"](w.as("agt_helper", "agent"), { requestId: request.id })),
    "validation.precondition_failed",
  );
  assert.equal(w.called("vault.item.put").length, 1, "the key was saved once");
});

test("declining records the note, closes the cards as canceled and tells the waiting Run's owner through the event", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] } });
  const { request } = await ask(w, "agt_helper", { forRun: "run_x" });
  w.events.length = 0;
  const out = await handlers["vault.requests.decline"](w.as("usr_noah"), {
    requestId: request.id,
    note: " Use the shared one ",
  });
  outputOk("vault.requests.decline", out);
  const got = (await handlers["vault.requests.get"](w.as("agt_helper", "agent"), { requestId: request.id })).request;
  assert.deepEqual([got.state, got.note, got.decidedAt], ["declined", "Use the shared one", NOW]);
  assert.deepEqual(
    w.called("tasks.transition").map((c) => [c.input["taskId"], c.input["to"], c.input["note"]]),
    [
      ["tsk_1", "canceled", "Declined: Use the shared one"],
      ["tsk_2", "canceled", "Declined: Use the shared one"],
    ],
  );
  assert.deepEqual(w.events, [
    {
      name: "vault.request_declined",
      subject: request.id,
      payload: {
        requestId: request.id,
        name: request.name,
        forRun: "run_x",
        note: "Use the shared one",
        agentId: "agt_helper",
      },
    },
  ]);
  assert.equal(w.called("runs.resume").length, 0, "a declined request does not resume the Run");
  assert.equal(w.called("vault.share").length, 0);
});

test("the requester can withdraw their own request, and only they can", async () => {
  const w = world();
  const { request } = await ask(w);
  assert.equal(
    await failed(handlers["vault.requests.cancel"](w.as("usr_mira"), { requestId: request.id })),
    "permission.no_grant",
    "a manager decides; only the requester withdraws",
  );
  assert.equal(
    await failed(handlers["vault.requests.cancel"](w.as("usr_bystander"), { requestId: request.id })),
    "validation.not_found",
  );
  w.events.length = 0;
  outputOk(
    "vault.requests.cancel",
    await handlers["vault.requests.cancel"](w.as("agt_helper", "agent"), { requestId: request.id }),
  );
  assert.deepEqual(w.events, [
    { name: "vault.request_canceled", subject: request.id, payload: { requestId: request.id } },
  ]);
  assert.deepEqual(
    w.called("tasks.transition").map((c) => [c.input["to"], c.input["note"]]),
    [["canceled", "Withdrawn"]],
  );
  assert.equal(
    await failed(
      handlers["vault.requests.fulfil"](w.as("usr_mira"), {
        requestId: request.id,
        fields: [{ key: "value", value: "v" }],
      }),
    ),
    "validation.precondition_failed",
  );
});

test("the list shows what I asked for and what waits on me as a manager, newest first, filtered by state and mine, with paging", async () => {
  const w = world();
  const a = await ask(w, "agt_helper", { idempotencyKey: "a", name: "Key_A" });
  await ask(w, "agt_helper", { idempotencyKey: "b", name: "Key_B" });
  await ask(w, "agt_other", { idempotencyKey: "c", name: "Key_C" });
  await handlers["vault.requests.cancel"](w.as("agt_helper", "agent"), { requestId: a.request.id });
  const names = async (ctx: ReturnType<World["as"]>, input: Record<string, unknown> = {}): Promise<string[]> => {
    const out = await handlers["vault.requests.list"](ctx, input as never);
    outputOk("vault.requests.list", out);
    return out.requests.map((r) => r.name);
  };
  assert.deepEqual((await names(w.as("agt_helper", "agent"))).sort(), ["Key_A", "Key_B"], "an agent sees its own");
  assert.deepEqual(
    (await names(w.as("usr_mira"))).sort(),
    ["Key_A", "Key_B", "Key_C"],
    "a manager sees all that wait on them, decided or not",
  );
  assert.deepEqual(await names(w.as("usr_mira"), { state: "waiting" }).then((n) => n.sort()), ["Key_B", "Key_C"]);
  assert.deepEqual(await names(w.as("usr_mira"), { state: "canceled" }), ["Key_A"]);
  assert.deepEqual(await names(w.as("usr_mira"), { mine: true }), [], "mine: nothing Mira asked for");
  assert.deepEqual(
    await names(w.as("agt_helper", "agent"), { mine: false }),
    [],
    "mine false: nothing waits on the agent",
  );
  assert.deepEqual(await names(w.as("usr_bystander")), []);
  const first = await handlers["vault.requests.list"](w.as("usr_mira"), { limit: 2 });
  assert.equal(first.requests.length, 2);
  assert.equal(first.total, 3);
  assert.ok(first.next);
  const rest = await handlers["vault.requests.list"](w.as("usr_mira"), { cursor: first.next!, limit: 2 });
  assert.equal(rest.requests.length, 1);
  assert.equal(rest.next, undefined);
});

test("get shows a request to the requester and the managers and to nobody else; an agent acting for a person sees what that person asked", async () => {
  const w = world();
  const { request } = await ask(w, "usr_asker");
  outputOk("vault.requests.get", await handlers["vault.requests.get"](w.as("usr_asker"), { requestId: request.id }));
  outputOk("vault.requests.get", await handlers["vault.requests.get"](w.as("usr_mira"), { requestId: request.id }));
  assert.equal(
    codeOf(
      await handlers["vault.requests.get"](w.as("usr_bystander"), { requestId: request.id }).catch((e: unknown) => e),
    ),
    "validation.not_found",
  );
  const viaAgent = await handlers["vault.requests.get"](w.as("agt_x", "agent", "usr_asker"), { requestId: request.id });
  assert.equal(viaAgent.request.id, request.id);
  assert.equal(
    codeOf(
      await handlers["vault.requests.get"](w.as("usr_mira"), { requestId: "vrq_missing" }).catch((e: unknown) => e),
    ),
    "validation.not_found",
  );
});

test("a Team Space agent asking for two people keeps their requests apart, and each person reads their own card (3 Nov: a member's card vanished)", async () => {
  const w = world();
  const forDana = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_dana"), thread: "thr_dana" } as never,
    { name: "Fathom", reason: "Read the meetings", idempotencyKey: "d1" } as never,
  );
  const forEli = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_eli"), thread: "thr_eli" } as never,
    { name: "Fathom", reason: "Read the meetings", idempotencyKey: "e1" } as never,
  );
  assert.notEqual(forEli.request.id, forDana.request.id, "Eli's Fathom is not Dana's");
  // the person asked for reads it, as the card in their chat does, and sees it among their own; the other person does not
  assert.equal(
    (await handlers["vault.requests.get"](w.as("usr_dana"), { requestId: forDana.request.id })).request.id,
    forDana.request.id,
  );
  assert.deepEqual(
    (await handlers["vault.requests.list"](w.as("usr_dana"), { mine: true })).requests.map((r: { id: string }) => r.id),
    [forDana.request.id],
  );
  assert.equal(
    codeOf(
      await handlers["vault.requests.get"](w.as("usr_eli"), { requestId: forDana.request.id }).catch((e: unknown) => e),
    ),
    "validation.not_found",
    "nor the other person's",
  );
  assert.equal(
    codeOf(
      await handlers["vault.requests.fulfil"](w.as("usr_eli"), {
        requestId: forDana.request.id,
        fields: [{ key: "value", value: "x" }],
      }).catch((e: unknown) => e),
    ),
    "validation.not_found",
  );
});

test("owner ruling 3 Nov: the person an agent asked for adds their own key from their card into their own Mine; the agent gets no Use and nobody else's turn reaches it", async () => {
  const w = world();
  const { request } = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_dana"), thread: "thr_dana" } as never,
    { name: "Fathom", fields: ["api_key"], reason: "Read the meetings", idempotencyKey: "d1" } as never,
  );
  assert.deepEqual(
    (await handlers["vault.requests.list"](w.as("usr_dana"), { mine: false })).requests.map(
      (r: { id: string }) => r.id,
    ),
    [request.id],
    "her card lets her add it",
  );
  w.calls.length = 0;
  // the card offers the Team folder; her own key goes into her Mine all the same
  const done = await handlers["vault.requests.fulfil"](w.as("usr_dana"), {
    requestId: request.id,
    folderId: FOLDER,
    fields: [{ key: "api_key", value: "fth_secret" }],
  });
  assert.equal(done.request.state, "fulfilled");
  assert.deepEqual(
    w.called("vault.folders.create").map((c) => c.input["scope"]),
    ["mine"],
    "her Mine, made when she has none",
  );
  assert.equal(
    w.called("vault.item.put")[0]!.input["folderId"],
    "vfd_company",
    "the item went into that Mine folder (the stand-in answers every create with one id)",
  );
  assert.deepEqual(w.called("vault.share"), [], "no Use is shared: an agent reaches her Mine only on her turns");
  assert.deepEqual(
    w.called("tasks.get").concat(w.called("tasks.transition")),
    [],
    "she reads and closes no admin's row; those close from the event",
  );
  const ev = w.events.find((e) => e.name === "vault.request_fulfilled")!.payload as Record<string, unknown>;
  assert.deepEqual(
    [ev["threadId"], ev["agentId"], ev["asker"]],
    ["thr_dana", "agt_spark", "usr_dana"],
    "the agent carries on in her chat, for her",
  );
  assert.ok(!JSON.stringify(w.events).includes("fth_secret"));
});

test("14 Nov: an owner whose own Assistant asked them for a key adds it into their own Mine like anyone else, never the first shared folder; for the team only when they say anyone, or attach an item", async () => {
  // the owner's Space: every shared folder was Restricted, the card sent the first one, and the Assistant was refused its own key (above clearance) three times
  const shared = [{ id: "vfd_company_keys", name: "Company connections", scope: "shared" as const }];
  const w = world({ folders: shared });
  const { request } = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_owner"), thread: "thr_owner" } as never,
    {
      name: "Fathom",
      fields: ["api_key", "webhook_secret"],
      reason: "Read the meetings",
      idempotencyKey: "o1",
    } as never,
  );
  w.calls.length = 0;
  const done = await handlers["vault.requests.fulfil"](w.as("usr_owner"), {
    requestId: request.id,
    folderId: "vfd_company_keys",
    fields: [
      { key: "api_key", value: "fth_secret" },
      { key: "webhook_secret", value: "whs_secret" },
    ],
  });
  assert.equal(done.request.state, "fulfilled");
  assert.deepEqual(
    w.called("vault.folders.create").map((c) => c.input["scope"]),
    ["mine"],
    "their own Mine, made when they have none",
  );
  assert.equal(w.called("vault.item.put")[0]!.input["folderId"], "vfd_company", "not the shared folder the card sent");
  assert.deepEqual(w.called("vault.share"), [], "no Use is shared: their agent reaches their Mine on their turns");
  assert.ok(!JSON.stringify(w.events).includes("fth_secret") && !JSON.stringify(w.events).includes("whs_secret"));

  // "anyone who asks this agent" is the owner saying it is for the team: it goes where they chose, and is shared
  const w2 = world({ folders: [{ id: FOLDER, name: "Team", scope: "shared" }] });
  const r2 = await handlers["vault.request"](
    { ...w2.as("agt_spark", "agent", "usr_owner"), thread: "thr_owner" } as never,
    { name: "Fathom", fields: ["api_key"], reason: "Read the meetings", idempotencyKey: "o2" } as never,
  );
  w2.calls.length = 0;
  await handlers["vault.requests.fulfil"](w2.as("usr_owner"), {
    requestId: r2.request.id,
    folderId: FOLDER,
    fields: [{ key: "api_key", value: "fth_secret" }],
    audience: "anyone",
  });
  assert.equal(w2.called("vault.item.put")[0]!.input["folderId"], FOLDER, "the team folder they chose");
  assert.equal(w2.called("vault.share").length, 1, "and the agent gets Use");
});

const askFor = (w: World, name: string, key: string, as = w.as("agt_spark", "agent", "usr_dana")) =>
  handlers["vault.request"](
    { ...as, thread: "thr_dana" } as never,
    {
      name,
      fields: ["api_key"],
      reason: "Read the meetings",
      idempotencyKey: key,
    } as never,
  );
const fulfilInto = (w: World, requestId: string, folderId: string, extra: Record<string, unknown> = {}) =>
  handlers["vault.requests.fulfil"](w.as("usr_owner"), {
    requestId,
    folderId,
    fields: [{ key: "api_key", value: "fth_secret" }],
    ...extra,
  } as never);

test("15 Nov: a key an agent is to use is only stored where that agent can use it: the folder's label is asked, not its name; the refusal comes before anything is stored", async () => {
  // a renamed server folder is still refused (it is labelled above the agent), a person's own folder that merely has a server name is not
  const w = world({
    folders: [
      { id: "vfd_company_keys", name: "Company connections", scope: "shared" },
      { id: "vfd_renamed", name: "Server things (renamed)", scope: "shared" },
      { id: "vfd_theirs", name: "Sign-in", scope: "shared" },
    ],
    unusable: ["vfd_company_keys", "vfd_renamed"],
  });
  for (const folderId of ["vfd_company_keys", "vfd_renamed"]) {
    const { request } = await askFor(w, `Fathom_${folderId}`, `s-${folderId}`);
    w.calls.length = 0;
    await assert.rejects(
      () => fulfilInto(w, request.id, folderId),
      /That folder is restricted, so the agent that asked cannot use a key kept there\. Choose another folder/,
    );
    assert.deepEqual(w.called("vault.item.put"), [], "nothing was stored");
    assert.deepEqual(w.called("vault.share"), []);
    assert.equal(
      (await handlers["vault.requests.get"](w.as("usr_owner"), { requestId: request.id })).request.state,
      "waiting",
    );
    assert.equal(
      (w.called("access.clears")[0]!.input["target"] as { id: string }).id,
      folderId,
      "asked of the chosen folder",
    );
  }
  const ok = await askFor(w, "Fathom_ok", "s-ok");
  await fulfilInto(w, ok.request.id, "vfd_theirs");
  assert.equal(w.called("vault.item.put").at(-1)!.input["folderId"], "vfd_theirs", "a name alone refuses nothing");
});

test("15 Nov: a manager answering someone else's ask, and an owner choosing anyone, are held to the same check", async () => {
  const w = world({
    folders: [{ id: "vfd_hidden", name: "Finance", scope: "shared" }],
    unusable: ["vfd_hidden"],
  });
  const a = await askFor(w, "Fathom_a", "m-a");
  await assert.rejects(() => fulfilInto(w, a.request.id, "vfd_hidden"), /restricted/);
  const b = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_owner"), thread: "thr_owner" } as never,
    { name: "Fathom_b", fields: ["api_key"], reason: "r", idempotencyKey: "m-b" } as never,
  );
  await assert.rejects(() => fulfilInto(w, b.request.id, "vfd_hidden", { audience: "anyone" }), /restricted/);
  assert.deepEqual(w.called("vault.item.put"), []);
});

test("15 Nov: anyone who asks this agent is refused into a Mine folder, before and after storing; it is never marked fulfilled as private", async () => {
  const w = world({
    folders: [{ id: "vfd_mine", name: "Mine", scope: "mine" }],
  });
  const { request } = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_owner"), thread: "thr_owner" } as never,
    { name: "Fathom", fields: ["api_key"], reason: "r", idempotencyKey: "any-1" } as never,
  );
  await assert.rejects(
    () => fulfilInto(w, request.id, "vfd_mine", { audience: "anyone" }),
    /has to be kept in a shared folder.*Only the person who asked/,
  );
  assert.deepEqual(w.called("vault.item.put"), [], "nothing stored");
  assert.equal(
    (await handlers["vault.requests.get"](w.as("usr_owner"), { requestId: request.id })).request.state,
    "waiting",
  );
  // the share itself failing as private after a store is a refusal for anyone, not a success
  const w2 = world({ folders: [{ id: FOLDER, name: "Team", scope: "shared" }], fail: { "vault.share": "private" } });
  const r2 = await askFor(w2, "Fathom", "any-2", w2.as("agt_spark", "agent", "usr_owner"));
  await assert.rejects(() => fulfilInto(w2, r2.request.id, FOLDER, { audience: "anyone" }), /shared folder/);
  assert.equal(
    (await handlers["vault.requests.get"](w2.as("usr_owner"), { requestId: r2.request.id })).request.state,
    "waiting",
  );
});

test("15 Nov: an attached item the agent cannot use where it sits is refused; an owner-asker attaching is not treated as their own key; anyone with an item in Mine is refused", async () => {
  const w = world({
    items: { vit_have: ["api_key"], vit_mine: ["api_key"], vit_hidden: ["api_key"] },
    itemScope: { vit_mine: "mine" },
    unusable: ["vit_hidden"],
  });
  const a = await askFor(w, "Fathom_a", "at-a", w.as("agt_spark", "agent", "usr_owner"));
  await assert.rejects(
    () => handlers["vault.requests.fulfil"](w.as("usr_owner"), { requestId: a.request.id, itemId: "vit_hidden" }),
    /cannot use that key where it is kept.*Move it to your own keys/,
  );
  assert.deepEqual(w.called("vault.share"), []);
  // not own: an owner-asker attaching a team item is shared, as the owner's key for the team (their Mine rule needs it to be theirs)
  await handlers["vault.requests.fulfil"](w.as("usr_owner"), { requestId: a.request.id, itemId: "vit_have" });
  assert.equal(w.called("vault.share").length, 1, "attached items are never the own path");
  const b = await askFor(w, "Fathom_b", "at-b", w.as("agt_spark", "agent", "usr_owner"));
  await assert.rejects(
    () =>
      handlers["vault.requests.fulfil"](w.as("usr_owner"), {
        requestId: b.request.id,
        itemId: "vit_mine",
        audience: "anyone",
      }),
    /shared folder/,
  );
});

test("15 Nov: every requester kind is held to the check, except a company key and a name-only ask; an unreadable answer refuses the save", async () => {
  // a person who asked is held to it too (M6): their clearance is what they would use the key with
  const w = world({ folders: [{ id: "vfd_hidden", name: "Finance", scope: "shared" }], unusable: ["vfd_hidden"] });
  const p = await ask(w, "usr_dana", { folderId: undefined, fields: ["api_key"] });
  await assert.rejects(() => fulfilInto(w, p.request.id, "vfd_hidden"), /restricted/);
  assert.deepEqual(w.called("vault.item.put"), []);
  // a company key goes into its Restricted folder on purpose
  const wc = world({ unusable: ["vfd_company"] });
  const c = (await ask(wc, "agt_helper", { name: "Google_DWD", fields: ["key"], folderId: undefined })).request;
  await handlers["vault.requests.fulfil"](wc.as("usr_owner"), {
    requestId: c.id,
    fields: [{ key: "key", value: "k" }],
  } as never);
  assert.equal(wc.called("vault.item.put").length, 1, "a company key is kept where no agent can use it, by design");
  // an outside agent asking by name gets no Use, so where it is kept does not matter to it
  const wo = world({ folders: [{ id: "vfd_hidden", name: "Finance", scope: "shared" }], unusable: ["vfd_hidden"] });
  const o = (await ask(wo, "agt_outside", { name: "Zoom_Secret", fields: ["api_key"], handleOnly: true })).request;
  await handlers["vault.requests.fulfil"](wo.as("usr_mira"), {
    requestId: o.id,
    folderId: "vfd_hidden",
    fields: [{ key: "api_key", value: "k" }],
  } as never);
  assert.equal(wo.called("vault.item.put").length, 1);
  // access.clears unreadable, or not found for the caller: refused, never let through (nothing is stored yet)
  const wf = world({
    folders: [{ id: "vfd_ok", name: "Finance", scope: "shared" }],
    fail: { "access.clears": "no such resource" },
    items: { vit_have: ["api_key"] },
  });
  const f = await askFor(wf, "Fathom_f", "f-1");
  await assert.rejects(() => fulfilInto(wf, f.request.id, "vfd_ok"), /restricted/);
  await assert.rejects(
    () => handlers["vault.requests.fulfil"](wf.as("usr_owner"), { requestId: f.request.id, itemId: "vit_have" }),
    /cannot use that key where it is kept/,
  );
  assert.deepEqual(wf.called("vault.item.put"), [], "nothing stored");
  assert.deepEqual(wf.called("vault.share"), []);
});

test("owner ruling 3 Nov: a key that names a Shared folder, a company key and an outside agent's name-only ask still go to the owners and admins alone", async () => {
  const w = world();
  const team = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_dana"), thread: "thr_1" } as never,
    { name: "Team_Fathom", reason: "For the team", folderId: FOLDER, idempotencyKey: "t1" } as never,
  );
  const company = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_dana"), thread: "thr_2" } as never,
    { name: "Google_DWD", reason: "Connect", idempotencyKey: "c1" } as never,
  );
  const outside = await handlers["vault.request"](
    { ...w.as("agt_out", "agent", "usr_dana"), thread: "thr_3" } as never,
    { name: "Zoom", reason: "Join", handleOnly: true, idempotencyKey: "o1" } as never,
  );
  assert.deepEqual((await handlers["vault.requests.list"](w.as("usr_dana"), { mine: false })).requests, []);
  for (const r of [team, company, outside]) {
    assert.equal(
      codeOf(
        await handlers["vault.requests.fulfil"](w.as("usr_dana"), {
          requestId: r.request.id,
          fields: [{ key: "value", value: "x" }],
        }).catch((e: unknown) => e),
      ),
      "permission.no_grant",
      r.request.name,
    );
  }
  // and the admins can still add the person's own key for them, as before
  const own = await handlers["vault.request"](
    { ...w.as("agt_spark", "agent", "usr_dana"), thread: "thr_4" } as never,
    { name: "Fathom", reason: "Read the meetings", idempotencyKey: "d2" } as never,
  );
  assert.equal(
    (
      await handlers["vault.requests.fulfil"](w.as("usr_owner"), {
        requestId: own.request.id,
        folderId: FOLDER,
        fields: [{ key: "value", value: "x" }],
      })
    ).request.state,
    "fulfilled",
  );
});

test("a card that will not close is logged and the decision stands; a Run that will not resume is logged too", async () => {
  const w = world({ fail: { "tasks.transition": "tasks down", "runs.resume": "runs down" } });
  const { request } = await ask(w, "agt_helper", { forRun: "run_z" });
  const done = await handlers["vault.requests.fulfil"](w.as("usr_mira"), {
    requestId: request.id,
    fields: [{ key: "value", value: "v" }],
  });
  assert.equal(done.request.state, "fulfilled", "fulfilled although the card and the Run misbehaved");
  assert.match(w.warnings.join("\n"), /card did not close/);
  assert.match(w.warnings.join("\n"), /the waiting run did not resume/);
});

test("every statement the module runs names only its own table", async () => {
  const w = world();
  const { request } = await ask(w);
  await handlers["vault.requests.fulfil"](w.as("usr_mira"), {
    requestId: request.id,
    fields: [{ key: "value", value: "v" }],
  });
  await handlers["vault.requests.list"](w.as("usr_mira"), {});
  assert.ok(w.db.statements.length >= 5);
  assert.ok(w.db.statements.every((s) => /vault_requests_requests/.test(s)));
});

import { neededTitle } from "../handlers/ask-again.ts";
test("the card title names the key and says it is needed", () => {
  assert.equal(neededTitle("Fathom"), "Fathom key needed");
  assert.equal(neededTitle("Dana_Lawmatics"), "Dana Lawmatics key needed");
  assert.equal(neededTitle("Fathom_key"), "Fathom key needed");
});

test("a company key goes in on the card, into a Restricted folder, and the agent that asked gets nothing", async () => {
  const w = world();
  const r = (await ask(w, "agt_helper", { name: "Google_DWD", fields: ["key"], folderId: undefined })).request;
  await handlers["vault.requests.fulfil"](w.as("usr_owner"), {
    requestId: r.id,
    fields: [{ key: "key", value: "SECRET-JSON" }],
  } as never);
  assert.equal(w.called("vault.share").length, 0, "no Use for the agent");
  assert.deepEqual(
    w.called("access.labels.set").map((c) => (c.input as { label: string }).label),
    ["restricted", "restricted"],
    "the folder before the key goes in, the item after",
  );
  assert.ok(!JSON.stringify(w.called("tasks.create")).includes("SECRET-JSON"));
});

test("an outside agent's request (handleOnly) gets the key's name and no Use; the answer names the agent so it can be told without a chat", async () => {
  const w = world();
  const { request } = await ask(w, "agt_outside", {
    name: "Google_Client_Secret",
    fields: ["value"],
    handleOnly: true,
  });
  w.events.length = 0;
  const SECRET = "GOCSPX-not-for-agents";
  await handlers["vault.requests.fulfil"](w.as("usr_mira"), {
    requestId: request.id,
    fields: [{ key: "value", value: SECRET }],
  });
  assert.equal(w.called("vault.item.put").length, 1, "the value goes to the Vault");
  assert.equal(w.called("vault.share").length, 0, "no standing Use for an agent outside Vyre");
  assert.deepEqual(w.events, [
    {
      name: "vault.request_fulfilled",
      subject: request.id,
      payload: { requestId: request.id, itemId: "vit_new", name: "Google_Client_Secret", agentId: "agt_outside" },
    },
  ]);
  const everywhere = JSON.stringify({
    rows: w.db.dump(),
    events: w.events,
    warnings: w.warnings,
    others: w.calls.filter((c) => c.cap !== "vault.item.put"),
  });
  assert.equal(everywhere.includes(SECRET), false, "the value is in the vault call only");
});

test("a request addressed to one teammate goes to that person alone, never to the folder's managers; not to yourself (lane l-agentdm)", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] } });
  const out = await ask(w, "agt_helper", { to: "usr_rhoda" });
  outputOk("vault.request", out);
  assert.deepEqual(
    w.called("tasks.create").map((t) => t.input["assigned"]),
    [{ kind: "person", id: "usr_rhoda" }],
  );
  const self = world({ managers: { [FOLDER]: ["usr_mira"] } });
  assert.equal(
    await failed(
      handlers["vault.request"](self.as("usr_dana", "person"), {
        name: "Dana_Lawmatics",
        reason: "x",
        to: "usr_dana",
        idempotencyKey: "k_self",
      } as never),
    ),
    "validation.bad_input",
  );
});

test("an agent's key request for Alice is Alice's: Bob asking the same agent lists, reads and cancels nothing of it; Alice and the agent for nobody do", async () => {
  const w = world();
  const made = await handlers["vault.request"](w.as("agt_helper", "agent", "usr_alice"), {
    name: "Northwind_Docusign",
    reason: "Alice's filing needs the DocuSign key",
    folderId: FOLDER,
    idempotencyKey: "k_alice",
  } as never);
  const id = made.request.id as string;
  const forBob = w.as("agt_helper", "agent", "usr_bob");
  const forAlice = w.as("agt_helper", "agent", "usr_alice");
  const forNobody = w.as("agt_helper", "agent");
  assert.deepEqual((await handlers["vault.requests.list"](forBob, {})).requests, [], "Bob lists none");
  assert.equal(await failed(handlers["vault.requests.get"](forBob, { requestId: id })), "validation.not_found");
  assert.equal(await failed(handlers["vault.requests.cancel"](forBob, { requestId: id })), "validation.not_found");
  assert.equal((await handlers["vault.requests.list"](forAlice, {})).requests.length, 1, "Alice through the agent");
  assert.equal((await handlers["vault.requests.get"](forAlice, { requestId: id })).request.id, id);
  assert.equal(
    (await handlers["vault.requests.list"](forNobody, {})).requests.length,
    1,
    "the agent's own turn for nobody",
  );
  assert.deepEqual(await handlers["vault.requests.cancel"](forAlice, { requestId: id }), { ok: true });
});

test("15 Nov: a manager answering someone else's ask is refused their own Mine, for a new key and an attached item, before anything is stored; a folder a service made is the server's", async () => {
  const w = world({
    folders: [
      { id: "vfd_mine", name: "Mine", scope: "mine" },
      { id: "vfd_sealed", name: "Sealed fields", scope: "shared", owner: "svc_host" },
      { id: "vfd_theirs", name: "Sealed fields", scope: "shared", owner: "usr_dana" },
    ],
    items: { vit_have: ["api_key"], vit_mine: ["api_key"] },
    itemScope: { vit_mine: "mine" },
  });
  const a = await askFor(w, "Fathom_a", "mm-a");
  await assert.rejects(
    () => fulfilInto(w, a.request.id, "vfd_mine"),
    /works for someone else.*let the person who asked add it/,
  );
  await assert.rejects(
    () => handlers["vault.requests.fulfil"](w.as("usr_owner"), { requestId: a.request.id, itemId: "vit_mine" }),
    /works for someone else/,
  );
  await assert.rejects(() => fulfilInto(w, a.request.id, "vfd_sealed"), /kept by Vyre for its own use/);
  assert.deepEqual(w.called("vault.item.put"), [], "nothing was stored");
  // the same name made by a person is theirs to use
  await fulfilInto(w, a.request.id, "vfd_theirs");
  assert.equal(w.called("vault.item.put").length, 1);
});

test("15 Nov: a folder the caller cannot see answers fulfil with the same words as one that does not exist or one the agent cannot use", async () => {
  const notFound = Object.assign(new Error("That folder is not in this Vault."), {
    error: { code: "validation.not_found" },
  });
  const words = async (w: ReturnType<typeof world>, folderId: string, key: string) => {
    const r = await askFor(w, `Fathom_${key}`, `o-${key}`);
    return handlers["vault.requests.fulfil"](w.as("usr_owner"), {
      requestId: r.request.id,
      folderId,
      fields: [{ key: "api_key", value: "k" }],
    } as never).then(
      () => "stored",
      (e: unknown) => String((e as Error).message),
    );
  };
  // access.clears answers yes for a real folder the agent could use, but the Vault will not let this caller put anything there
  const wrapped = world({ folders: [{ id: "vfd_real", name: "Finance", scope: "shared" }] });
  const orig = wrapped.as;
  wrapped.as = ((...a: Parameters<typeof orig>) => {
    const c = orig(...a);
    return {
      ...c,
      call: async (cap: string, i: unknown) => (cap === "vault.item.put" ? Promise.reject(notFound) : c.call(cap, i)),
    };
  }) as typeof orig;
  const real = await words(wrapped, "vfd_real", "a");
  const madeUp = await words(
    world({ fail: { "access.clears": "no such resource" } }),
    "vfd_00000000000000000000000000000000",
    "b",
  );
  const above = await words(world({ unusable: ["vfd_x"] }), "vfd_x", "c");
  assert.match(real, /That folder is restricted, so the agent that asked cannot use a key kept there/);
  assert.equal(real, madeUp);
  assert.equal(real, above);
});

test("a person who manages the folder asks nobody: the item is made at once with its fields empty, the answer says so, no card and no task (larkin-setup finding 1)", async () => {
  // the requester is the folder's only manager: this was a 422 "Nobody can decide this request"
  const only = world({ managers: { [FOLDER]: ["usr_mira"] }, owners: [], admins: [] });
  const out = await handlers["vault.request"](only.as("usr_mira"), {
    name: "Dana_Lawmatics",
    reason: "I set the Lawmatics key up for the firm",
    folderId: FOLDER,
    idempotencyKey: "mgr1",
  } as never);
  outputOk("vault.request", out);
  assert.equal(out.request.placeholder, true);
  assert.equal(out.request.state, "fulfilled");
  assert.equal(out.request.itemId, "vit_new");
  assert.equal(out.request.taskId, undefined);
  assert.equal(only.called("tasks.create").length, 0, "no card for anyone");
  const put = only.called("vault.item.put");
  assert.equal(put.length, 1);
  assert.deepEqual(put[0]!.input["fields"], [{ key: "value", value: "", secret: true }]);
  assert.equal(put[0]!.input["folderId"], FOLDER);
  assert.equal(put[0]!.input["name"], "Dana_Lawmatics");
  // asking again with the same key answers with the same request and makes nothing new
  const again = await handlers["vault.request"](only.as("usr_mira"), {
    name: "Dana_Lawmatics",
    reason: "I set the Lawmatics key up for the firm",
    folderId: FOLDER,
    idempotencyKey: "mgr1",
  } as never);
  assert.equal(again.request.id, out.request.id);
  assert.equal(only.called("vault.item.put").length, 1);
  // one of several managers is not asked either; a Space owner with no folder asks nobody too
  const many = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] } });
  const m2 = await handlers["vault.request"](many.as("usr_mira"), {
    name: "Mine_Key",
    reason: "Mine",
    folderId: FOLDER,
    idempotencyKey: "mgr2",
  } as never);
  assert.equal(m2.request.placeholder, true);
  assert.equal(many.called("tasks.create").length, 0);
  const owner = world({ folders: [{ id: "vfd_mine", name: "Mine", scope: "mine" }] });
  const o = await handlers["vault.request"](owner.as("usr_owner"), {
    name: "Owner_Key",
    reason: "Mine",
    idempotencyKey: "mgr3",
  } as never);
  assert.equal(o.request.placeholder, true);
  assert.equal(owner.called("vault.item.put")[0]!.input["folderId"], "vfd_mine", "no folder named: their own Mine");
});

test("a person who does not manage the folder still asks its managers; an agent still asks, even for a manager's Space (larkin-setup finding 1)", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira"] } });
  const out = await handlers["vault.request"](w.as("usr_member"), {
    name: "Dana_Lawmatics",
    reason: "Need it",
    folderId: FOLDER,
    idempotencyKey: "nm1",
  } as never);
  assert.equal(out.request.placeholder, undefined);
  assert.equal(out.request.state, "waiting");
  assert.deepEqual(
    w.called("tasks.create").map((t) => (t.input["assigned"] as { id: string }).id),
    ["usr_mira"],
  );
  assert.equal(w.called("vault.item.put").length, 0);
  const agent = world({ managers: { [FOLDER]: ["usr_mira"] } });
  await ask(agent, "agt_helper");
  assert.equal(agent.called("vault.item.put").length, 0, "an agent never makes the item itself");
  assert.equal(agent.called("tasks.create").length, 1);
});

test("a Space admin who cannot put into the named folder asks its managers as before; one who can gets the item (r-review low 1)", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira"] }, fail: {} });
  // the Vault refuses the put for rights
  const refused = world({ managers: { [FOLDER]: ["usr_mira"] } });
  const base = refused.as("usr_admin");
  const real = {
    ...base,
    call: async (cap: string, input: unknown) => {
      if (cap === "vault.item.put")
        throw { error: { code: "permission.no_grant", message: "Adding to this folder needs edit access." } };
      return base.call(cap as never, input as never);
    },
  } as typeof base;
  const out = await handlers["vault.request"](real, {
    name: "Dana_Lawmatics",
    reason: "Need it",
    folderId: FOLDER,
    idempotencyKey: "adm1",
  } as never);
  assert.equal(out.request.placeholder, undefined);
  assert.equal(out.request.state, "waiting");
  assert.deepEqual(
    refused.called("tasks.create").map((x) => (x.input["assigned"] as { id: string }).id),
    ["usr_mira"],
    "the folder's manager is asked",
  );
  assert.equal(refused.db.dump().includes('"fulfilled"'), false, "nothing was recorded as made");
  const ok = await handlers["vault.request"](w.as("usr_admin"), {
    name: "Dana_Lawmatics",
    reason: "Need it",
    folderId: FOLDER,
    idempotencyKey: "adm2",
  } as never);
  assert.equal(ok.request.placeholder, true);
  assert.equal(w.called("tasks.create").length, 0);
});

test("a manager who asks for a name the folder already keeps gets that item back, fulfilled: no duplicate error, nothing overwritten, nobody asked", async () => {
  const w = world({
    managers: { [FOLDER]: ["usr_mira"] },
    saved: [{ id: "vit_old", name: "dana_lawmatics", folderId: FOLDER, fieldKeys: ["api_key"] }],
  });
  const base = w.as("usr_admin");
  const dup = {
    ...base,
    call: async (cap: string, input: unknown) => {
      if (cap === "vault.item.put")
        throw { error: { code: "validation.duplicate", message: "This folder already has an item with that name." } };
      return base.call(cap as never, input as never);
    },
  } as typeof base;
  const out = await handlers["vault.request"](dup, {
    name: "Dana_Lawmatics",
    reason: "Need it",
    folderId: FOLDER,
    idempotencyKey: "dup1",
  } as never);
  assert.equal(out.request.state, "fulfilled");
  assert.equal(out.request.itemId, "vit_old");
  assert.equal(out.request.placeholder, undefined, "an existing item is not a new empty one");
  assert.equal(w.called("tasks.create").length, 0);
  assert.equal(
    w.called("vault.items.list")[0]?.input["q"],
    "Dana_Lawmatics",
    "the lookup asks for the name, so an item past the first page is found too",
  );
  // a duplicate whose item cannot be found is still an error
  const lost = world({ managers: { [FOLDER]: ["usr_mira"] } });
  const lb = lost.as("usr_admin");
  const dup2 = {
    ...lb,
    call: async (cap: string, input: unknown) => {
      if (cap === "vault.item.put") throw { error: { code: "validation.duplicate", message: "taken" } };
      return lb.call(cap as never, input as never);
    },
  } as typeof lb;
  await assert.rejects(
    handlers["vault.request"](dup2, {
      name: "Dana_Lawmatics",
      reason: "Need it",
      folderId: FOLDER,
      idempotencyKey: "dup2",
    } as never),
  );
});
