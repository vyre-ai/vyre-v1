// Share on a Mine item: an AI provider API key points at the switch that gives it to everyone; any other item keeps the Shared folder words.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { VaultDataProvider } from "../layout/data.tsx";
import { createSampleVault } from "../layout/sample.ts";
import { ItemEnv } from "./index.ts";

installDom();
const KEY_WORDS = /turn on "The Space can use this key" in AI accounts/;
const FOLDER_WORDS = /Move it to a Shared folder to share it/;

async function share(providers: unknown[]): Promise<string> {
  const v = createSampleVault();
  const data = {
    ...v.data,
    call: async (cap: string, input: unknown) =>
      cap === "providers.list" ? { providers } : v.data.call(cap, input),
  };
  const root = await mount(
    createRoot,
    <VaultDataProvider value={data}>
      <ItemEnv itemId="vit_opencode" onEdit={() => undefined} onGone={() => undefined} onNote={() => undefined} />
    </VaultDataProvider>,
  );
  await press(find(root, "item-more"));
  await press(find(root, "menu-item-Share…"));
  return textOf(root as never);
}

test("Share on a personal AI key names the switch in AI accounts", async () => {
  const out = await share([{ itemId: "vit_opencode", connection: "api_key" }]);
  assert.match(out, KEY_WORDS);
  assert.doesNotMatch(out, FOLDER_WORDS);
});

test("Share on another Mine item keeps the Shared folder words", async () => {
  const out = await share([]);
  assert.match(out, FOLDER_WORDS);
  assert.doesNotMatch(out, KEY_WORDS);
});
