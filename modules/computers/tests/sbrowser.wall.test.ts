// When the Space limits what AI can reach on the internet, an agent browser does not load anything, says why, and is stopped.
import test from "node:test";
import assert from "node:assert/strict";
import { walledBrowser, NO_BROWSER_LINE } from "../walled.ts";
import type { SpaceBrowser } from "../sbrowser/port.ts";

test("the agent browser refuses with the reason and stops while the internet is limited", async () => {
  const did: string[] = [];
  let open = true;
  const raw = {
    tool: async () => (did.push("tool"), { ok: true }),
    stream: async () => (did.push("stream"), {}),
    takeover: async () => void did.push("takeover"),
    sessions: async () => (did.push("sessions"), []),
    stop: async (id: string) => void did.push(`stop ${id}`),
  } as unknown as SpaceBrowser;
  const sb = walledBrowser(raw, () => open);
  const call = () => sb.tool({ profileId: "agt_dex", tool: "chrome_open", args: {}, timeoutMs: 1000 });
  await call();
  open = false;
  await assert.rejects(call(), { message: NO_BROWSER_LINE, code: "unavailable" });
  await assert.rejects(sb.sessions("agt_dex"), { message: NO_BROWSER_LINE });
  assert.deepEqual(did, ["tool", "stop agt_dex", "stop agt_dex"]);
});
