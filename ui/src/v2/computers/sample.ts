// Made-up computers for the harness only; a real screen shows the computers that report, or says there are none.
import type { SampleSet } from "../provider/types.ts";
import type { Machine, One, Point } from "./queries.ts";

const END = Date.parse("2026-12-17T09:00:00Z");

const series = (count: number, step: number, base: number, gap: boolean): Point[] =>
  Array.from({ length: count }, (_, i): Point => {
    const t = END - (count - i) * step;
    if (gap && i > count * 0.4 && i < count * 0.5) return { t };
    return { t, cpuPct: Math.max(2, Math.min(100, Math.round(base + base * 0.8 * Math.sin(i / 7)))) };
  });

const one = (base: number, gap: boolean, work: One["work"]): One => ({
  series: { "24h": series(144, 600_000, base, gap), "7d": series(168, 3_600_000, base, gap), "30d": series(180, 14_400_000, base, gap) },
  work,
});

const MACHINES: Machine[] = [
  { machineId: "space", kind: "space", name: "Office server", online: true, restricted: false, os: "linux", load: { cpuPct: 62 } },
  { machineId: "device:dev_mac", kind: "computer", name: "Studio MacBook", online: true, restricted: false, os: "darwin 25", load: { cpuPct: 18 } },
  { machineId: "device:dev_mika", kind: "computer", name: "Mika's laptop", online: false, restricted: true, os: "win32" },
];

const ONES: Record<string, One> = {
  space: one(48, false, [
    { kind: "turn", agentId: "agent_leads", what: "Writing to new leads", minutes: 12 },
    { kind: "automation", what: "Automation Nightly invoices is on", minutes: 90 },
  ]),
  "device:dev_mac": one(20, true, [{ kind: "site", what: "Serving Booking page", minutes: 190 }]),
  "device:dev_mika": one(10, false, []),
};

// the harness's ?view picks a harder case, for the tests
const view = (): string => new URLSearchParams(globalThis.location?.search ?? "").get("view") ?? "";

const many = (): Machine[] =>
  Array.from({ length: 16 }, (_, i): Machine => ({ machineId: `device:dev_${i}`, kind: "computer", name: `Design studio computer number ${i + 1}`, online: true, restricted: false, os: "linux", load: { cpuPct: 10 } }));

const shown = (): Machine[] =>
  view() === "none" ? [] : view() === "many" ? many() : view() === "colleague" ? MACHINES.map((m) => (m.restricted ? { ...m, online: true } : m)) : MACHINES;

export const sample: SampleSet = {
  "session.principals": () => [{ id: "agent_leads", name: "Leads agent", kind: "agent" }],
  "compute.list": shown,
  "compute.one": (input) => {
    const id = (input as { machineId: string }).machineId;
    if (view() === "slow" && id === "space") return new Promise(() => {});
    if (view() === "many") return one(20, false, id === "device:dev_0" ? ONES["space"]!.work : []);
    return ONES[id] ?? null;
  },
  "compute.alerts": () => [],
};
