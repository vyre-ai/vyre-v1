// vyred end to end on the seeded `core` Space: it boots from host/modules.json and the registry, answers example.echo over HTTP and over the live socket with one trace id in the response, the
// event and the log, writes health_probe / health_service / network rows, serves the health_restart and network_command queues, refuses writes when the event log fails verification, and
// runs in the device role with no Space at all. Nothing is mocked inside the daemon; only the machine (Docker, Caddy, disk encryption) is a recorded platform. Its second file, daemon.boot.wiring.test.ts, holds the verification, device-role and second-daemon cases and the P-H_02 wiring; both share daemon-boot-rig.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readLogMeta } from "../src/daemon/sqlite.ts";
import { authorize } from "../../kernel/src/authorize/index.ts";
import { readInfo } from "../src/daemon/config.ts";
import { buildAccess } from "../src/daemon/access.ts";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { DATA_FORMAT, listPreUpgradeCopies, markCleanStop, markDataFormat, readDataFormat } from "../src/daemon/upgrade-backup.ts";
import { boot, one, post, recordingNetwork, seededDirFrom, twice } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);

test("vyred boots on the seeded Space from modules.json, answers example.echo with one trace id, and writes its probe, service and network rows", async () => {
  const dir = seededDir();
  const net = recordingNetwork();
  const d = await boot(dir, { network: net.port });
  try {
    assert.equal(d.space, CORE_SPACE);
    assert.deepEqual(d.roles, ["space"]);
    assert.ok(d.port > 0 && d.url === `http://127.0.0.1:${d.port}`);
    const info = readInfo(d.paths);
    assert.equal(info?.url, d.url);
    assert.equal(info?.pid, process.pid);
    assert.equal(fs.statSync(d.paths.adminToken).mode & 0o777, 0o600, "the admin token is owner-only");

    // the work the start leaves running after it serves (the seeded people's Personal calendars) writes events of its own: the head below is read once it is done
    await d.startupWork();

    // /healthz is public and carries no secret
    const hz = await fetch(`${d.url}/healthz`);
    assert.equal(hz.status, 200);
    const h = (await hz.json()) as {
      ok: boolean;
      version: string;
      roles: string[];
      space: string;
      head: number;
      services: { name: string; state: string }[];
      probes: Record<string, string>;
    };
    assert.equal(h.ok, true);
    assert.equal(h.version, "1.2.3");
    assert.equal(h.space, CORE_SPACE);
    assert.ok(h.head > 10, "the seed's events are in the log");
    assert.deepEqual(h.services.map((s) => [s.name, s.state]).sort(), [
      ["gateway", "healthy"],
      ["scheduler", "healthy"],
      ["sidecar", "healthy"],
    ]);
    assert.ok(!JSON.stringify(h).includes(d.token), "no token in healthz");
    const seedHead = h.head;

    // example.echo through the gateway: authorize (the seeded owner), validate, handler, commit
    const r = await post(d, "/v1/example/echo", { n: 7 });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { data: { n: 7 } });
    const traceId = r.headers.get("x-vyre-trace")!;
    assert.match(traceId, /^[0-9a-f]{32}$/);
    const ev = await d.log!.read({ type: "example.said" });
    assert.equal(ev.length, 1);
    assert.equal(ev[0]?.trace_id, traceId, "the event carries the call's trace id");
    assert.equal(ev[0]?.actor, "usr_olivia", "acting as the Space owner");
    assert.equal(
      ev[0]?.seq,
      seedHead + 1,
      `events after the head /healthz reported: ${(await d.log!.read({}))
        .filter((e) => e.seq > seedHead)
        .map((e) => `${e.seq} ${e.type}`)
        .join(", ")}`,
    );
    const t = d.sink.trace(traceId);
    assert.ok(
      t.spans.some((s) => s.name === "invoke"),
      "and so does its span in logs.db",
    );

    // refused without the token, and for a wrong token; unknown paths are 404s with an error body
    assert.equal((await post(d, "/v1/example/echo", { n: 1 }, null)).status, 401);
    assert.equal((await post(d, "/v1/example/echo", { n: 1 }, "wrong")).status, 401);
    const nope = await post(d, "/v1/nope/nothing", {});
    assert.equal(nope.status, 404);
    assert.equal(((await nope.json()) as { error: { code: string } }).error.code, "validation.unknown_capability");
    const bad = await fetch(`${d.url}/v1/example/echo`, {
      method: "POST",
      headers: { authorization: `Bearer ${d.token}`, "content-type": "application/json" },
      body: "{not json",
    });
    assert.equal(bad.status, 400);

    // probes: the eight host probes and the machine reading, healthy against the recorded machine
    const probeRows = d.db!.all("SELECT name, state FROM health_probe ORDER BY name") as {
      name: string;
      state: string;
    }[];
    assert.ok(
      probeRows.some((p) => p.name === "machine"),
      "the machine reading is written at start (its state follows the real computer, so only its presence is pinned here; machine.probe.test.ts pins the numbers)",
    );
    const probes = Object.fromEntries(probeRows.filter((p) => p.name !== "machine").map((p) => [p.name, p.state]));
    assert.deepEqual(probes, {
      caddy: "healthy",
      disk_encrypted: "healthy",
      disk_space: "healthy",
      docker: "healthy",
      events_db: "healthy",
      index_db: "healthy",
      scheduler: "healthy",
      time_skew: "healthy",
    });
    assert.equal(
      JSON.parse(String(one(d, "SELECT values_json FROM health_probe WHERE name = 'disk_space'")["values_json"]))
        .freeBytes,
      80e9,
    );
    const again = await d.runProbes(["events_db"]);
    assert.equal(again.events_db?.values?.["seq"], seedHead + 1, "the incremental verify walked the new event");

    // services: the supervisor's view is the health_service table
    const svc = Object.fromEntries(
      (
        d.db!.all("SELECT name, state, restarts FROM health_service ORDER BY name") as {
          name: string;
          state: string;
          restarts: number;
        }[]
      ).map((s) => [s.name, [s.state, s.restarts]]),
    );
    assert.deepEqual(svc, { gateway: ["healthy", 0], scheduler: ["healthy", 0], sidecar: ["healthy", 0] });

    // network rows: the address, this server and the direct endpoint
    const cfg = one(d, "SELECT address, mode, public_ingress FROM network_config WHERE id = 1");
    assert.deepEqual([cfg["address"], cfg["mode"], cfg["public_ingress"]], ["space.example.com", "own_domain", 1]);
    assert.equal(one(d, "SELECT state FROM network_server WHERE server_id = 'srv_local'")["state"], "healthy");
    assert.equal(one(d, "SELECT url FROM network_endpoint WHERE kind = 'direct'")["url"], "https://space.example.com");

    // health_restart: restart the sidecar (a real child process) and the gateway (the server we are talking to)
    const oldPid = d.supervisor.status("sidecar")[0]!.startedAt;
    d.db!.run(
      "INSERT INTO health_restart (id, service, by_principal, on_behalf, at, done_at) VALUES ('rst_t1', 'sidecar', 'usr_olivia', NULL, 1, NULL)",
    );
    d.db!.run(
      "INSERT INTO health_restart (id, service, by_principal, on_behalf, at, done_at) VALUES ('rst_t2', 'gateway', 'usr_olivia', NULL, 2, NULL)",
    );
    assert.equal(await d.pollCommands(), 2);
    assert.ok(d.supervisor.status("sidecar")[0]!.startedAt >= oldPid);
    assert.equal(d.supervisor.status("sidecar")[0]?.restarts, 1);
    assert.equal(d.supervisor.status("gateway")[0]?.restarts, 1);
    assert.equal(one(d, "SELECT restarts FROM health_service WHERE name = 'gateway'")["restarts"], 1);
    assert.ok(one(d, "SELECT done_at FROM health_restart WHERE id = 'rst_t2'")["done_at"], "the request is closed");
    const afterRestart = await twice(() => fetch(`${d.url}/healthz`));
    assert.equal(afterRestart.status, 200, "the gateway answers again on the same port");
    assert.equal((await twice(() => post(d, "/v1/example/echo", { n: 2 }))).status, 200);

    // network_command: every kind goes through the port and lands in the state tables
    for (const [kind, target] of [
      ["set_domain", "space.example.com"],
      ["renew", "space.example.com"],
      ["reconnect", "srv_office"],
      ["remove", "srv_old"],
    ] as const) {
      d.db!.run(
        "INSERT INTO network_command (kind, target, by_principal, at, done_at) VALUES (?, ?, 'usr_olivia', 1, NULL)",
        kind,
        target,
      );
    }
    d.db!.run(
      "INSERT INTO network_server (server_id, name, role, state, heartbeat_at) VALUES ('srv_office', 'Office Mac', 'compute', 'down', 1)",
    );
    d.db!.run(
      "INSERT INTO network_server (server_id, name, role, state, heartbeat_at) VALUES ('srv_old', 'Old box', 'compute', 'down', 1)",
    );
    assert.equal(await d.pollCommands(), 4);
    assert.deepEqual(net.calls, [
      "dns space.example.com",
      "apply own_domain space.example.com",
      "renew space.example.com",
      "reconnect srv_office",
      "disconnect srv_old",
    ]);
    assert.equal(one(d, "SELECT ok FROM network_dns WHERE domain = 'space.example.com'")["ok"], 1);
    assert.equal(
      one(d, "SELECT expires_at FROM network_cert WHERE host = 'space.example.com'")["expires_at"],
      1_900_000_000_000,
    );
    assert.equal(one(d, "SELECT state FROM network_server WHERE server_id = 'srv_office'")["state"], "healthy");
    assert.equal(d.db!.all("SELECT 1 FROM network_server WHERE server_id = 'srv_old'").length, 0);
    assert.equal(d.db!.all("SELECT 1 FROM network_command WHERE done_at IS NULL").length, 0);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(readInfo(d.paths), null, "stopping removes the pid and info files");
  await assert.rejects(() => fetch(`${d.url}/healthz`), "and the port is closed");
});

test("boot repairs an imported agent birth without access events and makes the agent authorizable", async () => {
  const agent = "agt_import1";
  const dir = seededDir([
    {
      id: "evt_import_agent",
      type: "agent.created",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "agent",
      entity_id: agent,
      payload: { agentId: agent, name: "Imported", ownerId: "usr_mia", folderId: "fld_root" },
    },
  ]);
  const d = await boot(dir);
  try {
    const events = await d.log!.read({ limit: 5000 });
    assert.deepEqual(
      events.filter((e) => e.entity_id === agent).map((e) => e.type),
      ["agent.created", "resource.created", "principal.created", "principal.role_set"],
    );
    const syncedPrincipal = one(d, "SELECT kind, owner FROM access_principals WHERE id = ?", agent);
    assert.equal(syncedPrincipal["kind"], "agent", "access.sync receives the repaired principal");
    assert.equal(syncedPrincipal["owner"], "usr_mia");
    assert.equal(
      one(d, "SELECT level FROM access_grants WHERE id = ?", `gnt_${agent.slice(4)}space`)["level"],
      "edit",
      "access.sync receives the owner-capped Space grant",
    );
    const access = buildAccess(events);
    assert.equal(
      authorize(access, {
        principal: agent,
        actingFor: "usr_mia",
        action: { perm: null, level: "view" },
        resource: { type: "agent", id: agent },
      }).effect,
      "allow",
    );
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boot fails closed when a reconciliation event id belongs to different data, and no try copies the Space", async () => {
  const agent = "agt_import2";
  const dir = seededDir([
    {
      id: "evt_import_agent_1b",
      type: "agent.created",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "agent",
      entity_id: "agt_import1b",
      payload: { agentId: "agt_import1b", name: "Imported first", ownerId: "usr_mia" },
    },
    {
      id: "evt_import_agent_2",
      type: "agent.created",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "agent",
      entity_id: agent,
      payload: { agentId: agent, name: "Imported", ownerId: "usr_mia" },
    },
    {
      id: `evt_agent_access_principal_created_${agent}`,
      type: "example.said",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "example",
      entity_id: "collision",
      payload: { wrong: true },
    },
  ]);
  try {
    // this release stopped well here before; every failed try writes a little and must not copy the whole Space for it (Larkin, 26 Dec 2026: 3.8 GB for each try, until the disk was full)
    await markDataFormat(dir, Date.now());
    markCleanStop(dir, Date.now());
    const head = Number(readLogMeta(path.join(dir, "events.db"), "head_seq"));
    for (let n = 0; n < 3; n++) await assert.rejects(() => boot(dir), /reconciliation event ID collision/);
    assert.ok(Number(readLogMeta(path.join(dir, "events.db"), "head_seq")) > head, "the failed tries wrote to the log");
    assert.equal(readDataFormat(dir), DATA_FORMAT);
    assert.deepEqual(listPreUpgradeCopies(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a server that already runs on the folder, an older one say, keeps it: the second start copies nothing and leaves vyred.pid alone", async () => {
  const dir = seededDir([]);
  try {
    fs.writeFileSync(path.join(dir, "vyred.json"), JSON.stringify({ pid: process.ppid }));
    fs.writeFileSync(path.join(dir, "vyred.pid"), `${process.ppid}\n`);
    await assert.rejects(() => boot(dir), /already running/);
    assert.deepEqual(listPreUpgradeCopies(dir), []);
    assert.equal(fs.readFileSync(path.join(dir, "vyred.pid"), "utf8"), `${process.ppid}\n`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boot collection sees grant.revoked and does not recreate an imported agent grant", async () => {
  const agent = "agt_import4",
    grant = "gr_import4";
  const dir = seededDir([
    {
      id: "evt_import_agent_4",
      type: "agent.created",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "agent",
      entity_id: agent,
      payload: { agentId: agent, name: "Imported", ownerId: "usr_mia" },
    },
    {
      id: "evt_import_grant_4",
      type: "grant.created",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "grant",
      entity_id: grant,
      payload: {
        id: grant,
        subject_kind: "actor",
        subject_id: agent,
        resource_type: "space",
        resource_id: CORE_SPACE,
        level: "edit",
      },
    },
    {
      id: "evt_import_revoke_4",
      type: "grant.revoked",
      sv: 1,
      trace_id: "c0".repeat(16),
      actor: "svc_import",
      vis: "space",
      entity: "grant",
      entity_id: grant,
      payload: { grantId: grant, subject: { kind: "agent", id: agent }, resource: { type: "space", id: CORE_SPACE } },
    },
  ]);
  const d = await boot(dir);
  try {
    const events = await d.log!.read({ limit: 5000 });
    assert.equal(
      events.some((event) => event.type === "grant.created" && event.entity_id === `gnt_${agent.slice(4)}space`),
      false,
    );
    assert.equal(
      d.db!.all("SELECT 1 FROM access_grants WHERE id IN (?, ?)", grant, `gnt_${agent.slice(4)}space`).length,
      0,
      "access.sync preserves the revocation",
    );
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the live socket answers example.echo on the same server with the same trace id in the response and the log; a sync session hears row batches, never the raw event", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    const head = ((await (await fetch(`${d.url}/healthz`)).json()) as { head: number }).head;
    const ws = new WebSocket(`ws://127.0.0.1:${d.port}/sync/v1/ws?device=dev1`, {
      headers: { authorization: `Bearer ${d.token}` },
    } as never);
    const frames: Record<string, unknown>[] = [];
    const waiting: ((f: Record<string, unknown>) => void)[] = [];
    ws.addEventListener("message", (m) => {
      const f = JSON.parse(String(m.data)) as Record<string, unknown>;
      const w = waiting.shift();
      if (w) w(f);
      else frames.push(f);
    });
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("socket did not open")));
    });
    const next = (): Promise<Record<string, unknown>> =>
      new Promise((resolve, reject) => {
        const q = frames.shift();
        if (q) {
          resolve(q);
          return;
        }
        const timer = setTimeout(() => reject(new Error("no frame")), 3000);
        waiting.push((f) => {
          clearTimeout(timer);
          resolve(f);
        });
      });
    const ofType = async (type: string): Promise<Record<string, unknown>> => {
      for (;;) {
        const f = await next();
        if (f["t"] === type) return f;
      }
    };

    // the Space's sync module serves the socket: hello is the modern { hello } frame and the answer the modern { ok } envelope
    ws.send(
      JSON.stringify({
        t: "hello",
        hello: {
          deviceId: "dev1",
          deviceClass: "desktop",
          appVersion: "1.2.3",
          registryHash: "unknown",
          cursor: head,
          epoch: 0,
          replica: { entities: {} },
        },
      }),
    );
    const hello = (await ofType("hello_ok"))["ok"] as { head: number; mode: string };
    assert.equal(typeof hello.head, "number", "the head is the sync feed's own (rows only), not the event log's");
    assert.equal(hello.mode, "resync", "a build hash the server does not know must resync");
    const tr = `${"a1".repeat(16)}-${"b2".repeat(8)}`;
    ws.send(JSON.stringify({ t: "call", id: 1, cap: "example.echo", input: { n: 9 }, tr }));
    const res = await ofType("res");
    assert.equal(res["ok"], true);
    assert.deepEqual((res["data"] as { output: unknown }).output, { n: 9 });
    assert.equal(String(res["tr"]).slice(0, 32), "a1".repeat(16), "the response is in the caller's trace");
    assert.ok(
      !frames.some((f) => f["t"] === "ev"),
      "the raw example.said event is not a row, so a sync session is sent no ev frame for it",
    );
    assert.equal(
      d.sink.trace("a1".repeat(16)).logs.some((l) => l.msg === "ws.call"),
      true,
      "and the log has the call",
    );
    ws.close();

    // a socket without a token or a ticket is refused
    const closed = new WebSocket(`ws://127.0.0.1:${d.port}/sync/v1/ws?ticket=nope&device=dev2`);
    await new Promise<void>((resolve) => {
      closed.addEventListener("error", () => resolve());
      closed.addEventListener("close", () => resolve());
    });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
