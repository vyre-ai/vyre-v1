// The internet limit reaches a shell on a joined server also right after a restart, when this process has used no server yet.
import test from "node:test";
import assert from "node:assert/strict";
import { boundWorkspaces, consumers, setTerminalHost } from "../impl.ts";
import { workspaceName } from "../workspace.ts";
import { fakeDocker } from "../fixtures/fake-docker.ts";

const AGENT = "agt_dex";

test("saving the internet limit cuts a running shell on a joined server that was not used since the restart", async (t) => {
  t.after(() => setTerminalHost(null));
  const dk = fakeDocker({ tmux: { scripts: {} } });
  let open = true;
  const ask = async (_node: string, _kind: string, input: unknown): Promise<unknown> => {
    const q = input as { method: "GET"; path: string; query?: Record<string, string>; jsonText?: string; bodyB64?: string };
    const r = await dk.http({
      method: q.method,
      path: q.path,
      ...(q.query ? { query: q.query } : {}),
      ...(q.jsonText ? { json: JSON.parse(q.jsonText) as unknown } : {}),
      ...(q.bodyB64 ? { body: Buffer.from(q.bodyB64, "base64") } : {}),
    } as never);
    return { status: r.status, bodyB64: Buffer.from(r.body as Uint8Array).toString("base64") };
  };
  const start = (): void =>
    setTerminalHost({
      workspaces: { internetOpen: () => open, nodes: { ask, place: async () => "srv_a", joined: () => ["srv_a"] } },
    } as never);
  const net = async (): Promise<string> => {
    const r = await dk.http({ method: "GET", path: `/containers/${workspaceName(AGENT)}/json` });
    return (JSON.parse(Buffer.from(r.body as Uint8Array).toString()) as { HostConfig: { NetworkMode: string } }).HostConfig.NetworkMode;
  };
  const saved = (key: string): Promise<number> => consumers["terminal.internet_limit"].run({} as never, { payload: { key } });
  start();
  await boundWorkspaces()!.ensure(AGENT);
  start();
  open = false;
  assert.equal(await saved("core.display_name"), 0);
  assert.notEqual(await net(), "none");
  assert.equal(await saved("engine.egress"), 1);
  assert.equal(await net(), "none");
});
