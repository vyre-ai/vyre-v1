// Looking after a computer from Settings: how it is doing, its name, new work on or off, the two one-press fixes, and how it is updated.
// The calls and the permission rules are the ones the older Machines page uses (machines.list, alerts, get, set, fix). computers.ts draws this under each of its rows.
import type { LiveMaps } from "../provider/types.ts";
import { why } from "../why.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

export const careMaps: LiveMaps = {
  get: {
    "settings.machines": { cap: "machines.list", input: () => ({}) },
    "settings.machine-alerts": { cap: "machines.alerts", input: () => ({}) },
    "settings.machine": { cap: "machines.get" },
  },
  act: {
    "settings.machine-set": { cap: "machines.set" },
    "settings.machine-fix": { cap: "machines.fix" },
  },
};

interface Machine {
  machineId: string; kind: "space" | "server" | "computer"; name: string; nickname?: string; renamable?: boolean;
  mine: boolean; online: boolean; draining: boolean; restricted: boolean; lastSeenAt?: number; version?: string;
  diskBytes?: number; memBytes?: number; load?: { memUsedBytes: number; diskFreeBytes: number };
  runs?: { turns: number; agentComputers: number };
}
interface Alert { machineId: string; kind: string; title: string; detail: string; next: string }
interface Detail { privacy: "full" | "vyre_only"; findings: { state: string; detail: string; next: string }[]; idleSessions?: number; lastFix?: { detail: string } }
/** A row of computers.ts: the network's own id, and whether it is the main computer. */
export interface NetRow { serverId: string; role: "space" | "compute" }

const bytes = (n: number): string => (n >= 1e12 ? `${(n / 1e12).toFixed(1).replace(/\.0$/, "")} TB` : n >= 1e9 ? `${Math.round(n / 1e9)} GB` : `${Math.round(n / 1e6)} MB`);
const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
const ago = (ms: number): string => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? count(min, "minute") : min < 2880 ? count(Math.round(min / 60), "hour") : count(Math.round(min / 1440), "day");
};

/** Where this computer gets a new version from. A server added for extra room has no updater of its own (scripts/install, compute role). */
function updates(m: Machine): string {
  if (m.kind === "space") return "The main computer normally updates itself once a day. It backs up first, and goes back if the new version fails. An owner or admin can also check and update below, under Updates.";
  if (m.kind === "server") return "This server does not update itself. To update it, run the install line on it again. It needs no new code.";
  return m.mine ? "Update it on that computer: open Settings, This computer, and choose Check for updates. It installs only when you say so."
    : "The person who uses this computer updates it, in their own Settings.";
}

function health(m: Machine): string {
  const disk = m.diskBytes ? (m.load && !m.restricted && m.online ? `Disk: ${bytes(m.load.diskFreeBytes)} free of ${bytes(m.diskBytes)}.` : `Disk: ${bytes(m.diskBytes)} in all.`) : "";
  const mem = m.memBytes ? (m.load && !m.restricted && m.online ? `Memory: ${Math.round((m.load.memUsedBytes / m.memBytes) * 100)}% of ${bytes(m.memBytes)} in use.` : `Memory: ${bytes(m.memBytes)} in all.`) : "";
  return [disk, mem].filter(Boolean).join(" ") || "Its disk and memory are not known.";
}

export interface CareDeps {
  ask(q: string, i?: unknown): Promise<Dyn>;
  act(a: string, i: unknown): Promise<Dyn>;
  redraw(): void;
  now(): number;
  L(html: string, cls?: string): string;
  pw(text: string, a: string, attrs?: string, cls?: string): string;
  btn(label: string, a: string, attrs?: string, cls?: string): string;
  inp(k: string, placeholder: string, value: string): string;
}

export function makeComputerCare(c: CareDeps) {
  const { L, pw, btn, inp } = c;
  let machines: Machine[] = [], alerts: Alert[] = [];
  let open = "", detail: Detail | null = null, unread = "", busy = false, note = "";
  // a name as typed, null until a key is pressed: Save never sends back a name nobody changed
  let draft: string | null = null, sure: "" | "idle" | "drain" = "";

  // The old page's rules: an admin is whoever is shown a computer that is not theirs; renaming is what the server says it is.
  const admin = (): boolean => machines.some((m) => !m.mine);
  const canDrain = (m: Machine): boolean => admin() || m.mine;
  const canFix = (m: Machine): boolean => m.mine || (admin() && m.kind !== "computer");
  const find = (s: NetRow): Machine | undefined => machines.find((m) => (s.role === "space" ? m.kind === "space" : m.machineId === s.serverId));

  async function look(): Promise<void> {
    const id = open;
    if (!id) return;
    let got: Detail | null = null, failed = "";
    try {
      got = await c.ask("settings.machine", { machineId: id });
      if (!got || !Array.isArray(got.findings)) failed = "Its health checks could not be read.";
    } catch (e) { failed = why(e, "Its health checks could not be read."); }
    if (id !== open) return;
    detail = failed ? null : got; unread = failed;
    c.redraw();
  }

  async function load(): Promise<void> {
    const [list, said] = await Promise.all([c.ask("settings.machines"), c.ask("settings.machine-alerts")]);
    machines = Array.isArray(list?.machines) ? list.machines : [];
    alerts = Array.isArray(said?.alerts) ? said.alerts : [];
    await look();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; sure = ""; c.redraw();
    try { await go(); await load(); } catch (e) { note = `${failed} ${why(e)}`; }
    busy = false;
    c.redraw();
  }

  function fixes(m: Machine): string {
    if (!canFix(m)) return "";
    if (!m.online) return L("It is offline. Fix it when it is back.", "g");
    const id = `data-id="${E(m.machineId)}"`;
    if (sure === "idle") {
      const n = detail?.idleSessions ?? 0;
      const whose = m.kind === "space" ? " on the main computer, whoever they belong to" : " of yours on this computer";
      return L(n === 0 ? "No idle sessions are open." : `This stops ${count(n, "idle session")}${whose}. Work that is running is not touched.`)
        + L(`${n ? `${btn("Stop them", "sv-care-idlego", id, "pri")} ` : ""}${pw("Cancel", "sv-care-no", "", "q")}`);
    }
    return L(`${pw("Clear old caches", "sv-care-clear", id)} ${pw("Stop idle work", "sv-care-idle", id)}`);
  }

  function work(m: Machine): string {
    if (!canDrain(m)) return "";
    const id = `data-id="${E(m.machineId)}"`;
    if (m.draining) return L(`No new work is sent here. What is running finishes. ${pw("Send new work again", "sv-care-resume", id)}`);
    if (sure === "drain") {
      const t = m.runs?.turns ?? 0, a = m.runs?.agentComputers ?? 0;
      return L(`${[t ? count(t, "turn") : "", a ? count(a, "agent computer") : ""].filter(Boolean).join(" and ")} will keep running until finished. New work goes to another computer with room.`)
        + L(`${btn("Stop new work", "sv-care-draingo", id, "pri")} ${pw("Cancel", "sv-care-no", "", "q")}`);
    }
    return L(pw("Stop sending new work here", "sv-care-drain", id));
  }

  function inside(m: Machine): string {
    let h = m.restricted ? L("This is someone's own computer. Its files and processes stay private to them.", "g") : "";
    h += L(E(health(m)) + (m.version ? ` It runs Vyre ${E(m.version)}.` : ""));
    if (unread) h += L(E(unread), "g");
    else if (!detail) h += L("Checking its health.", "g");
    else if (detail.privacy === "vyre_only") h += L("Health checks of a member's own computer stay on that computer.", "g");
    else {
      const bad = detail.findings.filter((f) => f.state !== "healthy");
      h += bad.map((f) => L(`${E(f.detail)} ${E(f.next)}`)).join("") || L("Its health checks found nothing wrong.", "g");
    }
    if (m.renamable) h += L(`Name shown in Vyre: ${inp("svcnick", m.name, draft ?? m.nickname ?? "")} ${pw("Save name", "sv-care-name", `data-id="${E(m.machineId)}"`)}`);
    h += work(m) + fixes(m);
    const said = note || detail?.lastFix?.detail;
    if (busy) h += L("Working on it.", "g");
    else if (said) h += L(E(said), "g");
    return h + L(E(updates(m)), "g");
  }

  function lines(m: Machine): string {
    let h = alerts.filter((a) => a.machineId === m.machineId)
      // the server's next step for a waiting update names one place for every kind; say the true one
      .map((a) => L(`${E(a.title)}. ${E(/[.!?]$/.test(a.detail) ? a.detail : `${a.detail}.`)} ${E(a.kind === "update_waiting" ? updates(m) : a.next)}`)).join("");
    if (m.draining && open !== m.machineId) h += L("New work is not being sent here.", "g");
    const is = open === m.machineId;
    h += L(pw(is ? "Close" : "Look after it", is ? "sv-care-shut" : "sv-care-open", `data-id="${E(m.machineId)}"`, "q"));
    return is ? `${h}<div class="vs-d">${inside(m)}</div>` : h;
  }

  /** What goes under one row of computers.ts. */
  const under = (s: NetRow): string => { const m = find(s); return m ? lines(m) : ""; };
  /** What to call that row: what Compute Manager calls the same computer. The name it joined with only when Vyre knows nothing else of it. */
  const title = (s: NetRow, name: string): string => { const m = find(s); return m?.nickname || m?.name || name; };

  /** The computers that have no row of their own above (people's own computers, and everything when there are no rows). */
  function rest(shown: NetRow[], heading: string): string {
    const seen = new Set(shown.map((s) => find(s)?.machineId));
    const others = machines.filter((m) => !seen.has(m.machineId));
    if (!others.length) return "";
    return L(heading, "g") + others.map((m) => {
      const what = m.kind === "space" ? ", the main computer" : m.kind === "server" ? ", a server" : m.mine ? ", your computer" : "";
      const state = m.online ? "Online" : m.lastSeenAt ? `Offline. Last seen ${ago(c.now() - m.lastSeenAt)} ago` : "Offline";
      return L(`<b>${E(m.nickname || m.name)}</b>${what}. ${state}.`) + lines(m);
    }).join("");
  }

  const show = (id: string): void => { open = id; detail = null; unread = ""; draft = null; sure = ""; note = ""; };

  /** A press on a thing of this part (data-a starts "sv-care-", given without it). */
  function press(name: string, id: string): void {
    if (name === "open") { show(id); void look(); }
    else if (name === "shut") show("");
    else if (busy) return;
    else if (name === "no") sure = "";
    else {
      const m = machines.find((x) => x.machineId === id);
      if (!m) return;
      const set = (patch: Record<string, unknown>) => async (): Promise<void> => { await c.act("settings.machine-set", { machineId: id, ...patch }); };
      const fix = (what: "clear_caches" | "stop_idle") => async (): Promise<void> => {
        const out = await c.act("settings.machine-fix", { machineId: id, fix: what });
        note = String(out?.detail ?? "");
      };
      if (name === "name" && m.renamable && draft !== null) {
        const nickname = draft.trim() || null;
        void run("The name was not saved.", async () => { await set({ nickname })(); draft = null; });
      } else if (name === "drain" && canDrain(m) && ((m.runs?.turns ?? 0) > 0 || (m.runs?.agentComputers ?? 0) > 0)) sure = "drain";
      else if ((name === "drain" || name === "draingo") && canDrain(m)) void run("New work is still sent there.", set({ drain: true }));
      else if (name === "resume" && canDrain(m)) void run("New work is still stopped.", set({ drain: false }));
      else if (name === "clear" && canFix(m)) void run("The caches were not cleared.", fix("clear_caches"));
      else if (name === "idle" && canFix(m)) { sure = "idle"; note = ""; void look(); }
      else if (name === "idlego" && canFix(m)) void run("Idle work was not stopped.", fix("stop_idle"));
    }
    c.redraw();
  }

  /** Typed into the name field. */
  const input = (key: string, value: string): void => { if (key === "svcnick") draft = value; };

  return { load, under, title, rest, press, input };
}
