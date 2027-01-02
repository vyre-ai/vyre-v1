// Made-up computers for the harness only; a real screen shows the computers that report, or says there are none.
import type { SampleSet } from "../provider/types.ts";
import type { Alert, Machine, One, Point, Work, InternetSetting } from "./queries.ts";

const END = Date.parse("2026-12-17T09:00:00Z");
const GB = 2 ** 30;
const DAY = 86_400_000;

const series = (count: number, step: number, base: number, gap: boolean): Point[] =>
  Array.from({ length: count }, (_, i): Point => {
    const t = END - (count - i) * step;
    if (gap && i > count * 0.4 && i < count * 0.5) return { t };
    return { t, cpuPct: Math.max(2, Math.min(100, Math.round(base + base * 0.8 * Math.sin(i / 7)))) };
  });

const one = (base: number, gap: boolean, work: Work[]): One => ({
  series: { "24h": series(144, 600_000, base, gap), "7d": series(168, 3_600_000, base, gap), "30d": series(180, 14_400_000, base, gap) },
  work,
});

const specs = (cores: number, memGb: number, diskGb: number) => ({ cores, memBytes: memGb * GB, diskBytes: diskGb * GB });
const load = (cpuPct: number, memGb: number, freeGb: number) => ({ cpuPct, memUsedBytes: memGb * GB, diskFreeBytes: freeGb * GB });

const MACHINES: Machine[] = [
  { machineId: "space", kind: "space", name: "Office server", renamable: true, online: true, restricted: false, limits: { maxTurns: 4 }, os: "linux", ...specs(8, 16, 160), load: load(62, 9, 94) },
  { machineId: "device:dev_mac", kind: "computer", name: "Studio MacBook", renamable: true, online: true, restricted: false, os: "darwin 25", ...specs(10, 32, 460), load: load(18, 23, 9) },
  { machineId: "device:dev_mika", kind: "computer", name: "Mika's laptop", ownerId: "per_mika", online: true, restricted: true, cores: 8, memBytes: 16 * GB },
  { machineId: "device:dev_old", kind: "computer", name: "Old tablet", renamable: true, online: false, restricted: false, removable: true, lastSeenAt: END - 40 * DAY },
];

const used = (a: number, b: number): NonNullable<One["used"]> => {
  const of = (x: number) => [{ agentId: "agent_leads", minutes: a * x }, { agentId: "agent_books", minutes: b * x }];
  return { "24h": of(1), "7d": of(5), "30d": of(18) };
};

const ONES: Record<string, One> = {
  space: { used: used(190, 25), ...one(48, false, [
    { kind: "turn", agentId: "agent_leads", threadId: "thr_leads", title: "Writing to new leads", what: "Working on a turn", minutes: 12 },
    { kind: "turn", agentId: "agent_books", threadId: "thr_books", title: "October invoices", what: "Working on a turn", minutes: 65, waiting: true },
    { kind: "automation", what: "Automation Nightly invoices is on", minutes: 90 },
  ]) },
  "device:dev_mac": one(20, true, [
    { kind: "turn", agentId: "agent_design", what: "Working on a turn", minutes: 3 },
    { kind: "site", what: "Serving Booking page", minutes: 190 },
  ]),
  "device:dev_mika": one(10, false, []),
  "device:dev_old": one(10, false, []),
};

const ALERTS: Alert[] = [{ machineId: "device:dev_mac", kind: "disk_low", title: "Studio MacBook has 2% disk left", detail: "9 GB of 460 GB free", next: "Free space on it." }];

// the harness's ?view picks a harder case, for the tests
const view = (): string => new URLSearchParams(globalThis.location?.search ?? "").get("view") ?? "";

const many = (): Machine[] =>
  Array.from({ length: 16 }, (_, i): Machine => ({ machineId: `device:dev_${i}`, kind: "computer", name: `Design studio computer number ${i + 1}`, online: true, restricted: false, os: "linux", load: load(10, 4, 100) }));

const shown = (): Machine[] =>
  view() === "none" ? [] : view() === "many" ? many() : view() === "away" ? MACHINES.map((m) => (m.restricted ? { ...m, online: false, lastSeenAt: END - DAY } : m)) : MACHINES;

let internet: InternetSetting = { on: false, canChange: true, hasLogin: false };

export const sample: SampleSet = {
  "compute.internet": () => internet,
  "compute.internet.set": () => (internet = { on: true, canChange: true, hasLogin: true, address: "http://proxy.example.com:8000" }),
  "compute.internet.off": () => (internet = { on: false, canChange: true, hasLogin: false }),
  "compute.internet.test": () => ({ ok: true, outside: "203.0.113.24", line: "It works. Websites see 203.0.113.24." }),
  "session.principals": () => [
    { id: "agent_leads", name: "Leads agent", kind: "agent" },
    { id: "agent_books", name: "Books agent", kind: "agent" },
    { id: "agent_design", name: "Design agent", kind: "agent" },
    { id: "per_mika", name: "Mika", kind: "person" },
  ],
  "compute.list": shown,
  "compute.one": (input) => {
    const id = (input as { machineId: string }).machineId;
    if (view() === "slow" && id === "space") return new Promise(() => {});
    if (view() === "many") return one(20, false, id === "device:dev_0" ? ONES["space"]!.work : []);
    return ONES[id] ?? null;
  },
  "compute.alerts": () => (view() === "" || view() === "refused" ? ALERTS : []),
  "compute.remove": () => ({ ok: true }),
  "compute.rename": (input) => {
    const i = input as { machineId: string; nickname: string };
    const m = MACHINES.find((x) => x.machineId === i.machineId);
    if (m) m.nickname = i.nickname;
    return { ok: true };
  },
  "compute.set": (input) => {
    const i = input as { machineId: string; drain?: boolean; maxTurns?: number };
    const m = MACHINES.find((x) => x.machineId === i.machineId);
    if (m && i.drain !== undefined) m.draining = i.drain;
    if (m && i.maxTurns !== undefined) m.limits = { maxTurns: i.maxTurns };
    return { ok: true };
  },
  "compute.stop": () => (view() === "refused" ? Promise.reject(new Error("Only the person who asked can stop this.")) : { ok: true }),
};
