import assert from "node:assert/strict";
import test from "node:test";
import { desktopSessionImporter } from "./desktop.ts";
import { confirmedSessionInput, confirmedSessionParts } from "./confirm.ts";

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

test("what the app could not read of a chat comes with the chat, and is not sent to the server", async () => {
  const source = { provider: "codex", sessionId: "a", sessionKey: "codex:a" };
  const leftOut = [{ reason: "oldest", to: "2026-12-03T09:00:00.000Z" }];
  const text = JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] } });
  const imp = desktopSessionImporter(shell({ read_session_source: { source, documents: [{ namespace: "main", text }], leftOut } }) as never)!;
  const session = await imp.preview(source as never);
  assert.deepEqual(session.leftOut, leftOut);
  const sent = confirmedSessionInput({ source: source as never, session, at: 1 }, 1);
  assert.ok(!("leftOut" in sent.sessions[0]!));
  assert.ok(!("leftOut" in confirmedSessionParts({ source: source as never, session, at: 1 }, 1)[0]!.sessions[0]!));
});
