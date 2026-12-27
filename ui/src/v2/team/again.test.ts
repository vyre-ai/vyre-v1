// Team opened while the line is down: it says so, and it is there by itself once Vyre answers. An answer that is no ends the asking.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { fakeClient } from "../provider/fake-client.ts";
import { createTestClock } from "../clock.ts";
import { settle } from "../room/test-boot.ts";
import { POLL_MS } from "../room/watches.ts";
import type { SurfaceCtx } from "../surface.ts";

const nova = { agentId: "agt_nova", name: "Nova", kind: "agent", description: "Writes to clinics", status: "awake", face: "nova", ownerId: "usr_adam", createdAt: 1, hasComputer: false, toolsAllowed: [], toolsDenied: [], vaultKeys: [] };
const LOST = /Team could not be read/;

const open = async (id: string) => {
  const client = fakeClient();
  client.answers = { "agents.list": { agents: [nova] }, "agents.get": { agent: nova }, "gate.agent_lines.get": { lines: [] }, "skills.list": { skills: [] }, "agents.instruction.list": { lines: [] } };
  const o = { wrong: new TypeError("Failed to fetch") as Error | null, only: "", asked: 0 };
  const call = client.call;
  client.call = async (cap, input) => {
    if (cap === "agents.list") o.asked++;
    if (o.wrong && (!o.only || o.only === cap)) throw o.wrong;
    return call(cap, input);
  };
  client.session = { read: (k) => (k === "me" ? { id: "usr_adam", name: "Adam" } : []), subscribe: () => () => {} };
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "", id, theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  const el = { innerHTML: "", scrollTop: 0, tabIndex: 0, dataset: {}, ownerDocument: { activeElement: null }, classList: { add() {}, remove() {} }, contains: () => false, focus() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const page = mount(el as unknown as HTMLElement, ctx);
  const wait = async (ms = 0): Promise<void> => {
    clock.advance(ms);
    for (let i = 0; i < 4; i++) await settle();
  };
  await wait();
  return Object.assign(o, { el, page, wait });
};

for (const [what, id, there] of [["the list", "", /data-id="agt_nova"/], ["an agent", "agt_nova", /data-a="talk">Talk</]] as const)
  test(`${what} opened without a connection says so, and opens by itself when it is back`, async () => {
    const o = await open(id);
    assert.match(o.el.innerHTML, LOST);
    await o.wait(POLL_MS);
    assert.match(o.el.innerHTML, LOST, "still down, still said");
    o.wrong = null;
    await o.wait(POLL_MS);
    assert.doesNotMatch(o.el.innerHTML, LOST);
    assert.match(o.el.innerHTML, there);
    o.page.unmount();
  });

test("an agent whose own page was lost on the way opens by itself too", async () => {
  const o = await open("agt_nova");
  o.only = "agents.get";
  await o.wait(POLL_MS);
  assert.match(o.el.innerHTML, LOST);
  o.wrong = null;
  await o.wait(POLL_MS);
  assert.match(o.el.innerHTML, /data-a="talk">Talk</);
  o.page.unmount();
});

test("when Vyre answered no, it is not asked over and over", async () => {
  const o = await open("");
  o.wrong = Object.assign(new Error("no"), { code: "authz.denied" });
  await o.wait(POLL_MS);
  const asked = o.asked;
  await o.wait(POLL_MS * 5);
  assert.equal(o.asked, asked);
  assert.match(o.el.innerHTML, LOST);
  o.page.unmount();
});

test("a page that was left asks nothing more", async () => {
  const o = await open("");
  o.page.unmount();
  const asked = o.asked;
  await o.wait(POLL_MS * 3);
  assert.equal(o.asked, asked);
});
