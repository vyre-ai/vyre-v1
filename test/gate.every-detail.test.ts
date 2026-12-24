// Every action that asks a person under a condition, with each detail its condition looks at added one by one: none of them may talk the question away, but for the few named below, each with its reason.
// A detail the action does not declare is on nobody's list: it changes nothing about the action (host/src/daemon/declared-input.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook, moduleWhens, type GateHookDeps } from "../host/src/daemon/gate-hook.ts";
import { registry as made } from "../generated/registry.ts";
import * as automations from "../modules/automations/impl.ts";
import * as git from "../modules/git/impl.ts";
import * as runs from "../modules/runs/impl.ts";
import * as sites from "../modules/sites/impl.ts";
import * as terminal from "../modules/terminal/impl.ts";
import { deref } from "../packages/contracts/src/jsonschema.ts";
import type { CapabilityDef, JsonSchema } from "../packages/contracts/src/types.ts";

const registry = made as unknown as { capabilities: CapabilityDef[]; $defs: Record<string, JsonSchema> };
const AGENT = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_1" } as never;
const asking = registry.capabilities.filter((c) => c.gate?.when !== undefined);
const VALUES: unknown[] = [true, false, "x", "assigned", "fil_x", null, [], {}];

const REASONS: Record<string, string> = {
  "tasks.archive back": "putting an archived task back takes nothing away from anyone",
};

type World = (cap: string, input: unknown) => Promise<unknown>;
/** Nothing can be looked up, or everything can and says nothing. */
const worlds: World[] = [async () => Promise.reject(new Error("not there")), async () => ({})];

/** The real conditions, and which details they looked at. */
function hookOf(world: World, looked: Set<string>) {
  const modules = new Map<string, Record<string, unknown>>(Object.entries({ automations, git, runs, sites, terminal }));
  const real = moduleWhens(modules, () => null, world, world, () => null, (t) => [t], () => true);
  const evaluators: NonNullable<GateHookDeps["evaluators"]> = {};
  for (const [name, f] of Object.entries(real))
    evaluators[name] = (input, seed) =>
      f(typeof input !== "object" || input === null ? input : new Proxy(input, { get: (o, k) => (typeof k === "string" && looked.add(k), Reflect.get(o, k)) }), seed);
  return createGateHook({
    shapes: registry.$defs,
    evaluators,
    call: async (cap) => (cap === "gate.effective_rule" ? { hold: true } : {}),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
  });
}

test("no detail talks a question away, except the ones with a reason", async () => {
  assert.ok(asking.length > 500, "the action list was read");
  const found = new Set<string>();
  let tried = 0;
  for (const cap of asking) {
    const shape = deref(cap.input, registry.$defs);
    for (const world of worlds) {
      const looked = new Set<string>();
      const h = hookOf(world, looked);
      const asks = async (input: object): Promise<boolean> => {
        try {
          return (await h.applies(cap, input, AGENT)) !== null;
        } catch {
          return true; // refused, so nothing happens without a person either
        }
      };
      const whole = ((cap.examples as { input?: object }[] | undefined)?.[0]?.input ?? {}) as Record<string, unknown>;
      const least = Object.fromEntries(Object.entries(whole).filter(([k]) => shape.required?.includes(k)));
      for (const start of [whole, least]) {
        if (!(await asks(start))) continue;
        const done = new Set<string>();
        for (let more = true; more; ) {
          more = false;
          for (const k of [...looked])
            if (!done.has(k)) {
              done.add(k);
              more = true;
              if (Object.hasOwn(start, k)) continue;
              for (const v of VALUES) {
                tried++;
                if (!(await asks({ ...start, [k]: v }))) found.add(`${cap.name} ${k}${shape.properties && Object.hasOwn(shape.properties, k) ? "" : " (not declared)"}`);
              }
            }
        }
      }
    }
  }
  assert.ok(tried > 1000, `details were tried: ${tried}`);
  assert.deepEqual([...found].sort(), Object.keys(REASONS).sort());
});
