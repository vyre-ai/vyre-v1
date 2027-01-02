// Hooks: what an admin sees, and what pause, remove, undo and add send.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const OWNER = { roles: ["Owner"], permissions: ["policy.manage"] };
const HOOK = {
  id: "hk_1", scope: "space", event: "tool.before", kind: "check", line: "Check every email <b>", paused: false, canChange: true,
  spec: { instruction: "No prices" }, madeBy: "prn_1", madeByKind: "admin", createdAt: 1, timeoutSec: 10,
};

async function page(me: unknown = OWNER) {
  const server = { hooks: [{ ...HOOK }] as Record<string, unknown>[] };
  const el = fakeEl();
  const k = fakeCtx({
    "settings.whoami": me,
    "settings.people": { principals: [{ id: "prn_1", name: "Olivia", roles: ["Owner"] }] },
    "hook.list": (i: { scope: string }) => ({ hooks: i.scope === "space" ? server.hooks : [], agentHooks: true }),
    "hook.policy": { agentHooks: true },
    "hook.runs": { runs: [] },
    "hook.agents": { agents: [{ agentId: "agt_1", name: "Atlas" }] },
  }, { view: "settings", start: ["still", "page=permissions"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => {
    done.push({ a, i });
    if (a === "hook.remove") server.hooks = [];
    return {};
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  return { el, acted };
}
async function settle() { for (let i = 0; i < 10; i++) await flush(); }

test("an admin sees the hook as text, pauses it, removes it after a yes, and can undo", async () => {
  const { el, acted } = await page();
  assert.ok(words(el).includes("Check: No prices. Space, Made by Olivia (admin). Never ran."), words(el));
  assert.ok(!el.innerHTML.includes("email <b>"));
  press(el, "Pause");
  await settle();
  assert.deepEqual(acted("hook.pause"), [{ id: "hk_1", paused: true }]);
  press(el, "Remove");
  assert.equal(acted("hook.remove").length, 0);
  press(el, "hook-remove");
  await settle();
  assert.deepEqual(acted("hook.remove"), [{ id: "hk_1" }]);
  press(el, "Undo");
  await settle();
  assert.equal(acted("hook.set")[0].instruction, "No prices");
  assert.equal(acted("hook.set")[0].summary, HOOK.line);
});

test("adding a hook asks for words first, then saves a Space hook for one kind of action", async () => {
  const { el, acted } = await page();
  press(el, "Add a hook");
  press(el, "hook-save");
  assert.ok(words(el).includes("Say what it does first."));
  press(el, "Sending an email");
  type(el, "hook-what", "Never promise a date");
  press(el, "hook-save");
  await settle();
  const sent = acted("hook.set")[0];
  assert.equal(sent.scope, "space");
  assert.equal(sent.instruction, "Never promise a date");
  assert.equal(sent.timeoutSec, 10);
  assert.ok(String(sent.matcher).includes("mail"));
});

test("a member is shown no hooks at all", async () => {
  const { el } = await page({ roles: ["rol_member"] });
  assert.ok(!words(el).includes("Hooks"), words(el));
});
