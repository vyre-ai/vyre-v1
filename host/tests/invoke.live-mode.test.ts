// Hole 13: the Gate goes by the chat's mode at the moment of the act, not the mode the turn started in, and an Always allow rule lets a call past Ask first only when it is read then.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, GateHook, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = {
  name: "files.write",
  v: 1,
  effects: "write",
  level: "use",
  permission: null,
  emits: [],
  risk: "low",
  audit: "none",
  idempotency: "none",
  resource: { type: "space" },
} as unknown as CapabilityDef;

type Mode = "auto" | "ask" | "plan" | "never";
interface RigOptions {
  mode: Mode | undefined;
  allowed?: boolean;
  /** what the capability's own Gate says: the act it holds on */
  gated?: string;
  /** the kernel itself holds the call (a policy) */
  kernelHold?: boolean;
  /** a stranger's words reached the Run this comes from */
  outsideRun?: boolean;
  /** the list of what was left undone cannot be written */
  listBroken?: boolean;
  /** the action, when it is another one than files.write */
  name?: string;
  /** the chat the call names is closed to the caller, or not there */
  sight?: "shut" | "gone";
}
function rig(o: RigOptions) {
  const ran: string[] = [];
  const saw: unknown[] = [];
  const parked: string[] = [];
  const left: { cap: string; act: string; thread: string | undefined }[] = [];
  const asked: [string, string | undefined][] = [];
  const audits: { class: string; reason: string }[] = [];
  const gate: GateHook = {
    applies: () => (o.gated ? { act: o.gated } : null),
    fromAutomationContent: async () => o.outsideRun === true,
    verify: () => false,
    park: async (a) => {
      parked.push(a.act);
      return { taskId: "tsk_1" };
    },
    left: async (a) => {
      if (o.listBroken) throw new Error("the disk is full");
      left.push({ cap: a.cap.name, act: a.act, thread: a.seed.thread });
    },
    mode: (thread, person) => {
      asked.push([thread, person]);
      return o.mode;
    },
    allowed: async () => o.allowed === true,
  };
  const deps = {
    caps: indexCapabilities([{ ...cap, ...(o.name ? { name: o.name } : {}), input: { type: "object", properties: { threadId: { type: "string" } } }, ...(o.gated ? { gate: { act: o.gated } } : {}) } as CapabilityDef]),
    audit: async (r: { class: string; reason: string }) => void audits.push(r),
    validateInput: () => [],
    authorize: () => ({
      effect: o.kernelHold ? "hold" : "allow",
      reason: "ok",
      steps: [],
      scope: undefined,
      obligations: [],
      decisionId: "dec_1",
    }),
    handler: () => async (_ctx: unknown, input: unknown) => {
      saw.push(input);
      ran.push("ran");
      return { ok: true };
    },
    commit: async (b: { events: unknown[] }) => b.events,
    gate,
    ...(o.sight ? { sight: async () => o.sight } : {}),
    log: {
      debug() {},
      info() {},
      warn() {},
      error(m: string, a: unknown) {
        console.error(m, a);
      },
    },
  } as unknown as InvokeDeps;
  return { invoke: createInvoke(deps), ran, saw, parked, left, asked, audits };
}
const seed = (over: Partial<CtxSeed> = {}): CtxSeed => ({
  space: "spc_1",
  principal: { kind: "agent", id: "agt_a" },
  actingFor: "usr_a",
  thread: "thr_1",
  chatMode: "auto",
  askable: true,
  ...over,
});

test("a chat switched to Ask first during a turn parks the next change", async () => {
  const r = rig({ mode: "ask" });
  assert.equal((await r.invoke("files.write", {}, seed())).status, "held");
  assert.deepEqual([r.ran, r.parked], [[], ["approve"]]);
});

test("a chat switched to Plan during a turn refuses the next change", async () => {
  const r = rig({ mode: "plan" });
  await assert.rejects(
    r.invoke("files.write", {}, seed()),
    (e: { error?: { code?: string } }) => e.error?.code === "permission.plan_mode",
  );
  assert.deepEqual(r.ran, []);
});

test("Auto runs it, and a live Always allow lets it past Ask first", async () => {
  const auto = rig({ mode: "auto" });
  assert.equal((await auto.invoke("files.write", {}, seed())).status, "ok");
  const allowed = rig({ mode: "ask", allowed: true });
  assert.equal((await allowed.invoke("files.write", {}, seed())).status, "ok");
  assert.deepEqual(allowed.parked, []);
});

test("a hard local rule asks whatever is allowed", async () => {
  const r = rig({ mode: "ask", allowed: true });
  assert.equal((await r.invoke("files.write", {}, seed({ mustAsk: true, askFirst: true }))).status, "held");
});

const neverRefused = (e: { error?: { code?: string } }): boolean => e.error?.code === "permission.never_ask";
const never = (over: Partial<CtxSeed> = {}): CtxSeed => seed({ chatMode: "never", ...over });

test("Never ask runs a change inside Vyre, and asks for the level of the person the agent acts for", async () => {
  const r = rig({ mode: "never" });
  assert.equal((await r.invoke("files.write", {}, never())).status, "ok");
  assert.deepEqual([r.parked, r.asked], [[], [["thr_1", "usr_a"]]]);
});

test("Never ask refuses, writes it down and never waits, wherever Auto would wait", async () => {
  const cases: [string, RigOptions, Partial<CtxSeed>][] = [
    ["its own Gate", { mode: "never", gated: "send" }, {}],
    ["a policy of the Space", { mode: "never", kernelHold: true }, {}],
    ["a stranger's words", { mode: "never", outsideRun: true }, {}],
    ["a hard local rule", { mode: "never", allowed: true }, { mustAsk: true, askFirst: true }],
  ];
  for (const [what, o, over] of cases) {
    const r = rig(o);
    await assert.rejects(r.invoke("files.write", {}, never(over)), neverRefused, what);
    assert.deepEqual([r.ran, r.parked], [[], []], what);
    assert.deepEqual(
      r.audits.filter((a) => a.reason.startsWith("never_ask:")).map((a) => a.class),
      ["deny"],
      what,
    );
    assert.deepEqual(r.left, [{ cap: "files.write", act: o.gated ?? "approve", thread: "thr_1" }], `${what}, on the list`);
    const auto = rig({ ...o, mode: "auto" });
    assert.equal((await auto.invoke("files.write", {}, seed(over))).status, "held", `${what}, in Auto`);
    assert.deepEqual(auto.left, [], `${what}, in Auto it waits and is not left undone`);
  }
});

test("a list that cannot be written changes nothing: the step is still refused", async () => {
  const r = rig({ mode: "never", gated: "send", listBroken: true });
  await assert.rejects(r.invoke("files.write", {}, never()), neverRefused);
  assert.deepEqual([r.ran, r.parked], [[], []]);
});

test("a chat switched from Ask first to Never ask during a turn stops waiting at once", async () => {
  const r = rig({ mode: "never" });
  assert.equal((await r.invoke("files.write", {}, seed({ chatMode: "ask", askFirst: true }))).status, "ok");
  assert.deepEqual(r.parked, []);
});

test("a chat switched from Never ask to Ask first or Plan during a turn counts at once", async () => {
  assert.equal((await rig({ mode: "ask" }).invoke("files.write", {}, never())).status, "held");
  await assert.rejects(
    rig({ mode: "plan" }).invoke("files.write", {}, never()),
    (e: { error?: { code?: string } }) => e.error?.code === "permission.plan_mode",
  );
});

test("Never ask that cannot be read now, or is not a person's agent in a chat, is Auto: it waits for a yes", async () => {
  const cases: [string, Mode | undefined, Partial<CtxSeed>][] = [
    ["the level cannot be read", undefined, {}],
    ["no chat", "never", { thread: undefined }],
    ["nobody it acts for", "never", { actingFor: undefined }],
    ["not an agent", "never", { principal: { kind: "actor", id: "act_1" } }],
    ["it acts for something that is no person", "never", { actingFor: "agt_b" }],
    ["a step of an automation", "never", { step: { automationId: "aut_1", nodeId: "n", defHash: "h" } }],
  ];
  for (const [what, mode, over] of cases) {
    const r = rig({ mode, gated: "send" });
    assert.equal((await r.invoke("files.write", {}, never(over))).status, "held", what);
    assert.deepEqual(r.parked, ["send"], what);
  }
});

test("a chat that is closed or not there reads the same in Never ask as in Auto: nobody is asked, and it gets no line on the list", async () => {
  const threadId = `thr_${"b".repeat(32)}`;
  // threads.erase only takes something away, so it is let through to its Gate also when the chat is gone
  for (const name of ["files.write", "threads.erase"])
    for (const sight of ["shut", "gone"] as const)
      for (const mode of ["never", "auto"] as const) {
        const what = `${name}, ${sight}, ${mode}`;
        const r = rig({ mode, gated: "delete", name, sight });
        await assert.rejects(
          r.invoke(name, { threadId }, seed({ chatMode: mode })),
          (e: { error?: { code?: string } }) => e.error?.code === "permission.not_found",
          what,
        );
        assert.deepEqual([r.ran, r.parked, r.left], [[], [], []], what);
        assert.ok(!r.audits.some((a) => a.reason.startsWith("never_ask:")), what);
      }
});

test("the Gate's own look at a chat that is closed to the Space owner is answered; nobody else's is, and no other action is", async () => {
  const input = { threadId: `thr_${"b".repeat(32)}` };
  const owner = { principal: { kind: "person" as const, id: "usr_owner" }, actingFor: undefined, thread: undefined, chatMode: undefined };
  const own = rig({ mode: undefined, name: "gate.grants.take", sight: "shut" });
  assert.equal((await own.invoke("gate.grants.take", input, seed({ ...owner, origin: "gate" }))).status, "ok");
  assert.deepEqual(own.saw, [input], "with the chat's real id");
  for (const [name, origin] of [["gate.grants.take", "user"], ["gate.grants.take", "mcp"], ["files.write", "gate"], ["gatekeeper.write", "gate"]] as const) {
    const r = rig({ mode: undefined, name, sight: "shut" });
    await assert.rejects(
      r.invoke(name, input, seed({ ...owner, origin })),
      (e: { error?: { code?: string } }) => e.error?.code === "permission.not_found",
      `${name} from ${origin}`,
    );
    assert.deepEqual(r.ran, [], `${name} from ${origin}`);
  }
});

test("a saved key in a command: Auto asks the person, Never ask refuses it and puts it on the list", async () => {
  const name = "terminal.key.allow";
  const auto = rig({ mode: "auto", gated: "authority", name });
  assert.equal((await auto.invoke(name, {}, seed())).status, "held");
  assert.deepEqual([auto.ran, auto.parked, auto.left], [[], ["authority"], []]);
  const never = rig({ mode: "never", gated: "authority", name });
  await assert.rejects(
    never.invoke(name, {}, seed({ chatMode: "never" })),
    (e: { error?: { code?: string } }) => e.error?.code === "permission.never_ask",
  );
  assert.deepEqual([never.ran, never.parked, never.left], [[], [], [{ cap: name, act: "authority", thread: "thr_1" }]]);
});
