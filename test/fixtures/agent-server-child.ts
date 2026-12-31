// One real agentd or browserd server in a process of its own, with stand-ins behind it (agent-servers.bad-input.test.ts): a crash ends this process, not the test.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { connectPipe } from "../../images/agent-computer/agentd/cdp.ts";
import { startStreamServer } from "../../images/agent-computer/agentd/stream.ts";
import { createAgentCdp } from "../../images/space-browser/browserd/agentcdp.ts";
import { createBridgeHub } from "../../images/space-browser/browserd/bridge.ts";
import type { ProfileManager } from "../../images/space-browser/browserd/profiles.ts";
import { startStartServer } from "../../images/space-browser/browserd/start.ts";
import { createScreencastHub, startViewServer } from "../../images/space-browser/browserd/view.ts";

const [kind, portArg] = process.argv.slice(2);
const port = Number(portArg);
const say = (o: Record<string, unknown>): void => void process.stdout.write(`${JSON.stringify(o)}\n`);
const input = { call: async () => ({ x: 0, y: 0 }) };

if (kind === "stream") {
  const s = startStreamServer({
    port,
    hub: { watch: () => () => undefined } as unknown as Parameters<typeof startStreamServer>[0]["hub"],
    input: input as unknown as Parameters<typeof startStreamServer>[0]["input"],
    takenOver: () => true,
    address: () => "127.0.0.1",
    onInput: () => undefined,
  });
  say({ port, ticket: s.mint() });
} else if (kind === "view") {
  // the browser's end of the DevTools pipe: it answers every command it is sent
  const write = new PassThrough();
  const read = new PassThrough();
  write.on("data", (d: Buffer) => {
    for (const line of d.toString("utf8").split("\0").filter(Boolean))
      read.write(`${JSON.stringify({ id: (JSON.parse(line) as { id: number }).id, result: {} })}\0`);
  });
  const pipe = connectPipe(write, read);
  const profile = { state: { stopped: false, takeover: null, busy: 0 }, vaultBusy: 0, secrets: new Map(), startId: 1, chrome: { tap: () => pipe.tap() } };
  const manager = { now: () => Date.now(), get: () => profile, ensure: async () => profile, touch: () => undefined } as unknown as ProfileManager;
  const agentCdp = createAgentCdp(manager, () => undefined);
  // a browser with no tab to show: the views are real, there is only no picture
  const hub = createScreencastHub({ chrome: () => ({ tabs: async () => [], attach: async () => assert.fail("no tab to attach to") }), wake: async () => undefined, lingerMs: 0 });
  const views = startViewServer({
    port,
    encoder: null,
    address: () => "127.0.0.1",
    viewOf: () => ({ hub, input, tab: async () => undefined, takenOver: () => true, onInput: () => undefined }),
    agentCdp,
  });
  say({ port, ticket: views.mint("one"), cdpTicket: agentCdp.mint("one", "ws://10.0.0.1:9000") });
} else if (kind === "start") {
  const s = await startStartServer({ port, data: () => ({ name: "A", face: "", recent: [] }) });
  say({ port, ticket: s.token("one") });
} else {
  const vault = { hasChannel: () => false } as unknown as Parameters<typeof createBridgeHub>[0]["profile"] extends (id: string) => { vault: infer V } ? V : never;
  const root = mkdtempSync(join(tmpdir(), "bad-input-bridge-"));
  const hub = await createBridgeHub({ root, port, profile: (id) => ({ id, vault, agentId: undefined, spaceId: undefined }), log: () => undefined });
  hub.prepare("one");
  say({ port, root });
}
