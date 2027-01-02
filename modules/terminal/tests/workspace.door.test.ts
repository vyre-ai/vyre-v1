// 731: a workspace made under an internet address has no road out, and one still running around it is stopped even when remaking it failed.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boundWorkspaces, closeOpenWorkspaces, setTerminalHost } from "../impl.ts";
import { fakeDocker } from "../fixtures/fake-docker.ts";
import { createDockerApi } from "../../../sandbox/src/docker.ts";
import { createWorkspaceManager, ensureRunning, workspaceName } from "../workspace.ts";

function rig() {
  const dk = fakeDocker({ tmux: { scripts: {} } });
  const s = { door: null as string | null, busy: false };
  const clock = { t: 1_000_000 };
  const http: typeof dk.http = async (req) => {
    if (s.busy && req.method !== "GET" && /^\/containers\/[^/]+(\/stop|\/kill|\?|$)/.test(req.path))
      return { status: 500, headers: {}, body: new TextEncoder().encode('{"message":"daemon busy"}') } as never;
    return dk.http(req);
  };
  const mgr = createWorkspaceManager({
    api: createDockerApi(http), http, now: () => clock.t, sleep: async (ms: number) => { clock.t += ms; },
    runner: true, door: () => s.door,
  } as never);
  const read = async (path: string) => JSON.parse(Buffer.from((await dk.http({ method: "GET", path })).body as Uint8Array).toString());
  const look = async () => {
    const box = await read(`/containers/${workspaceName("agt_dex")}/json`);
    return { running: box.State.Running as boolean, internal: (await read(`/networks/${box.HostConfig.NetworkMode}`)).Internal === true };
  };
  return { s, mgr, look };
}

test("with an address set, a workspace's own network has no road out", async () => {
  const r = rig();
  r.s.door = "http://vyre-host:3181";
  await r.mgr.ensure("agt_dex");
  assert.deepEqual(await r.look(), { running: true, internal: true });
});

test("one that could not be remade when the address was saved is stopped once the server answers", async () => {
  const r = rig();
  await r.mgr.ensure("agt_dex");
  r.s.door = "http://vyre-host:3181";
  r.s.busy = true;
  await ensureRunning(r.mgr);
  assert.deepEqual(await r.look(), { running: true, internal: false });
  assert.equal(await r.mgr.closeOutside!(), 1);
  r.s.busy = false;
  assert.equal(await r.mgr.closeOutside!(), 0);
  assert.equal((await r.look()).running, false);
  await r.mgr.ensure("agt_dex");
  assert.deepEqual(await r.look(), { running: true, internal: true });
});

test("with no address set nothing is stopped", async () => {
  const r = rig();
  await r.mgr.ensure("agt_dex");
  assert.equal(await r.mgr.closeOutside!(), 0);
  assert.equal((await r.look()).running, true);
});

test("the server asks the terminals it is running: an open one is stopped through the module", async (t) => {
  const dk = fakeDocker({ tmux: { scripts: {} } });
  const s = { door: null as string | null };
  const dir = mkdtempSync(join(tmpdir(), "vy-door-"));
  const socket = join(dir, "d.sock");
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString();
      // the pretend Engine takes the path without the version a real socket puts in front, and the query apart
      const u = new URL(req.url!, "http://docker");
      const ask = { method: req.method!, path: decodeURIComponent(u.pathname.replace(/^\/v[0-9.]+/, "")), query: Object.fromEntries(u.searchParams), ...(body ? { json: JSON.parse(body) } : {}) };
      void dk.http(ask as never).then((r) => {
        res.writeHead(r.status, { "content-type": "application/json" });
        res.end(Buffer.from(r.body as Uint8Array));
      });
    });
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => {
    setTerminalHost(null);
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  setTerminalHost({ workspaces: { runner: { socket, token: () => "t" }, door: () => s.door } } as never);
  await boundWorkspaces()!.ensure("agt_dex");
  assert.equal(await closeOpenWorkspaces(), 0);
  s.door = "http://vyre-host:3181";
  await closeOpenWorkspaces();
  const box = await dk.http({ method: "GET", path: `/containers/${workspaceName("agt_dex")}/json` });
  assert.equal(JSON.parse(Buffer.from(box.body as Uint8Array).toString()).State.Running, false);
});
