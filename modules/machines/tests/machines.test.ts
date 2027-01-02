// Machines: reports in, the rows and series out, the privacy rule, set, alerts, and the points' size.
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import { registry } from "../../../generated/registry.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN,
  DAY,
  GB,
  HOUR,
  ILIAN,
  MAYA,
  MIN,
  T0,
  admin,
  host,
  ilian,
  maya,
  report,
  world,
} from "../fixtures/world.ts";
import { compact } from "../projections.ts";
import { bindMachines } from "../seams.ts";

const SRV = "srv_berlin1";
const ILIAN_MAC = "device:dev_ilianmac";
const MAYA_AIR = "device:dev_mayaair";

function fleet(f: Parameters<typeof world>[0] = {}) {
  const w = world({
    servers: [{ serverId: SRV, name: "Berlin box" }],
    devices: [
      { id: "dev_ilianmac", name: "Ilian's MacBook Pro", person: ILIAN },
      { id: "dev_mayaair", name: "Maya's MacBook Air", person: MAYA },
    ],
    agents: { agt_billing: MAYA, agt_scout: ILIAN },
    ...f,
  });
  w.feed(
    "space",
    "space",
    "Northwind server",
    report({ cpu: 30, mem: 55, cores: 8, can: ["claude_code", "codex", "docker"], turns: 3 }),
  );
  w.feed(
    SRV,
    "server",
    "Berlin box",
    report({ cpu: 46, mem: 66, cores: 4, can: ["claude_code", "docker"], turns: 2 }),
    { ownerId: ILIAN, latencyMs: 34 },
  );
  w.feed(ILIAN_MAC, "computer", "Ilian's MacBook Pro", report({ cpu: 58, mem: 81, turns: 4 }), {
    ownerId: ILIAN,
    latencyMs: 18,
  });
  w.feed(MAYA_AIR, "computer", "Maya's MacBook Air", report({ cpu: 22, mem: 58, turns: 1, vyreCpu: 5 }), {
    ownerId: MAYA,
    latencyMs: 42,
  });
  return w;
}

test("a report makes a row; the host's list shows every machine with its load, what runs and what it can run", async () => {
  const w = fleet();
  const { machines, summary } = await w.call("machines.list", {}, host);
  assert.deepEqual(
    machines.map((m: { machineId: string }) => m.machineId),
    ["space", SRV, ILIAN_MAC, MAYA_AIR],
  );
  const space = machines[0];
  assert.equal(space.kind, "space");
  assert.equal(space.online, true);
  assert.equal(space.cores, 8);
  assert.deepEqual(space.can, ["claude_code", "codex", "docker"]);
  assert.equal(space.load.cpuPct, 30);
  assert.equal(space.runs.turns, 3);
  assert.equal(machines[1].latencyMs, 34);
  assert.equal(machines[1].name, "Berlin box");
  assert.equal(summary.total, 4);
  assert.equal(summary.online, 4);
});

test("a report that is not one is dropped, and a machine id that is not an id is refused", () => {
  const w = world();
  assert.equal(
    w.feed("space", "space", "x", { ...report(), specs: { os: "", arch: "x", cores: 1, memBytes: 1, diskBytes: 1 } }),
    false,
  );
  assert.equal(w.feed("../etc", "server", "x", report()), false);
  assert.equal(
    w.feed("space", "space", "x", {
      ...report(),
      load: { cpuPct: 900, memUsedBytes: 9e30, diskFreeBytes: -5, netInBps: 0, netOutBps: 0 },
    }),
    true,
  );
});

test("a person's computer is listed and opened only by that person, an admin included; the host still sees it", async () => {
  const w = fleet();
  const ids = async (who: typeof admin) =>
    (await w.call("machines.list", {}, who)).machines.map((m: { machineId: string }) => m.machineId);
  assert.deepEqual(await ids(admin), ["space", SRV], "an admin who owns neither computer");
  assert.deepEqual(await ids({ ...admin, id: ILIAN }), ["space", SRV, ILIAN_MAC], "and only their own");
  assert.deepEqual(await ids(maya), [MAYA_AIR]);
  assert.deepEqual(await ids(host), ["space", SRV, ILIAN_MAC, MAYA_AIR]);
  await assert.rejects(w.call("machines.get", { machineId: MAYA_AIR }, admin), /not in this Space/);
  await assert.rejects(w.call("machines.set", { machineId: MAYA_AIR, drain: true }, admin), /not in this Space/);
  await assert.rejects(w.call("machines.fix", { machineId: MAYA_AIR, fix: "clear_caches" }, admin), /not in this Space/);
  assert.equal((await w.rooms(admin))[MAYA_AIR], undefined);
  const own = (await w.call("machines.list", {}, maya)).machines[0];
  assert.equal(own.restricted, false);
  assert.equal(own.load.cpuPct, 22);
  assert.equal(own.os, "macOS 15.1");
  assert.equal(own.diskBytes, 500 * GB);
  const g = await w.call("machines.get", { machineId: MAYA_AIR }, maya);
  assert.equal(g.series["1h"].at(-1).cpuPct, 22);
  assert.equal(g.series["1h"].at(-1).diskFreePct, 60);
});


test("a member sees only their own machines", async () => {
  const w = fleet();
  await assert.rejects(w.call("machines.get", { machineId: SRV }, maya), /not in this Space/);
});

test("a machine that stops reporting is offline after three missed reports, and offline has no room", async () => {
  const w = fleet();
  w.advance(60_000);
  assert.equal((await w.call("machines.list", {}, host)).machines[2].online, true);
  w.advance(40_000);
  const m = (await w.call("machines.list", {}, host)).machines;
  assert.equal(m[1].online, false);
  assert.equal(m[1].room.score, 0);
  assert.equal(m[1].room.tightest, "offline");
  assert.equal(m[0].online, true, "the Space server is always up to answer");
  assert.equal("load" in m[1], false, "an offline machine has no load to show");
});

test("series: 1 hour is 60 one-minute points, 24 hours 144, 7 days 168, 30 days 180; a quiet minute is a gap", async () => {
  const w = world();
  for (let i = 0; i < 120; i++) {
    if (i % 7 !== 3) w.feed("space", "space", "S", report({ cpu: i % 100 }));
    w.advance(MIN);
  }
  const g = await w.call("machines.get", { machineId: "space" });
  assert.equal(g.series["1h"].length, 60);
  assert.equal(g.series["24h"].length, 144);
  assert.equal(g.series["7d"].length, 168);
  assert.equal(g.series["30d"].length, 180);
  const withData = g.series["1h"].filter((p: { cpuPct?: number }) => p.cpuPct !== undefined);
  assert.ok(withData.length > 40 && withData.length < 60, "some minutes are gaps");
  assert.ok(g.series["1h"].some((p: { cpuPct?: number }) => p.cpuPct === undefined));
  assert.equal(g.series["1h"].at(-1).t % MIN, 0);
});

test("two reports in one minute average; the points thin to ten minutes after a day and go after 30 days", async () => {
  const w = world();
  w.feed("space", "space", "S", report({ cpu: 10 }));
  w.advance(30_000);
  w.feed("space", "space", "S", report({ cpu: 30 }));
  assert.equal((await w.call("machines.get", { machineId: "space" })).series["1h"].at(-1).cpuPct, 20);
  w.advance(DAY + HOUR);
  assert.ok(compact(w.ctxFor(host)) >= 1);
  const rows = JSON.parse(JSON.stringify(w.db.all("SELECT res, n, cpu FROM machines_point"))) as Array<{
    res: number;
    n: number;
    cpu: number;
  }>;
  assert.deepEqual(rows, [{ res: 10, n: 2, cpu: 20 }]);
  assert.equal(
    (await w.call("machines.get", { machineId: "space" })).series["30d"].some(
      (p: { cpuPct?: number }) => p.cpuPct === 20,
    ),
    true,
  );
  w.advance(31 * DAY);
  compact(w.ctxFor(host));
  assert.equal(w.db.all("SELECT 1 AS x FROM machines_point").length, 0);
});

test("size budget: a machine reporting every 30 seconds for 30 days keeps under 5700 points and under 700 KB", async () => {
  const { mkdtempSync, rmSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/machines-`);
  try {
    const w = world({}, `${dir}/m.db`, true);
    const ctx = w.ctxFor(host);
    w.sqlite.exec("BEGIN");
    for (let i = 0; i < 30 * 24 * 60; i++) {
      // a report a minute (a 30-second pair shares a minute point, so the rows are the same)
      w.feed(
        "space",
        "space",
        "S",
        report({ cpu: 20 + ((i * 7) % 50), mem: 40 + ((i * 3) % 30), diskFree: 60 - (i % 20) / 10 }),
      );
      w.advance(60_000);
      if (i % 120 === 0) compact(ctx);
    }
    compact(ctx);
    w.sqlite.exec("COMMIT");
    const n = (w.db.all("SELECT COUNT(*) AS n FROM machines_point")[0] as { n: number }).n;
    assert.ok(n <= 1440 + 29 * 144 + 150, `${n} points`);
    w.sqlite.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const bytes = statSync(`${dir}/m.db`).size;
    assert.ok(bytes < 700 * 1024, `${bytes} bytes`);
    w.sqlite.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("machines.set: the owner names and limits their server, an admin cannot touch a member's computer, a member cannot touch another's", async () => {
  const w = fleet();
  const r1 = await w.call(
    "machines.set",
    { machineId: SRV, nickname: "Berlin", maxTurns: 6, maxAgentComputers: 3 },
    { ...ilian },
  );
  assert.equal(r1.machine.name, "Berlin");
  assert.equal(r1.machine.limits.maxTurns, 6);
  assert.equal(r1.machine.limits.maxAgentComputers, 3);
  await assert.rejects(w.call("machines.set", { machineId: MAYA_AIR, nickname: "Hers" }, admin), /not in this Space/);
  await assert.rejects(w.call("machines.set", { machineId: MAYA_AIR, drain: false }, ilian), /not in this Space/);
  await assert.rejects(w.call("machines.set", { machineId: "space", drain: true }, maya), /not in this Space/);
  const ok = await w.call(
    "machines.set",
    { machineId: MAYA_AIR, nickname: "Air", pinAgent: { agentId: "agt_billing", pinned: true } },
    maya,
  );
  assert.equal(ok.machine.nickname, "Air");
  assert.deepEqual(ok.machine.pinned, [{ agentId: "agt_billing" }]);
  assert.ok(w.state.events.some((e) => e.name === "machine.changed" && e.subject === MAYA_AIR));
  await w.call(
    "machines.set",
    { machineId: MAYA_AIR, nickname: null, pinAgent: { agentId: "agt_billing", pinned: false } },
    maya,
  );
  const back = (await w.call("machines.list", {}, maya)).machines[0];
  assert.equal(back.name, "Maya's MacBook Air");
  assert.deepEqual(back.pinned, []);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "x".repeat(41) }, admin), /40 characters/);
});

test("alerts: disk under 10%, memory pressure with yesterday's number, offline with pinned work, update waiting, backup failed", async () => {
  const w = fleet({ updates: { current: "1.4.1", available: "1.4.2" }, backup: { state: "down" } });
  w.advance(MIN);
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 6, mem: 40 }), { ownerId: ILIAN });
  w.advance(DAY);
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 6, mem: 90, version: "1.4.0" }), { ownerId: ILIAN });
  w.feed("space", "space", "Northwind server", report({ version: "1.4.1" }));
  w.feed(MAYA_AIR, "computer", "Maya's MacBook Air", report({ diskFree: 3, mem: 95 }), { ownerId: MAYA });
  await w.call("machines.set", { machineId: ILIAN_MAC, pinAgent: { agentId: "agt_scout", pinned: true } }, ilian);
  const kinds = (a: Array<{ kind: string; machineId: string }>) => a.map((x) => `${x.kind}:${x.machineId}`).sort();
  const adminAlerts = (await w.call("machines.alerts", {}, admin)).alerts;
  assert.deepEqual(
    kinds(adminAlerts),
    [
      `backup_failed:space`,
      `disk_low:${SRV}`,
      `memory_pressure:${SRV}`,
      `update_waiting:${SRV}`,
      `update_waiting:space`,
    ].sort(),
  );
  const mem = adminAlerts.find((a: { kind: string }) => a.kind === "memory_pressure");
  assert.match(mem.detail, /90% in use, up from 40% yesterday/);
  assert.match(adminAlerts.find((a: { kind: string }) => a.kind === "disk_low").next, /Free disk space/);
  // a person's computer is theirs alone: an admin hears nothing of it, Ilian and Maya do
  assert.deepEqual(kinds((await w.call("machines.alerts", {}, ilian)).alerts).filter((k) => k.endsWith(ILIAN_MAC)), [`offline_pinned:${ILIAN_MAC}`]);
  assert.equal(
    adminAlerts.some((a: { machineId: string }) => a.machineId === MAYA_AIR),
    false,
  );
  const mine = (await w.call("machines.alerts", {}, maya)).alerts;
  assert.deepEqual(kinds(mine), [`disk_low:${MAYA_AIR}`, `memory_pressure:${MAYA_AIR}`]);
});

test("machines.rooms: the score the Machines page shows is the score placement gets, with the words for why", async () => {
  const w = fleet();
  const r = await w.rooms();
  assert.equal(r[ILIAN_MAC]!.score, 0);
  assert.equal(r[ILIAN_MAC]!.why, "4 of 4 turns");
  assert.equal(r["space"]!.score > 0, true);
  const list = (await w.call("machines.list", {}, host)).machines;
  for (const m of list) assert.equal(m.room.score, r[m.machineId]!.score);
  w.bind({ turns: (id) => (id === "space" ? 12 : undefined) });
  assert.equal((await w.rooms())["space"]!.why, "12 of 4 turns");
  w.bind(null);
});

test("a removed server or a signed-out computer leaves the list", async () => {
  const w = fleet();
  w.state.fakes.servers = [];
  w.state.fakes.devices = [
    { id: "dev_ilianmac", name: "x", person: ILIAN, revokedAt: T0 },
    { id: "dev_mayaair", name: "Maya's MacBook Air", person: MAYA },
  ];
  const ids = (await w.call("machines.list", {}, admin)).machines.map((m: { machineId: string }) => m.machineId);
  assert.deepEqual(ids, ["space"]);
  assert.deepEqual(
    (await w.call("machines.list", {}, maya)).machines.map((m: { machineId: string }) => m.machineId),
    [MAYA_AIR],
  );
});

test("agent computers sit under their host", async () => {
  const w = fleet({
    computers: [
      { computerId: "cmt_a1", agentId: "agt_billing", state: "working", tabs: 2, tabLimit: 8 },
      { computerId: "cmt_a3", agentId: "agt_scout", state: "asleep", tabs: 0, tabLimit: 8, nodeId: SRV },
    ],
  });
  const m = (await w.call("machines.list", {}, admin)).machines;
  assert.deepEqual(
    m[0].agentComputers.map((c: { computerId: string }) => c.computerId),
    ["cmt_a1"],
  );
  assert.deepEqual(
    m[1].agentComputers.map((c: { computerId: string }) => c.computerId),
    ["cmt_a3"],
  );
  assert.equal(m[0].runs.agentComputers, 1);
});
void ADMIN;

test("machines.rooms: a person asks for their own machines and the Space's, never another person's", async () => {
  const w = fleet();
  w.feed(MAYA_AIR, "computer", "Maya's MacBook Air", report({ cpu: 99 }), { ownerId: MAYA });
  const mine = await w.rooms(ilian);
  assert.equal(mine[ILIAN_MAC]!.why, "4 of 4 turns");
  assert.equal(mine[MAYA_AIR], undefined, "another member's computer is not one to place on, and not one to ask about");
  assert.equal((await w.rooms(admin))[MAYA_AIR], undefined);
  assert.match((await w.rooms(maya))[MAYA_AIR]!.why, /CPU at 99%/);
});

test("a machine's page: its findings with the Fix to press, the work on it, and nothing of either on another person's computer", async () => {
  const w = fleet({
    updates: { current: "1.4.2" },
    turns: [
      {
        agentId: "agt_scout",
        asker: ILIAN,
        startedAt: T0 - 5 * MIN,
        where: { kind: "computer", name: "Ilian's MacBook Pro", nodeId: ILIAN_MAC },
      },
      {
        agentId: "agt_billing",
        asker: ILIAN,
        startedAt: T0 - 9 * MIN,
        where: { kind: "space", name: "the Space's server" },
      },
      {
        agentId: "agt_helper",
        asker: MAYA,
        startedAt: T0,
        where: { kind: "computer", name: "Maya's MacBook Air", nodeId: MAYA_AIR },
      },
    ],
    sites: [
      { name: "Intake form", live: true },
      { name: "Old demo", live: false },
      { name: "On a computer", live: true, computerId: "cmt_x" },
    ],
    automations: [{ name: "Invoice reminders" }],
  });
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 6, mem: 90, version: "1.4.0" }), { ownerId: ILIAN });
  const box = await w.call("machines.get", { machineId: SRV }, admin);
  const fixOf = (g: { findings: Array<{ key: string; fix: string | null; state: string }> }, key: string) =>
    g.findings.find((f) => f.key === key);
  assert.equal(fixOf(box, "disk")!.fix, "clear_caches");
  assert.equal(fixOf(box, "disk")!.state, "down");
  assert.equal(fixOf(box, "memory")!.fix, "stop_idle");
  assert.equal(fixOf(box, "version")!.fix, "update");
  assert.equal(box.privacy, "full");
  const space = await w.call("machines.get", { machineId: "space" }, admin);
  assert.deepEqual(
    space.work.map((x: { kind: string; what: string; agentId?: string }) => [x.kind, x.agentId ?? x.what]),
    [
      ["turn", "agt_billing"],
      ["site", "Serving Intake form"],
      ["automation", "Automation Invoice reminders is on"],
    ],
    "live turns, live sites on the server (not on an agent computer, not stopped ones) and automations that are on",
  );
  const mac = await w.call("machines.get", { machineId: ILIAN_MAC }, ilian);
  assert.deepEqual(
    mac.work.map((x: { agentId?: string }) => x.agentId),
    ["agt_scout"],
  );
  await assert.rejects(w.call("machines.get", { machineId: MAYA_AIR }, admin), /not in this Space/);
});

test("Fix: the host runs it and the outcome is kept; an admin cannot reach a member's computer; a bad fix, an offline machine and a made-up service are refused", async () => {
  const w = fleet();
  const ran: string[] = [];
  w.bind({
    fix: async (id, fix, service) => {
      ran.push(`${id}:${fix}${service ? `:${service}` : ""}`);
      if (fix === "stop_idle") throw new Error("The engine did not answer.");
      return "Cleared 2 GB of caches and temporary files.";
    },
  });
  const ok = await w.call("machines.fix", { machineId: "space", fix: "clear_caches" }, admin);
  assert.deepEqual(ok, { state: "done", detail: "Cleared 2 GB of caches and temporary files." });
  assert.equal((await w.call("machines.get", { machineId: "space" }, admin)).lastFix.detail, ok.detail);
  const failed = await w.call("machines.fix", { machineId: SRV, fix: "stop_idle" }, admin);
  assert.deepEqual(failed, { state: "failed", detail: "The engine did not answer." });
  await w.call("machines.fix", { machineId: "space", fix: "restart_service", service: "caddy" }, admin);
  assert.deepEqual(ran, ["space:clear_caches", `${SRV}:stop_idle`, "space:restart_service:caddy"]);
  await assert.rejects(w.call("machines.fix", { machineId: MAYA_AIR, fix: "clear_caches" }, admin), /not in this Space/);
  assert.equal((await w.call("machines.fix", { machineId: MAYA_AIR, fix: "clear_caches" }, maya)).state, "done");
  await assert.rejects(
    w.call("machines.fix", { machineId: "space", fix: "restart_service", service: "../etc" }, admin),
    /Name the service/,
  );
  await assert.rejects(w.call("machines.fix", { machineId: "space", fix: "format_disk" }, admin), /not one Vyre knows/);
  await assert.rejects(w.call("machines.fix", { machineId: SRV, fix: "clear_caches" }, maya), /not in this Space/);
  w.advance(5 * MIN);
  await assert.rejects(w.call("machines.fix", { machineId: SRV, fix: "clear_caches" }, admin), /offline/);
  w.bind(null);
});

test("Recent moves: the engine records each move; everyone reads only their own, admins included; a person cannot write one", async () => {
  const w = fleet();
  await w.call(
    "machines.move_record",
    {
      turnId: "trn_1",
      asker: MAYA,
      agentId: "agt_scout",
      from: "Maya's MacBook Air",
      to: "Berlin box",
      why: "it was busy, 4 of 4 turns running",
    },
    host,
  );
  w.advance(MIN);
  await w.call(
    "machines.move_record",
    { asker: ILIAN, from: "Ilian's MacBook Pro", to: "Northwind server", why: "it is draining" },
    host,
  );
  assert.deepEqual(
    (await w.call("machines.moves", {}, admin)).moves.map((m: { from: string; to: string }) => `${m.from} > ${m.to}`),
    [],
    "another person's move is not an admin's to read, whatever the computer is called now",
  );
  assert.deepEqual(
    (await w.call("machines.moves", {}, { ...admin, id: ILIAN })).moves.map((m: { from: string; to: string }) => `${m.from} > ${m.to}`),
    ["Ilian's MacBook Pro > Northwind server"],
  );
  assert.deepEqual(
    (await w.call("machines.moves", {}, maya)).moves.map((m: { from: string }) => m.from),
    ["Maya's MacBook Air"],
  );
  await assert.rejects(w.call("machines.move_record", { from: "x", to: "y", why: "z" }, maya), /Only the engine/);
  for (let i = 0; i < 230; i++) await w.call("machines.move_record", { asker: ADMIN, from: `A${i}`, to: "B", why: "w" }, host);
  assert.equal((await w.call("machines.moves", { limit: 200 }, admin)).moves.length, 200, "kept to the last 200");
});

test("machine.changed: drain, limits, running out of room and having room again, each told once", async () => {
  const w = fleet();
  const told = () =>
    w.state.events
      .filter((e) => e.name === "machine.changed")
      .map((e) => `${e.subject}:${(e.payload.what as string[]).join()}`);
  await w.call("machines.set", { machineId: SRV, nickname: "Berlin" }, admin);
  await w.call("machines.set", { machineId: SRV, drain: true }, admin);
  await w.call("machines.set", { machineId: SRV, drain: true }, admin);
  await w.call("machines.set", { machineId: SRV, maxTurns: 2 }, admin);
  await w.call("machines.set", { machineId: SRV, maxTurns: 2 }, admin);
  assert.deepEqual(
    told().filter((x) => !x.endsWith("nickname")),
    [`${SRV}:drain`, `${SRV}:limits`],
    "only a real change",
  );
  await w.call("machines.set", { machineId: SRV, drain: false }, admin);
  w.state.events.length = 0;
  await w.call("machines.alerts_notify", {}, host);
  await w.call("machines.alerts_notify", {}, host);
  assert.deepEqual(
    told(),
    [`${SRV}:full`, `${ILIAN_MAC}:full`],
    "Berlin box (2 of 2 turns, as limited above) and Ilian's computer (4 of 4) are full: told once",
  );
  w.feed(ILIAN_MAC, "computer", "Ilian's MacBook Pro", report({ cpu: 20, mem: 40, turns: 0 }), { ownerId: ILIAN });
  w.state.events.length = 0;
  await w.call("machines.alerts_notify", {}, host);
  assert.deepEqual(told(), [`${ILIAN_MAC}:room`]);
  await assert.rejects(w.call("machines.alerts_notify", {}, admin), /Only the host/);
});

test("alerts reach the Inbox once while they last, and again after they cleared", async () => {
  const w = fleet({ backup: { state: "down" } });
  const sent = () => w.state.events.filter((e) => e.name === "machine.alert").length;
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 5 }), { ownerId: ILIAN });
  assert.equal((await w.call("machines.alerts_notify", {}, host)).sent, 2, "the disk and the failed backup");
  assert.equal((await w.call("machines.alerts_notify", {}, host)).sent, 0);
  assert.equal(sent(), 2);
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 60 }), { ownerId: ILIAN });
  await w.call("machines.alerts_notify", {}, host);
  w.advance(MIN);
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 5 }), { ownerId: ILIAN });
  assert.equal((await w.call("machines.alerts_notify", {}, host)).sent, 1, "rings again");
});

test("an agent is pinned to one machine at a time, and machines.rooms names the pin among the machines asked about", async () => {
  const w = fleet();
  await w.call("machines.set", { machineId: SRV, pinAgent: { agentId: "agt_scout", pinned: true } }, admin);
  await w.call("machines.set", { machineId: "space", pinAgent: { agentId: "agt_scout", pinned: true } }, admin);
  assert.deepEqual(
    (await w.call("machines.list", {}, admin)).machines
      .map((m: { machineId: string; pinned: unknown[] }) => [m.machineId, m.pinned.length])
      .filter((x: [string, number]) => x[1]),
    [["space", 1]],
  );
  assert.equal(
    (await w.call("machines.rooms", { ids: ["space", SRV], agentId: "agt_scout" }, ilian)).pinnedTo,
    "space",
  );
  assert.equal(
    (await w.call("machines.rooms", { ids: [SRV], agentId: "agt_scout" }, ilian)).pinnedTo,
    undefined,
    "a pin on a machine not asked about is not a pin for this turn",
  );
});

test("the Space server's sites and automations are counted from their modules", async () => {
  const w = fleet({
    sites: [
      { name: "a", live: true },
      { name: "b", live: true, computerId: "cmt_1" },
    ],
    automations: [{ name: "x" }, { name: "y" }],
  });
  const { periodic } = await import("../impl.ts");
  w.bind({ own: async () => ({ name: "Northwind", report: report() }) });
  await periodic["machines.sample"].run(w.ctxFor(host));
  const space = (await w.call("machines.list", {}, admin)).machines[0];
  assert.deepEqual([space.runs.sites, space.runs.automations], [1, 2]);
  w.bind(null);
});

test("machines.sync: the host calls it when a turn starts or ends on a machine, and the machine's filling up or freeing is told at once", async () => {
  const { hostCalls } = await import("../impl.ts");
  const w = fleet();
  let live = 1;
  w.bind({ turns: (id) => (id === ILIAN_MAC ? live : undefined) });
  const sync = async () => {
    await hostCalls["machines.sync"](w.ctxFor(host));
  };
  const told = () =>
    w.state.events
      .filter((e) => e.name === "machine.changed")
      .map((e) => `${e.subject}:${(e.payload.what as string[]).join()}`);
  await sync();
  assert.deepEqual(told(), [`${SRV}:full`], "Berlin box runs 2 of 2 turns already; Ilian's computer, 1 of 4, has room");
  live = 4;
  await sync();
  await sync();
  assert.deepEqual(told(), [`${SRV}:full`, `${ILIAN_MAC}:full`], "the fourth turn started: full, told once");
  live = 3;
  await sync();
  assert.deepEqual(told(), [`${SRV}:full`, `${ILIAN_MAC}:full`, `${ILIAN_MAC}:room`], "one ended: room again");
  w.bind(null);
});

test("stop idle sessions: the Space server's is Space-wide; on a member's own computer only that member's, and the page says how many", async () => {
  const w = fleet();
  const calls: Array<[string, string | undefined]> = [];
  w.bind({
    fix: async (id, _f, _s, person) => {
      calls.push([id, person]);
      return "ok";
    },
    idle: (id, person) => (id === "space" ? 7 : person === MAYA ? 2 : 0),
  });
  await w.call("machines.fix", { machineId: "space", fix: "stop_idle" }, admin);
  await w.call("machines.fix", { machineId: MAYA_AIR, fix: "stop_idle" }, maya);
  await w.call("machines.fix", { machineId: SRV, fix: "stop_idle" }, admin);
  assert.deepEqual(
    calls,
    [
      ["space", undefined],
      [MAYA_AIR, MAYA],
      [SRV, ILIAN],
    ],
    "the Space is asked for everyone's; a computer or a server for its owner's",
  );
  assert.equal((await w.call("machines.get", { machineId: "space" }, admin)).idleSessions, 7);
  assert.equal((await w.call("machines.get", { machineId: MAYA_AIR }, maya)).idleSessions, 2);
  await assert.rejects(w.call("machines.get", { machineId: MAYA_AIR }, admin), /not in this Space/);
  w.bind(null);
});

test("a server the Space approved that has not reported yet is listed offline and opens, so an admin can remove it; a member does not see it", async () => {
  const w = world({
    servers: [
      { serverId: "srv_quiet1", name: "Office Linux box" },
      { serverId: "srv_asking1", name: "Stranger", enrollment: "pending" },
    ],
  });
  w.feed("space", "space", "Northwind server", report({ cpu: 30, mem: 55, cores: 8, can: ["docker"], turns: 0 }));
  const list = await w.call("machines.list", {}, admin);
  const quiet = list.machines.find((m: any) => m.machineId === "srv_quiet1");
  assert.ok(quiet, "listed");
  assert.equal(quiet.online, false);
  assert.equal(
    list.machines.some((m: any) => m.machineId === "srv_asking1"),
    false,
    "a computer still asking to join is not a machine yet",
  );
  const one = await w.call("machines.get", { machineId: "srv_quiet1" }, admin);
  assert.equal(one.machine.name, "Office Linux box");
  const mine = await w.call("machines.list", {}, maya);
  assert.equal(
    mine.machines.some((m: any) => m.machineId === "srv_quiet1"),
    false,
  );
});

test("machines.rooms carries the most agent computers a machine runs, the same number the list shows, and the Space server's reaches a member", async () => {
  const w = fleet();
  const list = (await w.call("machines.list", {}, admin)).machines;
  const asked = await w.call("machines.rooms", { ids: ["space"] }, { ...admin, id: ILIAN });
  const room = asked.rooms.find((x: { machineId: string }) => x.machineId === "space");
  assert.equal(typeof room.maxAgentComputers, "number");
  assert.equal(
    room.maxAgentComputers,
    list.find((m: { machineId: string }) => m.machineId === "space").limits.maxAgentComputers,
  );
});

test("the Space's own server is one machine: its network row (role space, srv_local) is not listed a second time as an added server that was never seen", async () => {
  const w = world({
    servers: [
      { serverId: "srv_local", name: "Northwind server", role: "space" },
      { serverId: "srv_quiet1", name: "Office Linux box" },
    ],
  });
  w.feed("space", "space", "Northwind server", report({ cpu: 30, mem: 55, cores: 8, can: ["docker"], turns: 0 }));
  const list = await w.call("machines.list", {}, admin);
  assert.deepEqual(list.machines.map((m: any) => m.machineId).sort(), ["space", "srv_quiet1"]);
});

test("the doctor is not run for a caller that does not show its findings, and still is for everyone else", async () => {
  const w = fleet();
  let ran = 0;
  bindMachines({ findings: async () => (ran++, [{ key: "web", state: "healthy", detail: "Answers", next: "Nothing to do" }]) });
  try {
    const lean = await w.call("machines.get", { machineId: "space", doctor: false }, admin);
    assert.equal(ran, 0);
    assert.ok(!lean.findings.some((f: { key: string }) => f.key.startsWith("doctor.")));
    const full = await w.call("machines.get", { machineId: "space" }, admin);
    assert.equal(ran, 1);
    assert.ok(full.findings.some((f: { key: string }) => f.key === "doctor.web"));
  } finally {
    bindMachines(null);
  }
});

test("each running answer says which chat it is and whether it waits for a yes; a chat you cannot open stays private", async () => {
  const w = fleet();
  const where = { kind: "space", name: "the server" };
  w.state.fakes.chats = {
    thr_open: { title: "Launch plan", seenBy: [ADMIN] },
    thr_private: { title: "Salary review", seenBy: [MAYA] },
  };
  w.state.fakes.turns = [
    { agentId: "agt_a", asker: MAYA, startedAt: T0 - 3 * MIN, where, threadId: "thr_open" },
    { agentId: "agt_b", asker: MAYA, startedAt: T0 - 5 * MIN, where, threadId: "thr_private", waiting: true },
  ];
  const { work } = await w.call("machines.get", { machineId: "space" }, admin);
  assert.deepEqual(work.filter((x: { kind: string }) => x.kind === "turn"), [
    { kind: "turn", agentId: "agt_a", what: "Working on a turn", where: "In a chat", minutes: 3, turnId: "trn_0", threadId: "thr_open", title: "Launch plan" },
    { kind: "turn", agentId: "agt_b", what: "Waiting for a yes", where: "In a chat", minutes: 5, turnId: "trn_1", waiting: true },
  ]);
  assert.ok(!JSON.stringify(work).includes("Salary"));
});

test("one computer signed in twice is one row with its owner's name; a sign-in that never said which computer it is stays apart", async () => {
  const devices = ["dev_a", "dev_b", "dev_c"].map((id) => ({ id, name: "Vyre desktop", person: MAYA }));
  const w = world({ devices });
  const said = { id: "11111111-2222-3333-4444-555555555555", name: "Maya's MacBook Air" };
  const send = (dev: string, computer?: { id: string; name: string }) =>
    w.feed(`device:${dev}`, "computer", "Vyre desktop", { ...report({}), ...(computer ? { computer } : {}) }, { ownerId: MAYA });
  send("dev_a", said);
  send("dev_c");
  w.advance(HOUR);
  send("dev_b", said);
  const { machines } = await w.call("machines.list", {}, maya);
  assert.deepEqual(
    machines.map((m: { machineId: string; name: string }) => [m.machineId, m.name]).sort(),
    [
      ["device:dev_b", "Maya's MacBook Air"],
      ["device:dev_c", "Vyre desktop"],
    ],
  );
});

test("removing a computer: every sign-in of one card is named, its owner may, and a member's removed sign-in is gone from their own list", async () => {
  const devices = ["dev_a", "dev_b"].map((id) => ({ id, name: "Vyre desktop", person: MAYA }));
  const w = world({ devices });
  const said = { id: "11111111-2222-3333-4444-555555555555", name: "Maya's MacBook Air" };
  for (const dev of ["dev_a", "dev_b"]) {
    w.feed(`device:${dev}`, "computer", "Vyre desktop", { ...report({}), computer: said }, { ownerId: MAYA });
    w.advance(HOUR);
  }
  assert.deepEqual((await w.call("machines.list", {}, admin)).machines.filter((x: { kind: string }) => x.kind === "computer"), []);
  for (const who of [maya]) {
    const [m] = (await w.call("machines.list", {}, who)).machines.filter((x: { kind: string }) => x.kind === "computer");
    assert.deepEqual([...m.signIns].sort(), ["device:dev_a", "device:dev_b"]);
    assert.equal(m.removable, true);
  }
  // devices.mine leaves a removed device out altogether
  devices.splice(0, devices.length);
  assert.deepEqual((await w.call("machines.list", {}, maya)).machines.filter((x: { kind: string }) => x.kind === "computer"), []);
});

test("a rename is the name everywhere the machine is listed, its old names are kept, and only someone who may name it is offered it", async () => {
  const w = fleet();
  const find = async (who: typeof admin) => (await w.call("machines.list", {}, who)).machines.find((m: { machineId: string }) => m.machineId === SRV);
  const was = (await find(admin)).name;
  assert.equal((await find(admin)).renamable, true);
  await w.call("machines.set", { machineId: SRV, nickname: "Office box" }, admin);
  await w.call("machines.set", { machineId: SRV, nickname: "Studio" }, admin);
  const now = await find(admin);
  assert.equal(now.name, "Studio");
  assert.deepEqual(now.formerly, ["Office box", was]);
  assert.equal((await w.call("machines.rooms", { ids: [SRV] }, admin)).rooms[0].nickname, "Studio");
  await w.call("machines.set", { machineId: SRV, nickname: "Office box" }, admin);
  assert.deepEqual((await find(admin)).formerly, ["Studio", was]);
});

test("who used a computer: each agent is counted once a minute where it works, and only who may see the computer is told", async () => {
  const w = fleet();
  w.state.fakes.turns = [
    { agentId: "agent_a", where: { kind: "node", nodeId: ILIAN_MAC } },
    { agentId: "agent_a", where: { kind: "node", nodeId: ILIAN_MAC } },
    { agentId: "agent_b", where: { kind: "space" } },
    { agentId: "agent_c", where: { kind: "space" }, waiting: true },
  ] as never;
  const look = async (machineId: string, who = admin) => (await w.call("machines.get", { machineId, doctor: false }, who)).used;
  await w.call("machines.alerts_notify", {}, host);
  await w.call("machines.alerts_notify", {}, host);
  assert.deepEqual((await look("space"))["24h"], [{ agentId: "agent_b", minutes: 1 }], "one minute though asked twice; a waiting turn is not work");
  w.advance(60_000);
  await w.call("machines.alerts_notify", {}, host);
  assert.deepEqual((await look(ILIAN_MAC, ilian))["7d"], [{ agentId: "agent_a", minutes: 2 }], "two turns of one agent are one minute each minute");
  await assert.rejects(look(ILIAN_MAC), /not in this Space/);
  w.advance(25 * 60 * 60_000);
  assert.deepEqual([(await look("space"))["24h"], (await look("space"))["7d"]], [[], [{ agentId: "agent_b", minutes: 2 }]]);
});

test("machines.set: a member cannot move an agent that is not theirs, or one kept on a computer they cannot change", async () => {
  const w = fleet({ agents: { agt_kim: ILIAN, agt_mira: MAYA } });
  await w.call("machines.set", { machineId: MAYA_AIR, pinAgent: { agentId: "agt_mira", pinned: true } }, maya);
  await assert.rejects(w.call("machines.set", { machineId: SRV, pinAgent: { agentId: "agt_mira", pinned: true } }, ilian), /belongs to/);
  await w.call("machines.set", { machineId: SRV, pinAgent: { agentId: "agt_kim", pinned: true } }, admin);
  await assert.rejects(w.call("machines.set", { machineId: MAYA_AIR, pinAgent: { agentId: "agt_kim", pinned: true } }, maya), /belongs to/);
});

test("machines.set: a name with hidden characters, or one another computer has, is refused; the change says the old and new name", async () => {
  const w = fleet();
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "Office\u202Ebox" }, ilian), /hidden characters/);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "Maya's\u3164Air" }, ilian), /hidden characters/);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "M\u0430ya's MacBook Air" }, ilian), /mixed alphabets/);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "maya's  macbook air" }, ilian), /already has that name/);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "Maya\u2019s MacBook Air" }, ilian), /already has that name/);
  await assert.rejects(w.call("machines.set", { machineId: SRV, nickname: "Space server" }, ilian), /already has that name/);
  await w.call("machines.set", { machineId: SRV, nickname: "Office box" }, ilian);
  const changed = w.state.events.filter((e) => e.name === "machine.changed").at(-1)!;
  assert.doesNotMatch(JSON.stringify(changed.payload), /Berlin box|Office box/, "the event log is read by people who may not see the computer, so it carries no names");
});

test("a computer that never said which it is shows the name it reported, not the app's default; a name a person gave the sign-in still stands", async () => {
  const w = world({
    devices: [
      { id: "dev_old", name: "Vyre desktop", person: MAYA },
      { id: "dev_named", name: "Studio Mac", person: MAYA },
    ],
  });
  w.feed("device:dev_old", "computer", "mac.local", report({}), { ownerId: MAYA });
  w.feed("device:dev_named", "computer", "Mac.lan", report({}), { ownerId: MAYA });
  const { machines } = await w.call("machines.list", {}, maya);
  assert.deepEqual(machines.map((m: { name: string }) => m.name).sort(), ["Studio Mac", "mac.local"]);
});

test("an alert about a person's computer goes to that person; one about a server to the admins", async () => {
  const w = fleet();
  await w.call("machines.set", { machineId: ILIAN_MAC, pinAgent: { agentId: "agt_scout", pinned: true } }, ilian);
  w.advance(5 * MIN);
  w.feed(SRV, "server", "Berlin box", report({ diskFree: 5 }), { ownerId: ILIAN });
  w.state.events.length = 0;
  await w.call("machines.alerts_notify", {}, host);
  const told = w.state.events.filter((e) => e.name === "machine.alert").map((e) => e.payload as { machineId: string; personId?: string });
  assert.deepEqual(
    told.map((p) => [p.machineId, p.personId ?? "admins"]).sort(),
    [[ILIAN_MAC, ILIAN], [SRV, "admins"]],
  );
  // and the record in the event log is theirs alone to read; one about a server stays open as before
  const reads = w.state.events.filter((e) => e.name === "machine.alert").map((e) => [e.payload.machineId, e.opts ?? "open"]);
  assert.deepEqual(reads.sort(), [[ILIAN_MAC, { vis: "private", onBehalf: ILIAN }], [SRV, "open"]]);
  // the owner field has to be declared, or the event is refused
  const schema = registry.events.find((e) => e.name === "machine.alert")!.payload;
  for (const p of told) assert.deepEqual(validate(schema, p, "", registry.$defs), []);
});
