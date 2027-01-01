// machines (lane l-machines): every machine Vyre runs on, one table for Console > Machines and Settings > This device. The Space server, the servers an admin or a member added, and each member's linked computers
// report every 30 seconds (specs, load, what Vyre runs, what it can run, version, latency); the Space keeps one-minute points for a day and ten-minute points for 30 days.
// DECISION: the report is not a capability. It travels on the socket each machine already holds to the Space, and the host hands it to the module (hostCalls machines.ingest), so no session can post one.
// DECISION: privacy is decided once, in the handlers. On a member's own computer an admin sees its name, whether it is online, its capacity (cores, memory, limits) and Vyre's own work; the member sees everything.
//   A member sees only their own machines; an admin sees every machine.
// DECISION: "room left" is roomLeft in lib/room-left.ts, the number the Machines page shows and the number placement skips a busy machine by.
import { defineManifest, ev, read, t, write } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const kind = t.enm("space", "server", "computer");
const can = t.enm("claude_code", "codex", "docker", "chrome");
const tightest = t.enm("cpu", "memory", "turns", "disk", "offline", "draining", "busy");
const load = t.obj({
  cpuPct: t.num({ minimum: 0, maximum: 100 }),
  memUsedBytes: t.int({ minimum: 0 }),
  diskFreeBytes: t.int({ minimum: 0 }),
  netInBps: t.int({ minimum: 0 }),
  netOutBps: t.int({ minimum: 0 }),
});
const agentComputerRow = t.obj({
  computerId: t.id("cmt"),
  agentId: t.id("agt"),
  state: t.str(),
  tabs: t.int({ minimum: 0 }),
  tabLimit: t.int({ minimum: 0 }),
  caption: t.opt(t.str()),
});
const machineRow = t.obj({
  machineId: t.str({
    examples: ["space", "srv_a1b2c3", "device:dev_a1b2c3"],
    description: '"space", a server id, or "device:<device id>"',
  }),
  kind,
  name: t.str(),
  nickname: t.opt(t.str({ maxLength: 40 })),
  formerly: t.opt(t.arr(t.str())),
  renamable: t.opt(t.bool()),
  ownerId: t.opt(t.id("usr")),
  personal: t.bool({ description: "A person's own linked computer" }),
  mine: t.bool({ description: "Yours: a computer or server you added" }),
  online: t.bool(),
  draining: t.bool(),
  restricted: t.bool({
    description:
      "An admin looking at a member's own computer: only name, online, capacity, limits and Vyre's own work are filled",
  }),
  lastSeenAt: t.opt(t.ts()),
  latencyMs: t.opt(t.int({ minimum: 0 })),
  version: t.opt(t.str()),
  os: t.opt(t.str()),
  arch: t.opt(t.str()),
  diskBytes: t.opt(t.int({ minimum: 0 })),
  gpu: t.opt(t.str()),
  cores: t.opt(t.int({ minimum: 1 })),
  memBytes: t.opt(t.int({ minimum: 0 })),
  load: t.opt(load),
  vyreLoad: t.opt(t.obj({ cpuPct: t.num({ minimum: 0, maximum: 100 }), memBytes: t.int({ minimum: 0 }) })),
  runs: t.obj({
    turns: t.int({ minimum: 0 }),
    agentComputers: t.int({ minimum: 0 }),
    sites: t.int({ minimum: 0 }),
    automations: t.int({ minimum: 0 }),
  }),
  can: t.arr(can),
  limits: t.obj({ maxTurns: t.int({ minimum: 1 }), maxAgentComputers: t.int({ minimum: 0 }) }),
  pinned: t.arr(t.obj({ agentId: t.id("agt") })),
  room: t.obj({ score: t.int({ minimum: 0, maximum: 100 }), tightest }),
  alerts: t.int({ minimum: 0 }),
  agentComputers: t.arr(agentComputerRow),
});
const point = t.obj({
  t: t.ts({ description: "Where the bucket starts" }),
  cpuPct: t.opt(t.num()),
  memPct: t.opt(t.num()),
  diskFreePct: t.opt(t.num()),
  netInBps: t.opt(t.num()),
  netOutBps: t.opt(t.num()),
  vyreCpuPct: t.opt(t.num()),
  vyreMemBytes: t.opt(t.num()),
});
const usedRows = t.arr(t.obj({ agentId: id.agent, minutes: t.int({ minimum: 0 }) }));
const alertRow = t.obj({
  alertId: t.str(),
  machineId: t.str(),
  kind: t.enm("disk_low", "memory_pressure", "offline_pinned", "update_waiting", "backup_failed"),
  severity: t.enm("info", "warn", "bad"),
  title: t.str(),
  detail: t.str(),
  next: t.str(),
});
const V = { level: "view", tool: "engineer" } as const;
// an agent finds and sets a computer when its person asks (ask 100); the handler holds it to that person's own rights
const ASKED = { level: "view", tool: "computer" } as const;

export default defineManifest({
  id: "machines",
  title: "Machines",
  owner: "L2",
  events: [
    ev(
      "machine.changed",
      "A machine was renamed, limited, drained or had an agent pinned or unpinned, or it ran out of room or has room again: placement caches are dropped on this",
      {
        p: { machineId: t.str(), what: t.arr(t.enm("nickname", "limits", "drain", "pins", "full", "room")) },
        subject: ["entity", "/machineId"],
      },
    ),
    ev(
      "machine.alert",
      "A machine needs a look: disk nearly full, memory pressure, offline with pinned work or a failed backup (once while it lasts; the Inbox line)",
      {
        p: {
          alertId: t.str(),
          machineId: t.str(),
          kind: t.enm("disk_low", "memory_pressure", "offline_pinned", "update_waiting", "backup_failed"),
          title: t.str(),
          detail: t.str(),
        },
        subject: ["entity", "/machineId"],
        notify: "machine.alert",
      },
    ),
  ],
  capabilities: [
    read(
      "machines.list",
      "Every computer you may see, by given name: load, what Vyre runs and can run, room left; agent computers under their host. Admins see all, members their own; on a member's computer an admin sees only name, online, capacity and Vyre's work",
      {
        ...ASKED,
        in: {},
        out: {
          machines: t.arr(machineRow),
          summary: t.obj({
            online: t.int({ minimum: 0 }),
            total: t.int({ minimum: 0 }),
            agentComputers: t.int({ minimum: 0 }),
            roomAvg: t.int({ minimum: 0, maximum: 100 }),
          }),
        },
      },
    ),
    read(
      "machines.get",
      "One machine with its series for 1 hour, 24 hours, 7 days and 30 days, its alerts and, for the Space server, the doctor's findings (slow; doctor false skips them). A gap is a bucket with only its time",
      {
        ...V,
        in: { machineId: t.str(), doctor: t.opt(t.bool()) },
        out: {
          machine: machineRow,
          series: t.obj({ "1h": t.arr(point), "24h": t.arr(point), "7d": t.arr(point), "30d": t.arr(point) }),
          alerts: t.arr(alertRow),
          used: t.opt(t.obj({ "24h": usedRows, "7d": usedRows, "30d": usedRows })),
          work: t.arr(
            t.obj({
              kind: t.enm("turn", "site", "automation"),
              agentId: t.opt(id.agent),
              turnId: t.opt(id.turn),
              threadId: t.opt(id.thread),
              title: t.opt(t.str()),
              waiting: t.opt(t.bool()),
              what: t.str(),
              where: t.str(),
              minutes: t.int({ minimum: 0 }),
            }),
          ),
          findings: t.arr(
            t.obj({
              key: t.str(),
              state: t.enm("healthy", "degraded", "down"),
              detail: t.str(),
              next: t.str(),
              fix: t.nullable(t.enm("clear_caches", "stop_idle", "update")),
            }),
          ),
          idleSessions: t.int({
            minimum: 0,
            description:
              "What Stop idle sessions would stop: all of them on the Space server, only the owner's on a member's own computer",
          }),
          privacy: t.enm("full", "vyre_only"),
          lastFix: t.opt(t.obj({ fix: t.str(), at: t.ts(), state: t.enm("done", "failed"), detail: t.str() })),
        },
        errors: ["validation.not_found"],
      },
    ),
    write(
      "machines.set",
      "Name a machine, set the most turns or agent computers it takes at once, drain it (no new work, what runs finishes) or pin an agent to it. A server is an admin's (and its owner's); a person's own computer is theirs, and an admin may only drain it",
      {
        ...ASKED,
        in: {
          machineId: t.str(),
          nickname: t.opt(t.nullable(t.str({ maxLength: 40 }))),
          maxTurns: t.opt(t.int({ minimum: 1, maximum: 64 })),
          maxAgentComputers: t.opt(t.int({ minimum: 0, maximum: 32 })),
          drain: t.opt(t.bool()),
          pinAgent: t.opt(t.obj({ agentId: t.id("agt"), pinned: t.bool() })),
        },
        out: { machine: machineRow },
        emits: ["machine.changed"],
        audit: "always",
        risk: "medium",
        idem: "natural",
        errors: ["validation.not_found", "permission.no_grant", "validation.bad_input"],
      },
    ),
    read(
      "machines.rooms",
      'Room left on the machines you name (ids as machines.list gives them): the number placement skips a busy machine by, and the plain words for why ("4 of 4 turns"). Only machines you may see; used by engine.placement.decide',
      {
        ...V,
        in: { ids: t.arr(t.str(), { maxItems: 64 }), agentId: t.opt(id.agent) },
        out: {
          pinnedTo: t.opt(
            t.str({ description: "The machine this agent is pinned to, when it is one of the ids asked about" }),
          ),
          rooms: t.arr(
            t.obj({
              machineId: t.str(),
              name: t.str(),
              nickname: t.opt(t.str()),
              score: t.int({ minimum: 0, maximum: 100 }),
              why: t.str(),
              turns: t.int({ minimum: 0 }),
              maxTurns: t.int({ minimum: 1 }),
              draining: t.bool(),
              maxAgentComputers: t.opt(
                t.int({
                  minimum: 0,
                  description:
                    "The most agent computers, browser profiles and the like it runs at once: what an admin set, else half its cores (at least one). Read by the computers module before it starts one",
                }),
              ),
            }),
          ),
        },
      },
    ),
    write(
      "machines.fix",
      "Press a Doctor Fix on a machine: clear old caches, stop idle engine sessions, or restart a service. The host runs it; an admin for the Space server and servers, the owner for their own computer. Audited",
      {
        ...V,
        in: {
          machineId: t.str(),
          fix: t.enm("clear_caches", "stop_idle", "restart_service"),
          service: t.opt(t.str({ pattern: "^[a-z][a-z0-9_.-]{0,40}$" })),
        },
        out: { state: t.enm("done", "failed"), detail: t.str() },
        audit: "always",
        risk: "medium",
        errors: ["validation.not_found", "validation.bad_input", "validation.precondition_failed"],
      },
    ),
    read(
      "machines.moves",
      "Recent moves, Space-wide: each turn Automatic sent to another machine because the first in the order had no room, newest first. A member sees their own",
      {
        ...V,
        in: { limit: t.opt(t.int({ minimum: 1, maximum: 200 })) },
        out: {
          moves: t.arr(
            t.obj({
              id: t.int(),
              at: t.ts(),
              turnId: t.nullable(t.str()),
              asker: t.nullable(t.str()),
              agentId: t.nullable(t.str()),
              threadId: t.nullable(t.str()),
              from: t.str(),
              to: t.str(),
              why: t.str(),
            }),
          ),
        },
      },
    ),
    write(
      "machines.move_record",
      "Engine only: keep the line of a turn that Automatic moved off a machine with no room",
      {
        ...V,
        in: {
          turnId: t.opt(t.str()),
          asker: t.opt(t.str()),
          agentId: t.opt(t.str()),
          threadId: t.opt(t.str()),
          from: t.str(),
          to: t.str(),
          why: t.str(),
        },
        out: { ok: t.bool() },
        offline: "online",
        errors: [],
      },
    ),
    write(
      "machines.alerts_notify",
      "Host only: send each new machine alert to the Inbox once while it lasts, and tell the placement caches when a machine ran out of room or has room again",
      {
        ...V,
        in: {},
        out: { sent: t.int() },
        emits: ["machine.alert", "machine.changed"],
      },
    ),
    read(
      "machines.alerts",
      "What needs a look: disk under 10% free, memory pressure, a machine offline with pinned work, an update waiting, a failed backup. Each says what to do",
      {
        ...V,
        in: {},
        out: { alerts: t.arr(alertRow) },
      },
    ),
  ],
});
