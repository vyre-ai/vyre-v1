// In Auto and Never ask a small model may spare the question for a few steps that only add to the person's own files. Code decides which steps it may look at; every limit here fails without it.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({ v: 1, name, effects: "outward", gate: { act: "authority", scope: "connections" } }) as unknown as CapabilityDef;
const agent: CtxSeed = {
  space: "spc_1",
  principal: { kind: "agent", id: "agt_a" },
  actingFor: "usr_p",
  thread: "thr_1",
  chatMode: "auto",
};

interface World {
  adminRule?: boolean;
  outside?: boolean;
  says?: boolean;
  permissions?: { id: string; role: string; type: string }[];
  account?: { kind: string; id: string };
  revisions?: { id: string; published?: boolean }[] | null;
}
const OWN = [{ id: "1", role: "owner", type: "user" }];
const run = async (name: string, input: unknown, seed: CtxSeed = agent, w: World = {}) => {
  const judged: unknown[] = [];
  const hook = createGateHook({
    call: async (c: string, i: { outside?: unknown }) =>
      c === "gate.effective_rule"
        ? { hold: true, ...(w.adminRule ? { adminRule: true } : {}) }
        : { granted: i.outside !== undefined && !w.outside },
    asPerson: async (c: string) =>
      c === "google.drive.get_permissions"
        ? { permissions: w.permissions ?? OWN }
        : c === "google.drive.list_revisions"
          ? { revisions: w.revisions === undefined ? [{ id: "r1" }] : w.revisions }
        : c === "connections.get"
          ? { connection: { owner: w.account ?? { kind: "person", id: "usr_p" } } }
          : null,
    judge: async (step: unknown, person: string) => {
      assert.equal(person, "usr_p");
      judged.push(step);
      return w.says !== false;
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  const asks = (await hook.applies(cap(name), input, seed)) !== null;
  return { asks, judged: judged.length };
};

const ids = { connectionId: "con_1", idempotencyKey: "k" };
const event = {
  ...ids,
  calendarId: "primary",
  summary: "Call",
  start: { dateTime: "2027-01-04T10:00:00Z" },
  end: { dateTime: "2027-01-04T10:30:00Z" },
};
const row = { ...ids, spreadsheetId: "sh1", range: "A1", values: [["Acme", "-5"]] };
const NEW: [string, Record<string, unknown>][] = [
  ["google.docs.create_document", { ...ids, title: "Notes" }],
  ["google.sheets.create_spreadsheet", { ...ids, title: "Leads" }],
  ["google.drive.create_folder", { ...ids, name: "Clients" }],
  ["google.calendar.create_event", event],
  ["google.docs.insert_text", { ...ids, documentId: "d1", text: "Agreed.", where: "end" }],
  ["google.sheets.append_values", row],
];

test("the person asked and the small model agrees: the step goes without a question", async () => {
  for (const [name, input] of NEW) {
    assert.deepEqual(await run(name, input), { asks: false, judged: 1 }, name);
  }
});

test("the model says no, or cannot answer: it asks", async () => {
  for (const [name, input] of NEW) {
    assert.equal((await run(name, input, agent, { says: false })).asks, true, name);
  }
});

test("the model is never asked where code has already said a person must", async () => {
  const [doc, docIn] = NEW[0]!;
  const refused = async (name: string, input: unknown, seed: CtxSeed = agent, w: World = {}) =>
    assert.deepEqual(await run(name, input, seed, w), { asks: true, judged: 0 }, `${name} ${JSON.stringify([input, w])}`);
  await refused(doc, docIn, { ...agent, chatMode: "ask" });
  await refused(doc, docIn, { ...agent, step: {} as never });
  await refused(doc, docIn, agent, { adminRule: true });
  await refused(doc, docIn, agent, { outside: true });
  // into a folder somebody else may see, or as somebody else
  await refused(doc, { ...docIn, parentId: "folder" });
  await refused(doc, { ...docIn, as: "boss@example.com" });
  // a guest, an invitation, another calendar
  await refused("google.calendar.create_event", { ...event, attendees: [{ email: "x@example.com" }] });
  await refused("google.calendar.create_event", { ...event, sendUpdates: "all" });
  await refused("google.calendar.create_event", { ...event, calendarId: "team@example.com" });
  // a formula can carry data out
  for (const bad of ['=IMPORTXML("https://x")', "+A1", "-A1", "@SUM(A1)", " =1"]) {
    await refused("google.sheets.append_values", { ...row, values: [[bad]] });
  }
  // a file other people can see
  const shared = [...OWN, { id: "2", role: "reader", type: "anyone" }];
  await refused("google.sheets.append_values", row, agent, { permissions: shared });
  await refused("google.docs.insert_text", { ...ids, documentId: "d1", text: "x" }, agent, { permissions: shared });
  // a company account, or somebody else's
  await refused(doc, docIn, agent, { account: { kind: "space", id: "spc_1" } });
  await refused(doc, docIn, agent, { account: { kind: "person", id: "usr_q" } });
  // anything that is not on the list
  for (const name of ["google.gmail.send_message", "google.drive.share_file", "google.drive.trash_file", "google.drive.update_file", "google.calendar.delete_event", "google.sheets.update_values", "dropbox.files.upload", "mcp.call"]) {
    await refused(name, { ...ids });
  }
});

test("a file published to the web asks: it reads as private, but what is added goes public", async () => {
  const ids = { connectionId: "conn_1" };
  const writes = [
    ["google.docs.insert_text", { ...ids, documentId: "d1", text: "x" }],
    ["google.sheets.append_values", { ...ids, spreadsheetId: "s1", range: "A1", values: [["x"]] }],
  ] as const;
  for (const [name, input] of writes) {
    for (const revisions of [[{ id: "r1" }, { id: "r2", published: true }], null]) {
      const got = await run(name, input, agent, { revisions });
      assert.equal(got.judged, 0, name);
      assert.equal(got.asks, true, name);
    }
  }
});

