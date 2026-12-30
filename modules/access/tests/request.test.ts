// Ask for access through the real handlers (spec 4.8, 2.3): a request grants nothing, goes to the Manage holders as a Needs you card, and becomes a grant only when one approves.
// contract tests for the Ask access property: request, approve, retry cycle; a view-only asker never escalates.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import { handlers } from "../impl.ts";
import { ASK_LIMIT, resetAskLimit } from "../handlers/request.ts";
import { cardsFor } from "../handlers/request-cards.ts";
import { codeOf } from "../fixtures/requestdb.ts";
import { can, world } from "../fixtures/askworld.ts";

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

const FOLDER = { type: "folder", id: "fld_1" };
type H = ReturnType<typeof world>["h"];
type Things = ReturnType<typeof world>["store"]["resources"];
const askOnly = (h: H, who: string, extra: Record<string, unknown> = {}) =>
  handlers["access.request"](h.as(who), {
    resource: FOLDER,
    level: "edit",
    note: "I need to file the intake notes",
    idempotencyKey: `idem_${who}`,
    ...extra,
  } as never);
/** What the server does after the ask, for every ask so far: the cards of the people who may decide. */
const cards = async (h: H): Promise<void> => {
  for (const e of h.events.filter((x) => x.name === "access.requested"))
    await cardsFor(h.as("svc_host", "service") as never, { payload: e.payload as Record<string, unknown> });
};
const ask = async (h: H, who: string, extra: Record<string, unknown> = {}) => {
  const out = await askOnly(h, who, extra);
  await cards(h);
  return out;
};
const cardsMade = (h: H) => h.calls.filter((c) => c.cap === "tasks.create");

test("a request goes to the Manage holders as one Needs you card each, and nobody else", async () => {
  const { h } = world();
  const out = await ask(h, "usr_other");
  outputOk("access.request", out);
  const tasks = h.calls.filter((c) => c.cap === "tasks.create");
  assert.equal(tasks.length, 1, "usr_mgr is the only Manage holder of fld_1; the admin and the asker get no card");
  const t = tasks[0]!.input;
  assert.equal(t["kind"], "unblock");
  assert.deepEqual(t["assigned"], { kind: "person", id: "usr_mgr" });
  assert.deepEqual(t["source"], { kind: "manual", id: out.request.id });
  assert.deepEqual(
    t["actions"],
    [{ key: "cannot", label: "Don't allow", note: "optional" }],
    "no bare resolve: approving grants through access.requests.approve",
  );
  const block = (t["blocks"] as { type: string; data: Record<string, unknown> }[])[0]!;
  assert.equal(block.type, "access_request");
  assert.deepEqual(block.data, {
    requestId: out.request.id,
    requester: "usr_other",
    resource: FOLDER,
    resourceTitle: "Rivera matters",
    level: "edit",
    note: "I need to file the intake notes",
    state: "waiting",
  });
  assert.deepEqual(
    [out.request.requester, out.request.state, out.request.level, out.request.note],
    ["usr_other", "waiting", "edit", "I need to file the intake notes"],
  );
  assert.deepEqual(h.events, [
    {
      name: "access.requested",
      subject: out.request.id,
      payload: {
        requestId: out.request.id,
        resource: FOLDER,
        level: "edit",
        requester: "usr_other",
        taskId: out.request.taskId,
      },
    },
  ]);
});

test("Ask access cycle: request, approve, retry. Asking changes nothing; approving gives exactly the level approved, as the approver", async () => {
  const { h, store } = world();
  assert.equal(can(h, store, "usr_other", "view", FOLDER), false, "starts with no access");
  const { request } = await ask(h, "usr_other");
  assert.equal(can(h, store, "usr_other", "view", FOLDER), false, "asking grants nothing");
  assert.equal(
    [...store.grants.values()].some((g) => g.subject.id === "usr_other"),
    false,
  );

  h.events.length = 0;
  const approved = await handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id });
  outputOk("access.requests.approve", approved);
  assert.deepEqual(
    [approved.grant.subject, approved.grant.resource, approved.grant.level, approved.grant.by, approved.grant.source],
    [{ kind: "person", id: "usr_other" }, FOLDER, "edit", "usr_mgr", `request:${request.id}`],
  );
  assert.equal(can(h, store, "usr_other", "edit", FOLDER), true, "the retry now passes");
  assert.equal(can(h, store, "usr_other", "manage", FOLDER), false, "and no further than approved");
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["grant.created", "access.changed", "access.granted"],
  );
  assert.deepEqual(h.events[2]!.payload, {
    requestId: request.id,
    resource: FOLDER,
    level: "edit",
    requester: "usr_other",
    grantId: approved.grant.id,
  });
  assert.deepEqual(
    h.calls.filter((c) => c.cap === "tasks.transition").map((c) => c.input["to"]),
    ["done"],
    "the card closes",
  );

  // the request is settled: a second decision is refused, and the requester can ask again (a new cycle) once it is settled
  await assert.rejects(
    handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id }),
    (e: unknown) => codeOf(e) === "validation.precondition_failed",
  );
  const next = await ask(h, "usr_other", { level: "manage", idempotencyKey: "idem_again" });
  assert.equal(next.request.state, "waiting");
  assert.notEqual(next.request.id, request.id);
});

test("a view-only asker never escalates: not by asking, not through an agent, not by approving their own request", async () => {
  const { h, store } = world();
  const before = {
    view: can(h, store, "usr_maya", "view", FOLDER),
    use: can(h, store, "usr_maya", "use", FOLDER),
    manage: can(h, store, "usr_maya", "manage", FOLDER),
  };
  assert.deepEqual(before, { view: true, use: false, manage: false });
  const { request } = await ask(h, "usr_maya", { level: "manage" });
  assert.deepEqual(
    {
      view: can(h, store, "usr_maya", "view", FOLDER),
      use: can(h, store, "usr_maya", "use", FOLDER),
      manage: can(h, store, "usr_maya", "manage", FOLDER),
    },
    before,
  );
  // she cannot decide her own request, and neither can an agent acting for her
  await assert.rejects(
    handlers["access.requests.approve"](h.as("usr_maya"), { requestId: request.id }),
    (e: unknown) => codeOf(e) === "validation.not_found",
  );
  await assert.rejects(
    handlers["access.requests.approve"](h.as("agt_helper", "agent", "usr_maya"), { requestId: request.id }),
    (e: unknown) => codeOf(e) === "validation.not_found",
  );
  await assert.rejects(
    handlers["access.requests.decline"](h.as("usr_maya"), { requestId: request.id }),
    (e: unknown) => codeOf(e) === "validation.not_found",
  );
  assert.equal(can(h, store, "usr_maya", "manage", FOLDER), false);
  // an agent acting for her may ask on her behalf: the request is hers
  const viaAgent = await handlers["access.request"](h.as("agt_helper", "agent", "usr_maya"), {
    resource: { type: "folder", id: "fld_2" },
    level: "view",
    idempotencyKey: "idem_agent",
  });
  assert.equal(viaAgent.request.requester, "usr_maya");
  await assert.rejects(
    handlers["access.request"](h.as("agt_loose", "agent"), {
      resource: FOLDER,
      level: "view",
      idempotencyKey: "idem_x",
    }),
    (e: unknown) => codeOf(e) === "permission.no_grant",
  );
});

test("an agent cannot tell from an ask, or from the lists, whether its person has the thing", async () => {
  const { h } = world();
  const agent = h.as("agt_helper", "agent", "usr_maya");
  const asks = async (id: string) => {
    const input = { resource: { type: "folder", id }, level: "view" as const, idempotencyKey: `idem_${id}` };
    const first = (await handlers["access.request"](agent, input)).request;
    const again = (await handlers["access.request"](agent, { ...input, idempotencyKey: `again_${id}` })).request;
    return [first, again].map((r) => ({ ...r, id: "", taskId: r.taskId === `tsk_${r.id.slice(4)}`, resource: "" }));
  };
  assert.deepEqual(await asks(FOLDER.id), await asks("fld_made_up"));
  const mine = (await handlers["access.requests.list"](agent, { mine: true })).requests;
  assert.deepEqual(mine.map((r) => r.resource.id).sort(), [FOLDER.id, "fld_made_up"].sort());
  assert.deepEqual([...new Set(mine.map((r) => r.requester))], ["usr_maya"]);
  assert.deepEqual((await handlers["access.requests.list"](agent, {})).requests, []);
});

test("an agent that asks for more, or for less, the second time cannot tell whether its person has the thing", async () => {
  for (const levels of [
    ["view", "manage"],
    ["manage", "view"],
  ] as const) {
    const { h } = world();
    const agent = h.as("agt_helper", "agent", "usr_maya");
    const asks = async (id: string) => {
      const out = [];
      for (const level of levels)
        out.push(
          (
            await handlers["access.request"](agent, {
              resource: { type: "folder", id },
              level,
              idempotencyKey: `${level}_${id}`,
            })
          ).request,
        );
      return { same: out[0]!.id === out[1]!.id, levels: out.map((r) => r.level), who: out.map((r) => r.requester) };
    };
    assert.deepEqual(await asks(FOLDER.id), await asks("fld_made_up"), levels.join(" then "));
    const mine = (await handlers["access.requests.list"](agent, { mine: true })).requests;
    assert.equal(mine.length, 2, "one request for each thing");
  }
});

test("guests cannot ask, and nothing is created for them", async () => {
  const { h } = world();
  await assert.rejects(ask(h, "usr_gus"), (e: unknown) => codeOf(e) === "permission.guest_cannot_request");
  assert.equal(h.calls.length, 0);
  assert.equal(h.events.length, 0);
});

test("one open request per person and resource; the same idempotency key gives the same request and no second card", async () => {
  const { h } = world();
  const first = await ask(h, "usr_other");
  const replay = await ask(h, "usr_other");
  assert.deepEqual(replay, first);
  assert.equal(h.calls.filter((c) => c.cap === "tasks.create").length, 1);
  assert.equal(h.events.length, 1);
  const again = await ask(h, "usr_other", { idempotencyKey: "idem_other_key" });
  assert.deepEqual(again, first, "asked again with another key: still the same request");
  assert.equal(cardsMade(h).length, 1, "and no second card for the same person");
  // a different resource is a different request
  const elsewhere = await ask(h, "usr_other", {
    resource: { type: "folder", id: "fld_2" },
    idempotencyKey: "idem_fld2",
  });
  assert.notEqual(elsewhere.request.id, first.request.id);
  assert.deepEqual(
    h.calls.filter((c) => c.cap === "tasks.create").map((c) => (c.input["assigned"] as { id: string }).id),
    ["usr_mgr", "usr_mgr2"],
  );
});

test("a request for the Space, or for a resource nobody manages, goes to the admins", async () => {
  const { h, store } = world();
  // a real resource that nobody manages (an id that is not a resource at all is the made-up case, tested below)
  store.resources.set("fld_unmanaged", {
    id: "fld_unmanaged",
    type: "folder",
    parentId: null,
    label: "internal",
    ownerId: null,
    holds: 0,
    row: {},
  });
  await ask(h, "usr_other", { resource: { type: "space", id: "spc_test" }, level: "manage", idempotencyKey: "idem_s" });
  await ask(h, "usr_maya", {
    resource: { type: "folder", id: "fld_unmanaged" },
    level: "view",
    idempotencyKey: "idem_u",
  });
  assert.deepEqual(
    h.calls.filter((c) => c.cap === "tasks.create").map((c) => (c.input["assigned"] as { id: string }).id),
    ["usr_admin", "usr_admin"],
  );
  // the title falls back to the type and id when the resource has no name
  const blocks = h.calls
    .filter((c) => c.cap === "tasks.create")
    .map((c) => (c.input["blocks"] as { data: { resourceTitle: string } }[])[0]!.data.resourceTitle);
  assert.deepEqual(blocks, ["this space", "this folder"]);
});

test("a card that cannot be made does not touch the ask, and is made when it is tried again", async () => {
  const down = world({ "tasks.create": new Error("tasks are down") }).h;
  const { request } = await askOnly(down, "usr_other");
  assert.equal(request.state, "waiting");
  await assert.rejects(cards(down), /tasks are down/, "the server hears it, so it tries again");
  const { h } = world();
  await askOnly(h, "usr_other");
  await cards(h);
  await cards(h);
  assert.equal(cardsMade(h).length, 1, "trying again makes no second card");
});

test("somebody who may decide only later gets a card when the person asks again", async () => {
  const { h, store } = world();
  const first = await ask(h, "usr_other");
  store.grants.set("gnt_late", {
    ...store.grants.get("gnt_mgr1")!,
    id: "gnt_late",
    subject: { kind: "person", id: "usr_mgr2" },
  });
  store.bump();
  const again = await ask(h, "usr_other", { idempotencyKey: "idem_later" });
  assert.equal(again.request.id, first.request.id);
  assert.deepEqual(
    cardsMade(h).map((c) => (c.input["assigned"] as { id: string }).id),
    ["usr_mgr", "usr_mgr2"],
  );
});

test("a request decided before its cards were made gets none", async () => {
  const { h } = world();
  const { request } = await askOnly(h, "usr_other");
  await handlers["access.requests.decline"](h.as("usr_mgr"), { requestId: request.id });
  await cards(h);
  assert.equal(cardsMade(h).length, 0);
});

for (const [where, change, said] of [
  ["in Trash", (r: Things) => r.set("fld_1", { ...r.get("fld_1")!, row: { name: "Rivera matters", trashRoot: "fld_1" } }), /That folder was deleted/],
  ["gone for good", (r: Things) => r.delete("fld_1"), /That folder is not there any more/],
] as const)
  test(`a thing that is ${where} is not given: Allow says why and gives nothing, Deny still works`, async () => {
    resetAskLimit();
    const { h, store } = world();
    const { request } = await ask(h, "usr_other");
    const grants = store.grants.size;
    change(store.resources);
    store.bump();
    await assert.rejects(handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id }), said);
    assert.equal(store.grants.size, grants);
    assert.equal(h.events.filter((e) => e.name === "access.granted").length, 0);
    assert.deepEqual(await handlers["access.requests.decline"](h.as("usr_mgr"), { requestId: request.id }), { ok: true });
  });

test("a folder taken out of Trash can be given again", async () => {
  resetAskLimit();
  const { h, store } = world();
  const { request } = await ask(h, "usr_other");
  const before = store.resources.get("fld_1")!;
  store.resources.set("fld_1", { ...before, row: { ...before.row, trashRoot: "fld_1" } });
  store.bump();
  await assert.rejects(handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id }));
  store.resources.set("fld_1", before);
  store.bump();
  await handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id });
  assert.equal(can(h, store, "usr_other", "edit", FOLDER), true);
});

test("approve gives the level the approver chooses, never more than they hold", async () => {
  const { h, store } = world();
  const { request } = await ask(h, "usr_other", { level: "manage" });
  const lower = await handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id, level: "use" });
  assert.equal(lower.grant.level, "use");
  assert.equal(can(h, store, "usr_other", "use", FOLDER), true);
  assert.equal(can(h, store, "usr_other", "edit", FOLDER), false);

  // an approver who has since dropped to Edit cannot hand out Manage
  const second = await ask(h, "usr_maya", { level: "manage", idempotencyKey: "idem_m" });
  store.grants.get("gnt_mgr1")!.level = "edit";
  store.bump();
  await assert.rejects(
    handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: second.request.id }),
    (e: unknown) => codeOf(e) === "permission.not_contained",
  );
  assert.equal(
    (await handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: second.request.id, level: "edit" })).grant
      .level,
    "edit",
  );
});

test("decline records the note, tells the requester, grants nothing and closes the card", async () => {
  const { h, store } = world();
  const { request } = await ask(h, "usr_other");
  h.events.length = 0;
  h.calls.length = 0;
  assert.deepEqual(
    await handlers["access.requests.decline"](h.as("usr_mgr"), {
      requestId: request.id,
      note: "Ask Rivera's lead first",
    }),
    { ok: true },
  );
  assert.deepEqual(h.events, [
    {
      name: "access.declined",
      subject: request.id,
      payload: { requestId: request.id, resource: FOLDER, requester: "usr_other", note: "Ask Rivera's lead first" },
    },
  ]);
  assert.equal(can(h, store, "usr_other", "view", FOLDER), false);
  assert.deepEqual(
    h.calls.filter((c) => c.cap !== "tasks.get").map((c) => [c.cap, c.input["to"], c.input["note"]]),
    [["tasks.transition", "canceled", "Declined: Ask Rivera's lead first"]],
  );
  await assert.rejects(
    handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id }),
    (e: unknown) => codeOf(e) === "validation.precondition_failed",
  );
});

test("only the people the request went to can decide it; anyone else gets not found", async () => {
  const { h } = world();
  const { request } = await ask(h, "usr_other");
  for (const who of ["usr_mgr2", "usr_admin", "usr_maya"]) {
    await assert.rejects(
      handlers["access.requests.approve"](h.as(who), { requestId: request.id }),
      (e: unknown) => codeOf(e) === "validation.not_found",
      who,
    );
  }
  await assert.rejects(
    handlers["access.requests.decline"](h.as("usr_mgr"), { requestId: "arq_nope" }),
    (e: unknown) => codeOf(e) === "validation.not_found",
  );
});

test("a card that will not close is logged and the decision stands", async () => {
  const { h, store } = world({ "tasks.transition": new Error("tasks are down") });
  const { request } = await ask(h, "usr_other");
  const out = await handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: request.id });
  assert.equal(can(h, store, "usr_other", "edit", FOLDER), true);
  assert.equal(out.grant.level, "edit");
  assert.deepEqual(h.warnings, ["access request card did not close"]);
});

test("the list shows what I asked and what waits on me, by state, newest first, with paging", async () => {
  const { h } = world();
  const a = await ask(h, "usr_other");
  h.advance(1000);
  const b = await ask(h, "usr_maya", { level: "edit", idempotencyKey: "idem_b" });
  h.advance(1000);
  const c = await ask(h, "usr_other", { resource: { type: "folder", id: "fld_2" }, idempotencyKey: "idem_c" });
  const mineOther = await handlers["access.requests.list"](h.as("usr_other"), { mine: true });
  outputOk("access.requests.list", mineOther);
  assert.deepEqual(
    mineOther.requests.map((r) => r.id),
    [c.request.id, a.request.id],
  );
  assert.deepEqual(
    (await handlers["access.requests.list"](h.as("usr_mgr"), {})).requests.map((r) => r.id),
    [b.request.id, a.request.id],
    "waiting on the folder's Manage holder",
  );
  assert.deepEqual(
    (await handlers["access.requests.list"](h.as("usr_mgr2"), {})).requests.map((r) => r.id),
    [c.request.id],
  );
  assert.deepEqual((await handlers["access.requests.list"](h.as("usr_admin"), {})).requests, []);
  await handlers["access.requests.decline"](h.as("usr_mgr"), { requestId: a.request.id });
  assert.deepEqual(
    (await handlers["access.requests.list"](h.as("usr_mgr"), { state: "declined" })).requests.map((r) => r.id),
    [a.request.id],
  );
  assert.deepEqual(
    (await handlers["access.requests.list"](h.as("usr_mgr"), { state: "waiting" })).requests.map((r) => r.id),
    [b.request.id],
  );
  const first = await handlers["access.requests.list"](h.as("usr_other"), { mine: true, limit: 1 });
  assert.equal(first.total, 2);
  const rest = await handlers["access.requests.list"](h.as("usr_other"), { mine: true, limit: 1, cursor: first.next! });
  assert.deepEqual([first.requests[0]!.id, rest.requests[0]!.id], [c.request.id, a.request.id]);
  assert.equal(rest.next, undefined);
});

test("asking for a thing one can not see and for one that is not there is the same: answer, list, event and asking again; only a real one makes a card", async () => {
  const { h, store } = world();
  resetAskLimit();
  assert.equal(can(h, store, "usr_other", "view", FOLDER), false, "usr_other cannot see the folder");
  const MADE_UP = { type: "folder", id: "fld_made_up" };
  const shapeOf = (v: unknown, id: string): string =>
    JSON.stringify(v)
      .replaceAll(id, "THING")
      .replace(/(arq|tsk)_[a-z0-9]+/gi, "$1_X")
      .replace(/"at":\d+/g, '"at":0');
  const seen: string[][] = [];
  for (const resource of [FOLDER, MADE_UP]) {
    h.events.length = 0;
    h.calls.length = 0;
    const key = `idem_${resource.id}`;
    const out = await askOnly(h, "usr_other", { resource, idempotencyKey: key });
    outputOk("access.request", out);
    const asked = h.calls.length;
    const replay = await askOnly(h, "usr_other", { resource, idempotencyKey: key });
    const again = await askOnly(h, "usr_other", { resource, idempotencyKey: `${key}_2` });
    const events = [...h.events];
    await cards(h);
    const mine = await handlers["access.requests.list"](h.as("usr_other"), { mine: true } as never);
    const row = mine.requests.find((r: { id: string }) => r.id === out.request.id);
    assert.ok(row, "it is in the list of the one who asked");
    seen.push([out, replay, again, events, row, asked].map((x) => shapeOf(x, resource.id)));
    assert.equal(cardsMade(h).length, resource === FOLDER ? 1 : 0, "a card only for a thing that is there");
  }
  assert.deepEqual(seen[0], seen[1]);
});

test("the rate limit counts real and made-up asks alike, per requester", async () => {
  const { h } = world();
  resetAskLimit();
  for (let i = 0; i < ASK_LIMIT; i++)
    await ask(h, "usr_other", { resource: { type: "folder", id: `fld_nope_${i}` }, idempotencyKey: `idem_n${i}` });
  await assert.rejects(
    ask(h, "usr_other", { idempotencyKey: "idem_over" }),
    (e: unknown) => codeOf(e) === "rate_limit.exceeded",
  );
  await assert.rejects(
    ask(h, "usr_other", { resource: { type: "folder", id: "fld_nope_x" }, idempotencyKey: "idem_over2" }),
    (e: unknown) => codeOf(e) === "rate_limit.exceeded",
  );
  const maya = await ask(h, "usr_maya", { idempotencyKey: "idem_maya" });
  assert.equal(maya.request.state, "waiting", "another requester has their own allowance");
});

const titleOn = (h: H): unknown =>
  (cardsMade(h)[0]!.input["blocks"] as { data: { resourceTitle: string } }[])[0]!.data.resourceTitle;

test("a name that can not be read leaves the card with the kind of thing, and the card is still made", async () => {
  resetAskLimit();
  const { h } = world({ "files.folder.get": new Error("not now") });
  await ask(h, "usr_other");
  assert.equal(titleOn(h), "this folder");
  assert.equal(h.warnings.length, 1, "the log of the server says why");
});

test("a record is named by the field its type calls the name", async () => {
  resetAskLimit();
  const { h, store } = world({
    "schema.types.list": { types: [{ key: "contact" }, { key: "matter" }] },
    "schema.types.get": (i: Record<string, unknown>) => ({
      type: { titleField: i["type"] === "matter" ? "caption" : "name" },
    }),
    "records.get_many": (i: Record<string, unknown>) => ({
      rows:
        i["type"] === "matter"
          ? [{ id: "rec_1", type: "matter", fields: { caption: "Rivera v. Holt", stage: "open" } }]
          : [],
    }),
  });
  store.resources.set("rec_1", { ...store.resources.get("fld_1")!, id: "rec_1", type: "record" });
  store.bump();
  await ask(h, "usr_other", { resource: { type: "record", id: "rec_1" } });
  assert.equal(titleOn(h), "Rivera v. Holt");
});

test("two people share an agent: neither gets the ask or the note of the other, in the answer or in the list", async () => {
  resetAskLimit();
  const { h } = world();
  const forMaya = h.as("agt_helper", "agent", "usr_maya");
  const forOther = h.as("agt_helper", "agent", "usr_other");
  const asked = async (ctx: typeof forMaya, id: string, idempotencyKey: string, note: string) =>
    (await handlers["access.request"](ctx, { resource: { type: "folder", id }, level: "view", note, idempotencyKey }))
      .request;
  // An agent is not given a reason back that an agent wrote (request-note.ts), so the asks are told apart by their ids.
  const mine = async (ctx: typeof forMaya) => (await handlers["access.requests.list"](ctx, { mine: true })).requests;
  const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id).sort();

  const first = await asked(forMaya, FOLDER.id, "one", "for Maya only");
  const real = await asked(forOther, FOLDER.id, "two", "real");
  assert.notEqual(real.id, first.id, "the same thing: their own ask");
  const madeUp = await asked(forOther, "fld_made_up", "three", "made up");
  const sameKey = await asked(forOther, "fld_2", "one", "same key");
  assert.equal(sameKey.resource.id, "fld_2", "the same key: their own ask");
  assert.deepEqual(ids(await mine(forOther)), ids([real, madeUp, sameKey]));
  assert.deepEqual(ids(await mine(forMaya)), [first.id]);
  assert.doesNotMatch(JSON.stringify([real, madeUp, sameKey, await mine(forOther)]), /for Maya only/);
  assert.doesNotMatch(JSON.stringify(await mine(forMaya)), /real|made up|same key/);
  assert.equal((await asked(forMaya, FOLDER.id, "four", "again")).id, first.id, "Maya asks again and gets her own");
  await cards(h);
  const told = cardsMade(h).filter((c) => (c.input["assigned"] as { id: string }).id === "usr_mgr");
  assert.equal(told.length, 2, "whoever decides hears about both people");
});

test("an older ask of an agent, from before the person was kept, is nobody's own", async () => {
  resetAskLimit();
  const { h } = world();
  const forMaya = h.as("agt_helper", "agent", "usr_maya");
  await handlers["access.request"](forMaya, { resource: FOLDER, level: "view", idempotencyKey: "old" });
  forMaya.db.run(`UPDATE access_requests SET asked_for = ? WHERE requester = ?`, null, "agt_helper");
  assert.deepEqual((await handlers["access.requests.list"](forMaya, { mine: true })).requests, []);
});

test("the card in a chat never gives the name: not everybody there may know it", async () => {
  resetAskLimit();
  const { h } = world();
  const ctx = Object.assign(h.as("usr_maya"), { thread: "thr_1" });
  await handlers["access.request"](ctx, { resource: FOLDER, level: "edit", idempotencyKey: "chat" });
  const post = h.calls.find((c) => c.cap === "chat.post");
  assert.ok(post, "the card is in the chat");
  assert.doesNotMatch(JSON.stringify(post.input), /Rivera/);
  assert.match(JSON.stringify(post.input), /"resourceTitle":"this folder"/);
});

test("a yes for something in a Mine Vault folder says it is private, and gives nothing", async () => {
  const { h, store } = world();
  for (const [id, type, parentId] of [["vfd_mine", "vault_folder", null], ["vit_mine", "vault_item", "vfd_mine"]] as const) {
    store.resources.set(id, { id, type, parentId, label: "public", ownerId: "usr_mgr", holds: 0 });
    store.bump();
  }
  const out = await ask(h, "usr_other", { resource: { type: "vault_item", id: "vit_mine" }, level: "use", idempotencyKey: "mine" });
  const before = store.grants.size;
  await assert.rejects(handlers["access.requests.approve"](h.as("usr_mgr"), { requestId: out.request.id } as never), /is private/);
  assert.equal(store.grants.size, before);
});
