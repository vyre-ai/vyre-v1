// Settings are a person's: an agent's change is refused at once, with what to say, never put on a card whose yes could not carry it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: string): CapabilityDef =>
  ({
    name,
    v: 1,
    effects,
    level: "use",
    permission: null,
    emits: [],
    risk: "low",
    audit: "none",
    idempotency: "none",
    resource: { type: "space" },
    gate: { act: "authority" },
  }) as unknown as CapabilityDef;
const SERVER_ONLY = [
  "gate.grants.take",
  "gate.grants.goal",
  "mcp.session.mint",
  "devices.register",
  "devices.epoch_bump",
];
const LETS_IN = ["identity.pair_create", "identity.scan_start", "identity.scan_approve", "identity.scan_cancel"];
function rig(modeNow?: string) {
  const did: string[] = [];
  const audits: string[] = [];
  const deps = {
    caps: indexCapabilities([
      cap("settings.set", "write"),
      cap("settings.set_space", "write"),
      cap("settings.get", "read"),
      cap("files.write", "write"),
      cap("automations.confirm_mine", "write"),
      ...LETS_IN.map((n) => cap(n, "write")),
      ...SERVER_ONLY.map((n) => cap(n, "write")),
    ]),
    audit: async (r: { class: string; reason: string }) => void audits.push(`${r.class}:${r.reason}`),
    validateInput: () => [],
    authorize: () => ({ effect: "allow", reason: "ok", steps: [], obligations: [], decisionId: "dec_1" }),
    handler: () => async () => {
      did.push("ran");
      return { ok: true };
    },
    commit: async (b: { events: unknown[] }) => b.events,
    gate: {
      applies: (c: CapabilityDef, _i: unknown, s: CtxSeed) =>
        s.principal.kind === "agent" && c.effects !== "read" ? { act: "authority" } : null,
      verify: () => false,
      park: async (a: { runAs?: string }) => {
        did.push(`card${a.runAs ? ` as ${a.runAs}` : ""}`);
        return { taskId: "tsk_1" };
      },
      mode: () => modeNow,
      allowed: async () => false,
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as InvokeDeps;
  return { invoke: createInvoke(deps), did, audits };
}
const agent = (over: Partial<CtxSeed> = {}): CtxSeed => ({
  space: "spc_1",
  principal: { kind: "agent", id: "agt_a" },
  actingFor: "usr_a",
  thread: "thr_1",
  ...over,
});
const refused = (e: { error?: { code?: string; message?: string } }): boolean =>
  e.error?.code === "permission.role_lacks_permission" && /Only a person changes settings/.test(e.error.message ?? "");

test("an agent's change to a setting is refused in every mode, with no card, and the log says so", async () => {
  for (const chatMode of ["auto", "ask", "never", undefined] as const) {
    const r = rig();
    await assert.rejects(
      r.invoke("settings.set", {}, agent({ chatMode, askable: true, askFirst: chatMode === "ask" })),
      refused,
      String(chatMode),
    );
    assert.deepEqual(r.did, [], String(chatMode));
    assert.deepEqual(r.audits, ["deny:person_only"]);
  }
});

test("reading a setting, a person's own change, and another capability go on as before", async () => {
  const r = rig();
  await r.invoke("settings.get", {}, agent());
  await r.invoke("settings.set", {}, agent({ principal: { kind: "person", id: "usr_a" }, actingFor: undefined }));
  assert.deepEqual(r.did, ["ran", "ran"]);
  assert.equal((await r.invoke("files.write", {}, agent())).status, "held");
});

const zone = { key: "profile.timezone", value: "UTC" };
test("a setting about the person themselves is asked of that person, and the card runs as them", async () => {
  for (const chatMode of ["auto", "ask", undefined] as const) {
    const r = rig();
    assert.equal(
      (await r.invoke("settings.set", zone, agent({ chatMode, askable: true }))).status,
      "held",
      String(chatMode),
    );
    assert.deepEqual(r.did, ["card as person"], String(chatMode));
  }
});

test("Never ask makes no card for it, and changes nothing", async () => {
  const r = rig("never"); // Never ask counts only as the chat says it now
  await assert.rejects(
    r.invoke("settings.set", zone, agent({ chatMode: "never", askable: true })),
    (e: { error?: { code?: string } }) => e.error?.code === "permission.never_ask",
  );
  assert.deepEqual(r.did, []);
  assert.deepEqual(r.audits, ["deny:never_ask:authority"]);
});

test("what decides over agents or messages, a value the card can not show, a whole Space setting and a call outside a chat are refused with no card", async () => {
  const long = "x".repeat(61);
  for (const [name, input, over] of [
    ["settings.set", { key: "security.terminal_mode", value: "auto" }, {}],
    ["settings.set", { key: "chrome.agents_use_my_browser", value: "on" }, {}],
    ["settings.set", { key: "notifications.hand_needs_you_to", value: "usr_b" }, {}],
    ["settings.set", { key: "profile.contact", value: "a@b.test" }, {}],
    ["settings.set", { key: "profile.title", value: long }, {}],
    ["settings.set", { key: "profile.timezone", value: { zone: "UTC" } }, {}],
    ["settings.set_space", zone, {}],
    ["settings.set", zone, { thread: undefined }],
    ["settings.set", zone, { actingFor: undefined }],
  ] as const) {
    const r = rig();
    await assert.rejects(
      r.invoke(name, input, agent({ askable: true, ...over })),
      refused,
      `${name} ${JSON.stringify(input)}`,
    );
    assert.deepEqual(r.did, []);
  }
});

test("an outside agent that asks its person still gets a card, which runs as that person", async () => {
  const r = rig();
  assert.equal((await r.invoke("settings.set", {}, agent({ askPerson: "always" }))).status, "held");
  assert.deepEqual(r.did, ["card as person"]);
});

test("an agent that says an older automation's steps are its person's is refused with no card, also an outside one with the setup yes; the person's own press goes through", async () => {
  for (const over of [
    {},
    { askable: true },
    { askPerson: "always" },
    { askPerson: "always", setupGrant: true },
  ] as Partial<CtxSeed>[]) {
    const r = rig();
    await assert.rejects(
      r.invoke("automations.confirm_mine", {}, agent(over)),
      (e: { error?: { code?: string; details?: { reason?: string } } }) =>
        e.error?.code === "validation.precondition_failed" && e.error.details?.reason === "person_only",
      JSON.stringify(over),
    );
    assert.deepEqual(r.did, [], JSON.stringify(over));
    assert.deepEqual(r.audits, ["deny:person_only"]);
  }
  const r = rig();
  await r.invoke(
    "automations.confirm_mine",
    {},
    agent({ principal: { kind: "person", id: "usr_a" }, actingFor: undefined }),
  );
  assert.deepEqual(r.did, ["ran"]);
});

test("every settings write really is a person's alone: its handler starts by asking for the person", () => {
  const read = (f: string): string =>
    fs.readFileSync(new URL(`../../modules/settings/handlers/${f}.ts`, import.meta.url), "utf8");
  const code = read("registry") + read("contact");
  for (const fn of [
    "set",
    "reset",
    "setSpace",
    "resetSpace",
    "floorSet",
    "copyProfile",
    "kitSetMine",
    "kitSetSpace",
    "contactVerifyStart",
    "contactVerifyConfirm",
  ])
    assert.match(
      code,
      new RegExp(`export async function ${fn}\\([^{]*(\\{[^{}]*\\}[^{]*)*\\{\\n  const person = me\\(ctx\\);`),
      fn,
    );
});

test("what only the server does is refused to an agent at once, with no card whose yes would be refused", async () => {
  for (const name of SERVER_ONLY) {
    const r = rig();
    await assert.rejects(
      r.invoke(name, {}, agent({ askable: true })),
      (e: { error?: { message?: string } }) => /Only Vyre itself does that/.test(e.error?.message ?? ""),
      name,
    );
    assert.deepEqual(r.did, [], name);
    assert.deepEqual(r.audits, ["deny:server_only"], name);
  }
});

test("an agent that wants to let a phone or computer in is refused with no card, however it may ask; the person's own press goes through", async () => {
  for (const name of LETS_IN) {
    for (const over of [
      {},
      { askable: true },
      { askPerson: "always" },
      { askPerson: "always", setupGrant: true },
    ] as Partial<CtxSeed>[]) {
      const r = rig();
      await assert.rejects(
        r.invoke(name, {}, agent(over)),
        (e: { error?: { code?: string; details?: { reason?: string } } }) =>
          e.error?.code === "permission.role_lacks_permission" && e.error.details?.reason === "person_only",
        `${name} ${JSON.stringify(over)}`,
      );
      assert.deepEqual([r.did, r.audits], [[], ["deny:person_only"]], `${name} ${JSON.stringify(over)}`);
    }
    const r = rig();
    await r.invoke(name, {}, agent({ principal: { kind: "person", id: "usr_a" }, actingFor: undefined }));
    assert.deepEqual(r.did, ["ran"]);
  }
});
