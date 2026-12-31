// Workspaces on more than one machine (6 Nov): each agent goes to the machine its workspace is on, the Space's own runtime first, else the server the agent's owner has that joined; the Docker questions for a
// server travel as one question each over its socket and come back as a Docker answer; a Space with no machine at all says so and leaves the agent's commands where its turn runs.
import test from "node:test";
import assert from "node:assert/strict";
import { createDockerApi } from "../../../sandbox/src/docker.ts";
import { createWorkspaceFleet, NO_PLACE, remoteDockerHttp } from "../fleet.ts";
import { createWorkspaceManager, createWorkspaceTerminalHost, workspaceName } from "../workspace.ts";
import type { WorkspaceCapacity } from "../workspace.ts";
import { bindWorkspaces, workspacesFor } from "../projections.ts";
import { fakeDocker } from "../fixtures/fake-docker.ts";
import { DatabaseSync } from "node:sqlite";
import { buildWorkspaceFleet } from "../impl.ts";
import { newUseClock, syncUseClock } from "../use-clock.ts";

const A = "agt_dex",
  B = "agt_pam";
const mgr = (dk: ReturnType<typeof fakeDocker>, o: { capacity?: WorkspaceCapacity; runner?: boolean } = {}) =>
  createWorkspaceManager({ api: createDockerApi(dk.http), http: dk.http, idleMs: 600_000, ...o });

test("remote Docker: a request becomes one question with its body as text or base64, and the answer comes back as a Docker answer", async () => {
  const asked: Array<{ input: Record<string, unknown>; timeoutMs: number }> = [];
  const http = remoteDockerHttp(async (input, timeoutMs) => {
    asked.push({ input: input as Record<string, unknown>, timeoutMs });
    return { status: 201, bodyB64: Buffer.from('{"Id":"abc"}').toString("base64") };
  });
  const r = await http({
    method: "POST",
    path: "/containers/create",
    query: { name: "vyre-ws-x" },
    json: { Image: "i" },
    timeoutMs: 5000,
  });
  assert.deepEqual([r.status, new TextDecoder().decode(r.body)], [201, '{"Id":"abc"}']);
  assert.deepEqual(asked[0]!.input, {
    method: "POST",
    path: "/containers/create",
    query: { name: "vyre-ws-x" },
    jsonText: '{"Image":"i"}',
    timeoutMs: 5000,
  });
  assert.equal(asked[0]!.timeoutMs, 15_000, "the link waits a little longer than Docker is given");
  await http({
    method: "PUT",
    path: "/containers/x/archive",
    query: { path: "/shared/Vyre" },
    body: new Uint8Array([1, 2, 3]),
    contentType: "application/x-tar",
  });
  assert.equal(asked[1]!.input["bodyB64"], "AQID");
  assert.equal(asked[1]!.input["contentType"], "application/x-tar");
  const none = remoteDockerHttp(async () => null);
  await assert.rejects(() => none({ method: "GET", path: "/_ping" }), /did not answer for Docker/);
});

test("the Space's own runtime takes a workspace first; with none, the server the owner has that is connected; with neither, nothing and a plain line", async () => {
  const space = fakeDocker(),
    node = fakeDocker();
  const both = createWorkspaceFleet({ space: mgr(space), node: () => mgr(node), place: async () => "srv_a" });
  await both.ensure(A);
  assert.equal(space.boxes.has(workspaceName(A)), true);
  assert.equal(node.boxes.size, 0, "the Space's runtime is first");
  const noSpace = fakeDocker(),
    onNode = fakeDocker();
  const nodes: string[] = [];
  const f = createWorkspaceFleet({
    space: null,
    node: (id) => {
      nodes.push(id);
      return mgr(onNode, { runner: true });
    },
    place: async (a) => (a === A ? "srv_a" : null),
  });
  assert.equal(await f.available(A), true);
  assert.equal(await f.available(B), false, "no server for this agent's owner");
  assert.equal(await f.ensure(A), "created");
  assert.deepEqual([nodes, onNode.boxes.has(workspaceName(A)), noSpace.boxes.size], [["srv_a"], true, 0]);
  await assert.rejects(
    () => f.ensure(B),
    (e: Error) => e.message === NO_PLACE && (e as { workspace?: boolean }).workspace === true,
  );
});

test("a workspace stays on the machine it is on: found there after a restart, whatever the placement says now", async () => {
  const space = fakeDocker(),
    node = fakeDocker();
  const first = createWorkspaceFleet({ space: mgr(space), node: () => mgr(node), place: async () => "srv_a" });
  await first.ensure(A);
  // the same workspace, a new process: the Space's runtime has it, so it is not made again on the server the placement now names
  const second = createWorkspaceFleet({ space: mgr(space), node: () => mgr(node), place: async () => "srv_a" });
  assert.equal(await second.ensure(A), "running");
  assert.equal(node.boxes.size, 0);
  // the other way: it was made on a server (the Space had no runtime then); the Space has one now, and the workspace stays where its volumes are
  const sp2 = fakeDocker(),
    nd2 = fakeDocker();
  const onNode = createWorkspaceFleet({
    space: null,
    node: () => mgr(nd2, { runner: true }),
    place: async () => "srv_a",
  });
  await onNode.ensure(A);
  const later = createWorkspaceFleet({
    space: mgr(sp2),
    node: () => mgr(nd2, { runner: true }),
    place: async () => "srv_a",
  });
  assert.equal(await later.ensure(A), "running", "found on the server");
  assert.equal(sp2.boxes.size, 0);
});

test("a server's workspace is run through the same terminal: commands, tabs and the list of all machines' workspaces", async () => {
  const node = fakeDocker({ tmux: { scripts: { "echo hi": { out: "hi", code: 0 } } } });
  const calls: Array<{ node: string; method: string; path: string }> = [];
  const fleet = createWorkspaceFleet({
    space: null,
    place: async () => "srv_a",
    node: (id) =>
      createWorkspaceManager({
        api: createDockerApi(
          remoteDockerHttp(async (input) => {
            const i = input as {
              method: string;
              path: string;
              query?: Record<string, string>;
              jsonText?: string;
              bodyB64?: string;
            };
            calls.push({ node: id, method: i.method, path: i.path });
            const r = await node.http({
              method: i.method,
              path: i.path,
              ...(i.query ? { query: i.query } : {}),
              ...(i.jsonText ? { json: JSON.parse(i.jsonText) } : {}),
              ...(i.bodyB64 ? { body: new Uint8Array(Buffer.from(i.bodyB64, "base64")) } : {}),
            });
            return { status: r.status, bodyB64: Buffer.from(r.body).toString("base64") };
          }),
        ),
        http: remoteDockerHttp(async (input) => {
          const i = input as { method: string; path: string; query?: Record<string, string>; jsonText?: string };
          calls.push({ node: id, method: i.method, path: i.path });
          const r = await node.http({
            method: i.method,
            path: i.path,
            ...(i.query ? { query: i.query } : {}),
            ...(i.jsonText ? { json: JSON.parse(i.jsonText) } : {}),
          });
          return { status: r.status, bodyB64: Buffer.from(r.body).toString("base64") };
        }),
        runner: true,
        idleMs: 600_000,
      }),
  });
  const h = createWorkspaceTerminalHost({ manager: fleet });
  await h.open({
    terminalId: "trm_1",
    target: { host: "agent_computer", agentId: A },
    name: "agent",
    cols: 100,
    rows: 30,
    folders: [],
  });
  const r = await h.run("trm_1", { command: "echo hi", env: {}, timeoutMs: 5000 });
  assert.deepEqual([r.exitCode, r.output], [0, "hi"]);
  assert.ok(calls.length > 5 && calls.every((c) => c.node === "srv_a"), "every Docker question went to that server");
  assert.deepEqual(
    (await fleet.list()).map((x) => [x.agentId, x.state]),
    [[A, "running"]],
  );
  assert.equal((await fleet.health()).ok, true);
  assert.equal(await h.has("trm_1"), true);
});

test("room is asked for on the server the workspace is on, and given back there", async () => {
  const node = fakeDocker();
  const log: string[] = [];
  const f = createWorkspaceFleet({
    space: null,
    place: async () => "srv_a",
    node: () =>
      mgr(node, {
        runner: true,
        capacity: {
          claim: async (a) => {
            log.push(`claim ${a}`);
            return { state: "running" };
          },
          release: async (a) => {
            log.push(`release ${a}`);
          },
        },
      }),
  });
  await f.ensure(A);
  await f.sleep(A);
  assert.deepEqual(log, [`claim ${A}`, `release ${A}`]);
});

test("workspacesFor follows the fleet: a machine for this agent now, or the agent's commands go where its turn runs", async () => {
  const f = createWorkspaceFleet({
    space: null,
    node: () => mgr(fakeDocker()),
    place: async (a) => (a === A ? "srv_a" : null),
  });
  bindWorkspaces((id) => f.available(id));
  assert.deepEqual([await workspacesFor(A), await workspacesFor(B)], [true, false]);
  bindWorkspaces(() => Promise.reject(new Error("boom")));
  assert.equal(await workspacesFor(A), false, "a probe that fails is no workspace, not an error");
  bindWorkspaces(false);
  assert.equal(await workspacesFor(A), false);
});

test("status: a manager says asleep, running, waiting (with the line) or none, without waking or making anything; the fleet says which machine", async () => {
  const space = fakeDocker(),
    nodeDk = fakeDocker();
  let full = true;
  const cap: WorkspaceCapacity = {
    claim: async () =>
      full ? { state: "waiting", line: "Waiting for room on the Space server." } : { state: "running" },
    release: async () => undefined,
  };
  const m = createWorkspaceManager({
    api: createDockerApi(space.http),
    http: space.http,
    idleMs: 600_000,
    capacity: cap,
    projectsOf: () => ["prj_a"],
  });
  assert.deepEqual(await m.status(A), { state: "none" });
  await assert.rejects(() => m.ensure(A));
  // the host's line, with what is true for a workspace after it (12 Nov, audit item 9)
  assert.deepEqual(await m.status(A), {
    state: "waiting",
    line: "Waiting for room on the Space server. The workspace starts by itself when there is room.",
  });
  assert.equal(space.boxes.size, 0, "a status read makes nothing");
  full = false;
  await m.ensure(A);
  assert.deepEqual(await m.status(A), { state: "running", projects: ["prj_a"] });
  await m.sleep(A);
  assert.equal((await m.status(A)).state, "asleep");
  assert.equal(space.box(workspaceName(A)).running, false, "a status read does not wake it");
  const f = createWorkspaceFleet({ space: m, node: () => mgr(nodeDk, { runner: true }), place: async () => "srv_a" });
  assert.deepEqual(await f.status(A), { state: "asleep", host: "space", projects: ["prj_a"] });
  assert.deepEqual(await f.status(B), { state: "none" });
  const onlyNode = createWorkspaceFleet({
    space: null,
    node: () => mgr(nodeDk, { runner: true }),
    place: async () => "srv_a",
  });
  await onlyNode.ensure(B);
  assert.deepEqual(await onlyNode.status(B), { state: "running", host: "server", nodeId: "srv_a" });
});

test("review finding 4: a workspace on a joined server gets Vault values only over a private link (TLS, or this machine), as an agent computer's Vault channel does", async () => {
  const { buildWorkspaceFleet } = await import("../impl.ts");
  for (const secure of [false, true]) {
    const dk = fakeDocker();
    const asked: string[] = [];
    // the node's socket: each Docker question is answered by the server's own Docker (here a stand-in)
    const ask = async (_node: string, _kind: string, input: unknown): Promise<unknown> => {
      const q = input as {
        method: string;
        path: string;
        query?: Record<string, string>;
        jsonText?: string;
        bodyB64?: string;
        timeoutMs?: number;
      };
      asked.push(JSON.stringify(q));
      const r = await dk.http({
        method: q.method as "GET",
        path: q.path,
        ...(q.query ? { query: q.query } : {}),
        ...(q.jsonText ? { json: JSON.parse(q.jsonText) } : {}),
        ...(q.bodyB64 ? { body: new Uint8Array(Buffer.from(q.bodyB64, "base64")) } : {}),
      });
      return { status: r.status, bodyB64: Buffer.from(r.body).toString("base64") };
    };
    const fleet = buildWorkspaceFleet({
      image: "vyre/agent-workspace:test",
      nodes: { ask, place: async () => "srv_plain", secure: () => secure },
    });
    const host = createWorkspaceTerminalHost({ manager: fleet });
    await host.open({
      terminalId: "trm_n1",
      target: { host: "agent_computer", agentId: A },
      name: "x",
      cols: 80,
      rows: 24,
      folders: [],
    });
    const run = host.run("trm_n1", { command: "true", env: { K: "sk-live-over-the-link-0123" }, timeoutMs: 2000 });
    if (!secure) {
      await assert.rejects(run, /not private/);
      assert.equal(
        asked.some((x) => x.includes("VYRE_STDIN") || x.includes("sk-live-over-the-link")),
        false,
        "nothing of the values crossed the plain link",
      );
    } else {
      await run.catch(() => undefined);
      assert.equal(
        asked.some((x) => x.includes("VYRE_STDIN")),
        true,
        "over a private link the values go",
      );
    }
    fleet.close();
  }
});

test("the key helper of this server is used for an agent whose workspace is here, and never for one on a server that joined", async () => {
  const here = fakeDocker(),
    there = fakeDocker();
  // the container on its network, as Docker tells it: the gateway the helper listens on, and the only client it serves
  const onNetwork: typeof here.http = async (req) => {
    const r = await here.http(req);
    if (req.method !== "GET" || !/^\/containers\/[^/]+\/json$/.test(req.path) || r.status !== 200) return r;
    const box = JSON.parse(new TextDecoder().decode(r.body)) as object;
    const net = { Networks: { n: { Gateway: "172.30.0.1", IPAddress: "172.30.0.2" } } };
    return { status: 200, body: new TextEncoder().encode(JSON.stringify({ ...box, NetworkSettings: net })) };
  };
  const space = createWorkspaceManager({
    api: createDockerApi(here.http),
    http: onNetwork,
    idleMs: 600_000,
    keyHelper: "/run/vyre-keys/keys.sock",
  });
  await space.ensure(A);
  const fleet = createWorkspaceFleet({
    space,
    node: () => mgr(there, { runner: true }),
    place: async () => "srv_a",
  });
  await mgr(there, { runner: true }).ensure(B);
  const host = createWorkspaceTerminalHost({ manager: fleet });
  for (const [terminalId, agentId] of [
    ["trm_here", A],
    ["trm_there", B],
  ] as const)
    await host.open({
      terminalId,
      target: { host: "agent_computer", agentId },
      name: "x",
      cols: 80,
      rows: 24,
      folders: [],
    });
  assert.deepEqual([await host.canEdge!("trm_here"), await host.canEdge!("trm_there")], [true, false]);
  assert.deepEqual(
    [await fleet.edgeAddress(A), await fleet.edgeClient!(A), await fleet.edgeAddress(B), await fleet.edgeClient!(B)],
    ["172.30.0.1", "172.30.0.2", null, null],
  );
});

test("delete after a restart: a server whose Docker answered before is waited for while it is down; one that never had Docker is not", async () => {
  const sql = new DatabaseSync(":memory:");
  const db = {
    all: (q: string, ...a: unknown[]) => sql.prepare(q).all(...(a as string[])),
    run: (q: string, ...a: unknown[]) => ({ changes: Number(sql.prepare(q).run(...(a as string[])).changes) }),
  };
  const dk = fakeDocker();
  let up = true;
  // what a joined server answers over its socket
  const ask = async (_node: string, _what: string, input: unknown) => {
    if (_node === "srv_bare" || !up) throw new Error("Docker did not answer on that server.");
    const q = input as { method: string; path: string; query?: Record<string, string>; jsonText?: string; bodyB64?: string };
    const r = await dk.http({
      method: q.method,
      path: q.path,
      ...(q.query ? { query: q.query } : {}),
      ...(q.jsonText !== undefined ? { json: JSON.parse(q.jsonText) } : {}),
      ...(q.bodyB64 !== undefined ? { body: Buffer.from(q.bodyB64, "base64") } : {}),
    } as Parameters<typeof dk.http>[0]);
    return { status: r.status, bodyB64: Buffer.from(r.body).toString("base64") };
  };
  const config = (space: boolean) =>
    ({
      idleMs: 600_000,
      nodes: { ask, joined: () => ["srv_a", "srv_bare"], place: async () => (space ? null : "srv_a") },
    }) as unknown as Parameters<typeof buildWorkspaceFleet>[0];
  const start = () => {
    const clock = newUseClock();
    syncUseClock(db, clock);
    return clock;
  };
  const first = buildWorkspaceFleet(config(false), start());
  await first.ensure(A);
  assert.equal(dk.boxes.size, 1);
  // restart, and the server's Docker is stopped: the agent's files are still there
  up = false;
  await assert.rejects(() => buildWorkspaceFleet(config(true), start()).remove(A), "the delete waits for srv_a");
  up = true;
  await buildWorkspaceFleet(config(true), start()).remove(A);
  assert.equal(dk.boxes.size, 0);
});

test("delete: a connected server that never answered for Docker does not block it", async () => {
  const dk = fakeDocker();
  const down = fakeDocker();
  const fleet = createWorkspaceFleet({
    space: mgr(dk),
    node: () => {
      const http: typeof down.http = async () => {
        throw new Error("This server has no Docker.");
      };
      return createWorkspaceManager({ api: createDockerApi(http), http, idleMs: 600_000 });
    },
    place: async () => null,
    joined: () => ["srv_bare"],
    held: new Set<string>(),
  });
  await fleet.ensure(A);
  await fleet.remove(A);
  assert.equal(dk.boxes.size, 0);
});
