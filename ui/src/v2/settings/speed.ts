// Speed in Settings: the usual and slow-end time of each thing the product measures, against its target, over a chosen span,
// and the slowest request behind a measure for someone who may read the server logs.
import { clockIn, dateIn, deviceZone } from "../../../../lib/zones.ts";
import type { LiveMaps } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

export const speedMaps: LiveMaps = {
  get: {
    "settings.speed": { cap: "console.speed" },
    "settings.speed-trace": { cap: "logs.trace" },
  },
};

interface Row { budgetId: string; unit: string; sense: string; p50: number; p95: number; budgetP95: number; worstTraceId?: string; over: boolean }
interface Trace { logs: { at: number; level: string; msg: string }[]; spans: { name: string; durUs: number }[]; events: { at: number; type: string }[] }

// the ids of perf/budgets.json; one that is not here is shown by its id
const NAMES: Record<string, string> = {
  startup: "Opening the app", navigate: "Moving between pages", search: "Search", chat_open: "Opening a chat", send: "Showing a sent message",
  scroll: "Scrolling", space_switch: "Switching Space", edit: "Editing", table100k: "Opening a large table", sync_snapshot: "First sync",
  authz: "Permission check", server_write: "Saving on the server", engine_pool: "Getting an agent ready", stream_render: "Drawing a reply as it arrives",
  layout_shift: "Screen jumping while loading", prefetch: "Pages ready before you open them", connection_count: "Live connections", console_speed: "Loading this speed list",
};
const WINDOWS: readonly [number, string][] = [[15, "Last 15 minutes"], [60, "Last hour"], [1440, "Last day"]];

const amount = (v: number, unit: string): string => (unit === "percent" ? `${v}%` : unit === "ms" ? `${v} ms` : String(v));
const clock = (at: number): string => { const zone = deviceZone(); return `${dateIn(at, zone)}, ${clockIn(at, zone)}`; };

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeSpeed(c: Dyn) {
  const { ask, redraw, L, pw } = c;
  let rows: Row[] | null = null, read = false, barred = false, logs = false;
  let minutes = 60, turn = 0;
  // the request that is open: trace is undefined while it is read, null when it could not be
  let open = "", trace: Trace | null | undefined;

  async function load(): Promise<void> {
    const mine = ++turn;
    const [who, v] = await Promise.all([ask("settings.whoami"), ask("settings.speed", { windowMinutes: minutes })]);
    if (mine !== turn) return;
    rows = v && Array.isArray(v.rows) ? (v.rows as Row[]) : null;
    const may: unknown[] = Array.isArray(who?.permissions) ? who.permissions : [];
    barred = !rows && Array.isArray(who?.permissions) && !may.includes("console.access");
    logs = may.includes("server.logs");
    read = true;
    redraw();
  }

  async function openTrace(id: string): Promise<void> {
    open = id; trace = undefined; redraw();
    const v = await ask("settings.speed-trace", { traceId: id });
    if (open !== id) return;
    trace = v && Array.isArray(v.logs) && Array.isArray(v.spans) && Array.isArray(v.events) ? (v as Trace) : null;
    redraw();
  }

  function reload(): void {
    read = false; open = "";
    redraw();
    void load();
  }

  function request(): string {
    let h: string;
    if (trace === undefined) h = L("Reading the slowest request.", "g");
    else if (trace === null) h = L(`The slowest request could not be loaded. ${pw("Try again", "spd-trace", `data-id="${E(open)}"`)}`);
    else {
      h = trace.logs.map((x) => L(`${clock(x.at)}, ${E(x.level)}: ${E(x.msg)}`)).join("") +
        trace.spans.map((x) => L(`${E(x.name)}: ${(x.durUs / 1000).toFixed(1)} ms`)).join("") +
        trace.events.map((x) => L(`${clock(x.at)}: ${E(x.type)}`)).join("");
      if (!h) h = L("Nothing was recorded for this request.", "g");
    }
    return `<div class="vs-d">${h}${L(pw("Close", "spd-close", "", "q"))}</div>`;
  }

  function measure(r: Row): string {
    const low = r.sense === "min";
    const called = Object.hasOwn(NAMES, r.budgetId) ? NAMES[r.budgetId]! : E(r.budgetId.replaceAll("_", " "));
    const verdict = !r.over ? "within the target" : r.sense === "max" && r.unit === "ms" ? "slower than the target" : "outside the target";
    const target = low ? "at least" : r.sense === "exact" ? "exactly" : "at most";
    const v = (n: number): string => E(amount(n, r.unit));
    let h = L(`${called}: ${verdict}. Usually ${v(r.p50)}, ${low ? "low" : "slow"} end ${v(r.p95)}, target ${target} ${v(r.budgetP95)}.`);
    if (r.worstTraceId && logs) {
      h += L(pw("See the slowest one", "spd-trace", `data-id="${E(r.worstTraceId)}"`, "q"), "g");
      if (open === r.worstTraceId) h += request();
    }
    return h;
  }

  /** The whole part. */
  function html(): string {
    if (barred && read) return L("An owner or admin looks after speed.");
    let h = L(WINDOWS.map(([m, words]) => pw(words, "spd-window", `data-id="${m}" aria-pressed="${m === minutes}"`, m === minutes ? "on" : "q")).join(", ") + ` ${pw("Refresh", "spd-refresh")}`);
    if (!read) return h + L("Reading the speed.", "g");
    if (!rows) return h + L(`Speed could not be loaded. ${pw("Try again", "spd-refresh")}`);
    if (!rows.length) return h + L("No speed samples in this time.", "g");
    h += rows.map(measure).join("");
    if (!logs && rows.some((r) => r.worstTraceId)) h += L("Viewing the slowest requests needs server log access.", "g");
    return h;
  }

  /** A press on a thing of this part (data-a starts "spd-", given without it). */
  function press(what: string, id: string): void {
    if (what === "refresh") reload();
    else if (what === "window" && WINDOWS.some(([m]) => String(m) === id)) { minutes = Number(id); reload(); }
    else if (what === "trace") void openTrace(id);
    else if (what === "close") { open = ""; redraw(); }
  }

  /** This part has nothing to type into. */
  const input = (_key: string, _value: string): void => {};

  return { load, html, press, input };
}
