import assert from "node:assert/strict";
import test from "node:test";
import { desktopSessionImporter } from "./desktop.ts";

const shell = (answers: Record<string, unknown>) => ({
  __TAURI__: { core: { invoke: async (command: string) => answers[command] } },
});

test("a chat name loses its secret before it is cut to length, and before it is shown", async () => {
  const title = `${"word ".repeat(14)}my password is Tulip-9-River-Longer-Than-The-Cut`;
  const source = { provider: "grok", sessionId: "a", sessionKey: "grok:a", title };
  const found = await desktopSessionImporter(shell({ discover_session_sources: [source] }) as never)!.discover();
  assert.ok(!found[0]!.title!.includes("Tulip"), found[0]!.title!);
  assert.ok(found[0]!.title!.length <= 80);
});

test("the apps on this computer are named without opening a chat", async () => {
  const imp = desktopSessionImporter(shell({ session_apps: ["claude", "cowork"] }) as never)!;
  assert.deepEqual(await imp.apps(), ["claude", "cowork"]);
});
