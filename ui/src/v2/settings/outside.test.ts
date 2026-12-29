// Other AI tools in Settings: the connected ones, connecting another, setup access, disconnecting.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const T = { agentId: "agt_cc", clientName: "Claude Code", redirectHost: "localhost", connectedAt: Date.UTC(2026, 11, 10, 7, 0), lastSeenAt: Date.UTC(2026, 11, 17, 7, 0), calls: 4 };

async function page(data: Record<string, unknown>, out: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=integrations"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const acted = k.ctx.data.act.bind(k.ctx.data);
  k.ctx.data.act = (a: string, i: unknown) => acted(a, i).then(() => out[a]);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input);

test("lists the connected tools and opens one to what it did", async () => {
  const { el } = await page({ "settings.tools": { agents: [T] }, "settings.tool-activity": { rows: [{ did: "Read the client list", at: T.lastSeenAt }] } });
  assert.ok(words(el).includes("Claude Code"), words(el));
  press(el, "Claude Code");
  await flush();
  for (const s of ["Last used", "localhost", "Read the client list", "It asks you before setting anything up."]) assert.ok(words(el).includes(s), `${s} :: ${words(el)}`);
});

test("connecting another gives the link and the line to paste", async () => {
  const { el, k } = await page({ "settings.tools": { agents: [] } }, { "settings.tool-link": { url: "https://co.example/mcp", claudeCode: "claude mcp add vyre https://co.example/mcp" } });
  assert.ok(words(el).includes("No other AI tool is connected."), words(el));
  press(el, "Connect another tool");
  await flush();
  assert.equal(acted(k, "settings.tool-link").length, 1);
  assert.ok(words(el).includes("claude mcp add vyre https://co.example/mcp"), words(el));
});

test("disconnecting asks first; setup access is one press", async () => {
  const { el, k } = await page({ "settings.tools": { agents: [T] } });
  press(el, "Claude Code");
  await flush();
  press(el, "Let it set things up as you");
  await flush();
  assert.deepEqual(acted(k, "settings.setup-set"), [{ agentId: "agt_cc", setup: true }]);
  press(el, "Disconnect");
  assert.ok(words(el).includes("Its sign-in ends at once."), words(el));
  assert.equal(acted(k, "settings.tool-remove").length, 0);
  press(el, "Disconnect it");
  await flush();
  assert.deepEqual(acted(k, "settings.tool-remove"), [{ agentId: "agt_cc" }]);
});
