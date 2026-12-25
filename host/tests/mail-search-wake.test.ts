// An agent that no person started sees the words of a search hit only when everybody in the company may open it. Access files every mail under the whole Space, so for mail the mailbox has to be asked too.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const SEARCH = { v: 1, name: "search.query", summary: "s", input: { type: "object", properties: {} }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] } as unknown as CapabilityDef;
const TYPES: Record<string, string> = { msg_shut: "mail_message", msg_open: "mail_message", cnv_shut: "conversation", fil_open: "file" };
const PEOPLE = ["usr_dana", "usr_mia"];

/** The words the agent gets of each hit. Mia can not open the two that are shut; `asksMailbox`: the server can ask the mailbox. */
async function wordsSeen(asksMailbox: boolean): Promise<Record<string, string>> {
  const s = new AccessSnapshot();
  for (const id of PEOPLE) s.putPrincipal({ id, kind: "person", status: "active", name: id });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const [id, type] of Object.entries(TYPES)) s.putResource({ id, type, parent_id: "spc_1", label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of [...PEOPLE, "agt_night"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  for (const id of Object.keys(TYPES)) assert.equal(authorize(s, { principal: "usr_mia", action: { perm: null, level: "view" }, resource: { type: TYPES[id]!, id }, now: 1_000 }).effect, "allow", `access alone lets Mia open ${id}`);
  const quiet = (): void => {};
  const hits = Object.keys(TYPES).map((id) => ({ kind: TYPES[id], id, title: "Offer", snippet: "The limit is 310k" }));
  const deps: InvokeDeps = {
    caps: indexCapabilities([SEARCH]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async () => ({ hits }),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: quiet,
    now: () => 1_000,
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet } as never,
    agentOwner: () => "usr_dana",
    membership: () => true,
    members: () => PEOPLE,
    typeOf: (id) => TYPES[id],
    ...(asksMailbox ? { mailOpen: (person, r) => person === "usr_dana" || r.id === "msg_open" } : {}),
  };
  const seed = { space: "spc_1", principal: { kind: "agent" as const, id: "agt_night" }, actingFor: "usr_dana", thread: `thr_${asksMailbox}`, turn: { kind: "wake" } } as never;
  const got = (await createInvoke(deps)("search.query" as never, {} as never, seed)) as { status: string; output: { hits: { id: string; snippet: string }[] } };
  assert.equal(got.status, "ok");
  return Object.fromEntries(got.output.hits.map((h) => [h.id, h.snippet]));
}
const WORDS = "The limit is 310k";

test("words from a mailbox somebody can not open are left out, all others stay", async () => {
  assert.deepEqual(await wordsSeen(true), { msg_shut: "", msg_open: WORDS, cnv_shut: "", fil_open: WORDS });
});

test("when the mailbox can not be asked, no words from mail are given", async () => {
  assert.deepEqual(await wordsSeen(false), { msg_shut: "", msg_open: "", cnv_shut: "", fil_open: WORDS });
});
