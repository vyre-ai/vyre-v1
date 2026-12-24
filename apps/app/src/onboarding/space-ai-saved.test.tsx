// The AI step says it worked (first-run walk, 18 Dec: the key was saved and the step still looked open): a key saved here marks the step done and names where Continue goes; a key that was already there is not news.
import test from "node:test";
import assert from "node:assert/strict";
import { find, installDom, mount, press, textOf, typeInto } from "../../../../ui/src/testing/dom.ts";
import { SpaceAiCard } from "./SpaceAiCard.tsx";

const CATALOG = { providers: [{ key: "anthropic", name: "Anthropic", connections: ["api_key"], modelsSource: "", engine: "anthropic" }] };
const SET = { set: true, providerKey: "anthropic", name: "Anthropic", providerId: "prv_1", models: ["claude-sonnet-5-5"], state: "ok", setBy: "usr_1", setAt: 1, checkedAt: 1, mayManage: true };

async function card(startSet: boolean, nextTitle: string | null) {
  const restore = installDom();
  let isSet = startSet;
  let saved = 0;
  const call = async (cap: string): Promise<unknown> => {
    if (cap === "providers.catalog") return CATALOG;
    if (cap === "providers.space_key.get") return isSet ? SET : { set: false, models: [], mayManage: true };
    if (cap === "providers.space_key.set") {
      isSet = true;
      return SET;
    }
    throw new Error(`unscripted ${cap}`);
  };
  const { createRoot } = await import("test-renderer");
  const root = await mount(createRoot, <SpaceAiCard team={call as never} personal={null} onConnected={() => undefined} onSaved={() => void (saved += 1)} nextTitle={nextTitle} />);
  return { root, saved: () => saved, restore };
}

test("a key saved here marks the step done once and says where Continue goes", async () => {
  const c = await card(false, "Google or Microsoft");
  try {
    assert.equal(find(c.root, "space-ai-saved"), null);
    await typeInto(find(c.root, "space-key-value"), "sk-ant-api03-0123456789");
    await press(find(c.root, "space-key-save"));
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(c.saved(), 1);
    assert.match(textOf(c.root), /Done\. The Space has its AI now\. Press Continue for Google or Microsoft\./);
  } finally {
    c.restore();
  }
});

test("a key that was already set when the step opened is not announced as news", async () => {
  const c = await card(true, "Google or Microsoft");
  try {
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(c.saved(), 0);
    assert.equal(find(c.root, "space-ai-saved"), null);
  } finally {
    c.restore();
  }
});

test("on the last step the line says Done and names no next step", async () => {
  const c = await card(false, null);
  try {
    await typeInto(find(c.root, "space-key-value"), "sk-ant-api03-0123456789");
    await press(find(c.root, "space-key-save"));
    await new Promise((r) => setTimeout(r, 40));
    assert.match(textOf(c.root), /Done\. The Space has its AI now\./);
    assert.ok(!/Press Continue for/.test(textOf(c.root)));
  } finally {
    c.restore();
  }
});
