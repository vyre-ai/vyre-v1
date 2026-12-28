// The Add agent model menu asks the engine's list (engine.models.list) and never a typed list: a model the engine's answer names shows in the menu by that name, and the pick saves its id.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { mount, press, find, flush, typeInto, textOf } from "../../../onboarding/test-dom.ts";
import { Conversation } from "../conversation/Conversation.tsx";
import { createSample } from "../conversation/sample.ts";
import { withDom } from "./addsheet.support.tsx";

test("a made-up model in the engine's answer shows in the Add agent menu, and the pick saves the id the engine gave", async () => {
  await withDom(async () => {
    const s = createSample("idle");
    const base = s.data;
    const asked: unknown[] = [];
    const data = {
      ...base,
      call(cap: string, input: unknown) {
        if (cap !== "engine.models.list") return base.call(cap, input);
        asked.push(input);
        return Promise.resolve({
          models: [
            { provider: "anthropic", model: "claude-opus-9", title: "Opus 9", driver: "claude_code", allowed: true },
            { provider: "anthropic", model: "claude-fable-9", title: "Fable 9", driver: "claude_code", allowed: true },
            { provider: "openai", model: "codex_gpt", title: "Codex", driver: "codex", allowed: false, reason: "not_connected" },
          ],
          listed: { source: "live", refreshing: false, failed: false },
        });
      },
    };
    const root = await mount(createRoot, <Conversation data={data} />);
    await press(find(root, "participants-button"));
    await flush();
    await press(find(root, "people-footer"));
    await flush();
    assert.ok(
      asked.some((i) => (i as { refresh?: boolean } | undefined)?.refresh === true),
      "opening the sheet asks the engine for its list",
    );
    await press(find(root, "as-new"));
    await press(find(root, "as-model"));
    assert.ok(find(root, "menu-item-Opus 9") && find(root, "menu-item-Fable 9"), "both engine models are offered by name");
    assert.equal(find(root, "menu-item-Codex"), null, "a signed-out provider is not offered");
    await press(find(root, "menu-item-Fable 9"));
    await typeInto(find(root, "as-name"), "Checker");
    await press(find(root, "as-create"));
    assert.match(textOf(find(root, "as-pick-new:1")), /New . Fable 9/);
    await press(find(root, "as-add"));
    await flush();
    const call = s.calls.find((c) => c.cap === "threads.agent.create");
    assert.equal((call?.input as { model?: string }).model, "claude-fable-9");
  });
});
