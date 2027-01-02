// Diagnostics on the Computers page: health checks, the services, and a support bundle (health.*). Each is shown only to the roles the server lets use it.
import type { Dyn } from "./dyn.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { holdsRole } from "./holds-role.ts";
import { refused } from "./refused.ts";
import { saveMade } from "./server-download.ts";

export const mapsServerHealth: Maps = {
  get: {
    "settings.health": { cap: "health.status", input: () => ({}) },
    "settings.services": { cap: "health.services", input: () => ({}) },
  },
  act: {
    "settings.health-run": { cap: "health.run" },
    "settings.service-restart": { cap: "health.service_restart" },
    "settings.support-bundle": { cap: "health.support_bundle" },
  },
};

const STATE: Record<string, string> = { healthy: "Working", degraded: "Needs a look", down: "Down" };
const MINUTE = 60, HOUR = 3600, DAY = 86400;
const upFor = (s: number): string =>
  s < HOUR ? `${Math.floor(s / MINUTE)} min` : s < DAY ? `${Math.floor(s / HOUR)} h` : `${Math.floor(s / DAY)} d`;

function make(c: Part) {
  // console.access and server.logs go to owner, admin and developer; server.services only to owner and admin
  let may = false, services = false, status: Dyn = null, list: Dyn[] | null = null;
  let sure = "", busy = "", note = "", fileId = "";

  async function read(): Promise<void> {
    const [s, v] = await Promise.all([c.ask("settings.health"), services ? c.ask("settings.services") : null]);
    status = s;
    list = Array.isArray(v?.services) ? v.services : null;
  }

  async function load(): Promise<void> {
    const roles = (await c.ask("settings.whoami"))?.roles;
    may = holdsRole(roles, "owner", "admin", "developer");
    services = holdsRole(roles, "owner", "admin");
    if (may) await read();
    c.redraw();
  }

  async function run(label: string, failed: string, job: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = label; note = ""; sure = ""; c.redraw();
    try { note = await job(); } catch (e) { note = refused(failed, e); }
    busy = ""; c.redraw();
  }

  const checkAll = () => run("Running the checks.", "The checks did not run.", async () => {
    await c.act("settings.health-run", {});
    await read();
    return "";
  });

  const restart = (service: string) => run("Restarting.", "It did not restart.", async () => {
    const wait = held(await c.act("settings.service-restart", { service }));
    await read();
    return wait ?? `${service} was restarted.`;
  });

  async function download(): Promise<string> {
    return fileId && (await saveMade(c, fileId)) ? "Saved to your downloads." : "That did not download.";
  }

  const bundle = () => run("Making the support bundle.", "The support bundle was not made.", async () => {
    fileId = String((await c.act("settings.support-bundle", { idempotencyKey: c.nonce() }))?.fileId ?? "");
    return download();
  });

  const id = (v: string) => `data-id="${E(v)}"`;

  function html(): string {
    if (!may) return "";
    let h = `<p class="vs-sub">Health</p>`;
    if (!status) h += c.L("Could not read the health checks.", "g");
    else {
      const checks: Dyn[] = status.checks ?? [];
      const wrong = checks.filter((k) => k.state !== "healthy");
      h += c.L(`${STATE[String(status.overall)] ?? "Unknown"}.${checks.length ? ` ${E(checks.length - wrong.length)} of ${E(checks.length)} checks pass.` : ""}`);
      h += wrong.map((k) => c.L(`${E(k.title)}: ${STATE[String(k.state)] ?? "Unknown"}.${k.detail ? ` ${E(k.detail)}` : ""}${k.next ? ` ${E(k.next)}` : ""}`)).join("");
    }
    h += c.L(c.btn("Run all checks", "diag-run"));
    if (services && list) {
      h += `<p class="vs-sub">Services</p>`;
      h += list.map((s) => (sure === s.name
        ? c.L(`Restart ${E(s.name)}? Work it is doing stops for a moment. ${c.btn("Restart", "diag-yes", "", "pri")} ${c.pw("Cancel", "diag-no", "", "q")}`)
        : c.L(`${E(s.name)}: ${STATE[String(s.state)] ?? "Unknown"}, up ${upFor(Number(s.uptimeSeconds))}, restarted ${E(s.restarts)} times ${c.pw("Restart", "diag-restart", id(s.name))}`))).join("");
    }
    h += `<p class="vs-sub">Support bundle</p>`;
    h += c.L("One file with versions, recent requests, health and logs without content, to send to support.", "g");
    h += c.L(c.btn("Make support bundle", "diag-bundle"));
    if (busy) h += c.L(busy, "g");
    if (note) h += c.L(`${E(note)}${fileId ? ` ${c.pw("Download again", "diag-get")}` : ""}`, "g");
    return h;
  }

  function press(name: string, arg: string): void {
    if (busy) return;
    if (name === "run") void checkAll();
    else if (name === "restart") { sure = arg; note = ""; c.redraw(); }
    else if (name === "no") { sure = ""; c.redraw(); }
    else if (name === "yes" && sure) void restart(sure);
    else if (name === "bundle") void bundle();
    else if (name === "get") void run("Downloading.", "That did not download.", download);
  }

  return { load, html, press, input: () => {} };
}

export const partServerHealth: OwnDef = { page: "servers", prefix: "diag", make };
