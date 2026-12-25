// An agent's page opened before is there at once from this device; a page never opened shows its own shape, never a lone word.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { fakeClient } from "../provider/fake-client.ts";
import { createTestClock } from "../clock.ts";
import { settle } from "../room/test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";

const agent = (description: string) => ({ agentId: "agt_nova", name: "Nova", kind: "agent", description, status: "awake", face: "nova", ownerId: "usr_adam", createdAt: 1, hasComputer: false, toolsAllowed: [], toolsDenied: [], vaultKeys: [] });
const answers = (role: string) => ({ "agents.list": { agents: [agent(role)] }, "agents.get": { agent: agent(role) }, "gate.agent_lines.get": { lines: [] }, "skills.list": { skills: [] }, "agents.instruction.list": { lines: [] } });

const element = () => {
  const el = { innerHTML: "", scrollTop: 0, tabIndex: 0, dataset: {} as Record<string, string>, ownerDocument: { activeElement: null }, classList: { add() {}, remove() {} }, contains: () => false, focus() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  return el;
};

const open = (saved: Record<string, unknown>) => {
  const client = fakeClient();
  client.recall = (cap: string) => saved[cap];
  client.answers = answers("Writes to clinics");
  let answer: () => void = () => undefined;
  const held = new Promise<void>((r) => (answer = r));
  const call = client.call;
  client.call = async (cap, input) => (await held, call(cap, input));
  client.session = { read: (k) => (k === "me" ? { id: "usr_adam", name: "Adam" } : []), subscribe: () => () => {} };
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "", id: "agt_nova", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  const el = element();
  const page = mount(el as unknown as HTMLElement, ctx);
  return { el, page, answer: () => answer() };
};

test("an agent's page opened before is drawn from this device, takes words, and the Space's answer replaces it", async () => {
  const o = open(answers("Looks after leads"));
  await settle();
  assert.match(o.el.innerHTML, /Nova/);
  assert.match(o.el.innerHTML, /data-a="talk">Talk</);
  assert.equal(o.page.hint(), "Message Nova", "the box already knows who it writes to");
  o.answer();
  await settle();
  assert.match(o.el.innerHTML, /Nova/);
  o.page.unmount();
});

test("a page never opened shows its own shape while it is read", async () => {
  const o = open({});
  await settle();
  assert.match(o.el.innerHTML, /aria-busy="true"/);
  assert.doesNotMatch(o.el.innerHTML, /Opening/);
  o.answer();
  await settle();
  assert.match(o.el.innerHTML, /data-a="talk">Talk</);
  o.page.unmount();
});

test("an agent no longer in the list is still asked about, so a refusal deletes what this device saved of its page", async () => {
  const client = fakeClient();
  const saved = answers("Looks after leads");
  client.recall = (cap: string) => (saved as Record<string, unknown>)[cap];
  client.answers = { "agents.list": { agents: [] } };
  const asked: string[] = [];
  const call = client.call;
  client.call = async (cap, input) => (asked.push(cap), call(cap, input));
  client.session = { read: (k) => (k === "me" ? { id: "usr_adam", name: "Adam" } : []), subscribe: () => () => {} };
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "", id: "agt_nova", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  const el = element();
  const page = mount(el as unknown as HTMLElement, ctx);
  await settle();
  await settle();
  for (const cap of ["agents.get", "agents.instruction.list", "skills.list", "gate.agent_lines.get"]) assert.ok(asked.includes(cap), `${cap} asked, so its refusal is heard`);
  assert.doesNotMatch(el.innerHTML, /Looks after leads/);
  page.unmount();
});
