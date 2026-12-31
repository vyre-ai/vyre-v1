// The engine's start reads two kinds of key: the one it runs on, which the server opens for it, and any other in its environment, which the agent must have been given.
import test from "node:test";
import assert from "node:assert/strict";
import { createFillLauncher } from "../src/drivers/open/fill-launcher.ts";

test("only the key the engine runs on is read as the server starting it; the others are the agent's own use", async () => {
  const seen: Record<string, boolean | undefined> = {};
  const launcher = createFillLauncher({
    inner: { spawn: async () => ({ pid: undefined }) as never },
    source: {
      lookup: async (handle, who) => {
        seen[handle] = (who as { account?: boolean }).account;
        return { kind: "value", itemId: handle, value: "v-0123456789", spaceOnly: false, injectIntoDeployments: false };
      },
    },
    reportMiss: () => undefined,
    who: { agentId: "agt_p", asker: "usr_dana", where: "host", traceId: "0".repeat(32) },
    env: { ENGINE_KEY: "#Dana_Engine.key", PLUGIN_KEY: "#Dana_Plugin.key" },
    accountHandle: "#Dana_Engine.key",
  });
  await launcher.spawn({ argv: ["x"], cwd: ".", env: {} });
  assert.deepEqual(seen, { "#Dana_Engine.key": true, "#Dana_Plugin.key": undefined });
});

test("a plugin's own typed key opens as an app's does when the engine starts it; another key beside it does not", async () => {
  const seen: Record<string, boolean | undefined> = {};
  const launcher = createFillLauncher({
    inner: { spawn: async () => ({ pid: undefined }) as never },
    source: {
      lookup: async (handle, who) => {
        seen[handle] = (who as { app?: boolean }).app;
        return { kind: "value", itemId: handle, value: "v-0123456789", spaceOnly: false, injectIntoDeployments: false };
      },
    },
    reportMiss: () => undefined,
    who: { agentId: "agt_p", asker: "usr_dana", where: "host", traceId: "0".repeat(32) },
    env: { VYRE_PLUGIN_1: "#Dana_Echo.token", OTHER: "#Dana_Bank.password" },
    appHandles: ["#Dana_Echo.token"],
  });
  await launcher.spawn({ argv: ["x"], cwd: ".", env: {} });
  assert.deepEqual(seen, { "#Dana_Echo.token": true, "#Dana_Bank.password": undefined });
});
