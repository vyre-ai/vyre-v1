// The agent.toml Form's model menus ask the engine's list (engine.models.list): a model the engine's answer names shows by that name, and a model it no longer has reads not available and is not changed silently.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { installDom, mount, press, find, flush } from "../../../ui/src/testing/dom.ts";
import { ReviewDataProvider, TomlForm } from "../src/places/files/review/index.ts";
import { AGENT_TOML, createSampleReview } from "../src/places/files/review/sample.ts";

test("agent.toml Form: model menus are the engine's list, a made-up model shows, and a saved model the engine dropped reads not available", async () => {
  const restore = installDom();
  try {
    const s = createSampleReview({});
    const base = s.data;
    const asked: unknown[] = [];
    const data = {
      ...base,
      call(cap: string, input: unknown) {
        if (cap !== "engine.models.list") return base.call(cap, input);
        asked.push(input);
        return Promise.resolve({
          models: [
            { provider: "anthropic", model: "claude-sonnet-5-5", title: "Claude Sonnet 5.5", driver: "claude_code", allowed: true },
            { provider: "anthropic", model: "claude-fable-9", title: "Fable 9", driver: "claude_code", allowed: true },
          ],
          listed: { source: "live", refreshing: false, failed: false },
        });
      },
    };
    const changes: string[] = [];
    const root = await mount(
      createRoot,
      <ReviewDataProvider value={data}>
        <TomlForm text={AGENT_TOML} onChange={(t) => changes.push(t)} />
      </ReviewDataProvider>,
    );
    await flush();
    assert.ok(asked.length > 0, "the form asks the engine for its list");
    const primary = find(root, "toml-select:4");
    assert.ok(primary, "the primary model picker");
    assert.match(String(primary.props["aria-label"] ?? ""), /Primary: Claude Sonnet 5\.5/);
    const fallback = find(root, "toml-select:5");
    assert.ok(fallback, "the fallback model picker");
    assert.match(
      String(fallback.props["aria-label"] ?? ""),
      /Fallback: claude-haiku-4-5 \(not available\)/,
      "a saved model the engine no longer has reads not available",
    );
    await press(find(root, "toml-select:4"));
    assert.ok(find(root, "menu-item-Fable 9"), "the made-up model is in the menu");
    await press(find(root, "menu-item-Fable 9"));
    assert.equal(changes.length, 1);
    assert.match(changes[0] ?? "", /primary\s*=\s*"claude-fable-9"/, "the saved value is the engine's id");
    assert.match(changes[0] ?? "", /fallback\s*=\s*\["claude-haiku-4-5"\]/, "the fallback the engine dropped was not changed silently");
  } finally {
    restore();
  }
});

test("agent.toml Form: when the engine does not answer, a saved model reads as its own id and is not called not available", async () => {
  const restore = installDom();
  try {
    const s = createSampleReview({});
    const base = s.data;
    let asked = 0;
    const data = {
      ...base,
      call(cap: string, input: unknown) {
        if (cap !== "engine.models.list") return base.call(cap, input);
        asked += 1;
        return Promise.reject(new Error("server down"));
      },
    };
    const changes: string[] = [];
    const root = await mount(
      createRoot,
      <ReviewDataProvider value={data}>
        <TomlForm text={AGENT_TOML} onChange={(t) => changes.push(t)} />
      </ReviewDataProvider>,
    );
    await flush();
    assert.ok(asked > 0, "the form asks the engine for its list");
    const primary = find(root, "toml-select:4");
    assert.ok(primary, "the primary model picker");
    const primaryLabel = String(primary.props["aria-label"] ?? "");
    assert.match(primaryLabel, /Primary: claude-sonnet-5-5$/);
    assert.doesNotMatch(primaryLabel, /not available/, "a failed call did not say the saved model is gone");
    const fallback = find(root, "toml-select:5");
    assert.ok(fallback, "the fallback model picker");
    const fallbackLabel = String(fallback.props["aria-label"] ?? "");
    assert.match(fallbackLabel, /Fallback: claude-haiku-4-5$/);
    assert.doesNotMatch(fallbackLabel, /not available/, "a failed call did not say the saved model is gone");
    await press(primary);
    assert.equal(find(root, "menu-item-claude-sonnet-5-5 (not available)"), null);
    await press(primary);
    await press(fallback);
    assert.equal(find(root, "menu-item-claude-haiku-4-5 (not available)"), null);
    assert.equal(changes.length, 0, "opening the menu changes nothing");
  } finally {
    restore();
  }
});

test("agent.toml Form: a model the engine no longer has stays chosen and is listed as not available, so only a person changes it", async () => {
  const restore = installDom();
  try {
    const s = createSampleReview({});
    const base = s.data;
    const data = {
      ...base,
      call(cap: string, input: unknown) {
        if (cap !== "engine.models.list") return base.call(cap, input);
        return Promise.resolve({
          models: [
            { provider: "anthropic", model: "claude-sonnet-5-5", title: "Claude Sonnet 5.5", driver: "claude_code", allowed: true },
          ],
          listed: { source: "live", refreshing: false, failed: false },
        });
      },
    };
    const changes: string[] = [];
    const root = await mount(
      createRoot,
      <ReviewDataProvider value={data}>
        <TomlForm text={AGENT_TOML} onChange={(t) => changes.push(t)} />
      </ReviewDataProvider>,
    );
    await flush();
    await press(find(root, "toml-select:5"));
    const removed = find(root, "menu-item-claude-haiku-4-5 (not available)");
    assert.ok(removed, "a saved fallback the engine dropped is listed so it can be seen");
    assert.equal(removed.props["aria-checked"], true, "it stays chosen");
    assert.notEqual(removed.props["aria-disabled"], true, "a person can untick it");
    assert.equal(changes.length, 0, "opening the menu changes nothing");
  } finally {
    restore();
  }
});
