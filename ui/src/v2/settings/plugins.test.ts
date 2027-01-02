// Plugins for agents: what an admin sees, and what allow, install and remove send.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const OWNER = { roles: ["Owner"], permissions: ["policy.manage"] };
const PLUGIN = {
  pluginId: "plg_1", name: "deploy <b>", scope: "space", enabled: true, userConfig: [{ key: "token", title: "Token", sensitive: true }], config: {}, warnings: [],
  parts: { skills: ["ship"], commands: [], agents: ["reviewer"], hooks: 1, mcpServers: [] },
};
const MARKET = { marketplaceId: "mkt_1", name: "acme-tools", owner: "Acme", plugins: 1, allowed: true, warnings: [] };

async function page(me: unknown = OWNER) {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.whoami": me,
    "settings.people": { principals: [] },
    "plug.markets": { marketplaces: [MARKET] },
    "plug.list": { plugins: [PLUGIN] },
    "plug.agents": { agents: [{ agentId: "agt_1", name: "Atlas" }] },
    "plug.find": { plugins: [{ marketplaceId: "mkt_1", marketplace: "acme-tools", name: "notes", allowed: true, installed: [] }], total: 1 },
  }, { view: "settings", start: ["still", "page=members"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => { done.push({ a, i }); return {}; };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  return { el, acted };
}
async function settle() { for (let i = 0; i < 10; i++) await flush(); }

test("an admin sees a plugin as text, turns it off, and removes it only after a yes", async () => {
  const { el, acted } = await page();
  assert.ok(words(el).includes("Whole Space. Brings 1 skill, 1 sub-agent, 1 hook."), words(el));
  assert.ok(!el.innerHTML.includes("deploy <b>"));
  press(el, "Turn off");
  await settle();
  assert.deepEqual(acted("plug.on"), [{ pluginId: "plg_1", enabled: false }]);
  press(el, "plug-ask");
  assert.equal(acted("plug.remove").length, 0);
  press(el, "plug-uninstall");
  await settle();
  assert.deepEqual(acted("plug.remove"), [{ pluginId: "plg_1" }]);
});

test("installing into one agent asks first and names the agent", async () => {
  const { el, acted } = await page();
  press(el, "Find a plugin to install");
  await settle();
  press(el, "Atlas");
  press(el, "Install");
  assert.ok(words(el).includes("Install notes into Atlas?"), words(el));
  assert.equal(acted("plug.install").length, 0);
  press(el, "plug-install");
  await settle();
  assert.deepEqual(acted("plug.install"), [{ marketplaceId: "mkt_1", plugin: "notes", scope: "agent", agentId: "agt_1" }]);
});

test("a marketplace is added by its address, and a secret option is saved as typed", async () => {
  const { el, acted } = await page();
  press(el, "Add a marketplace");
  type(el, "plug-source", "acme/tools");
  press(el, "Add and allow");
  await settle();
  assert.deepEqual(acted("plug.market-add"), [{ source: "acme/tools" }]);
  press(el, "Look inside");
  type(el, "plug-opt:token", "#Deploy.token");
  press(el, "Save options");
  await settle();
  assert.deepEqual(acted("plug.options"), [{ pluginId: "plg_1", config: { token: "#Deploy.token" } }]);
});

test("a member is shown no plugins at all", async () => {
  const { el } = await page({ roles: ["rol_member"] });
  assert.ok(!words(el).includes("Plugins for agents"), words(el));
});
