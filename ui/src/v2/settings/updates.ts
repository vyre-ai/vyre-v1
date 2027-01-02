// Updates for the main computer, on the Computers page: what runs, check, update, go back, and the channel (updates.*, owner and admin).
import type { Dyn } from "./dyn.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { holdsRole } from "./holds-role.ts";
import { refused } from "./refused.ts";

export const mapsUpdates: Maps = {
  get: {
    "settings.update-status": { cap: "updates.status", input: () => ({}) },
    "settings.update-history": { cap: "updates.history", input: () => ({}) },
  },
  act: {
    "settings.update-check": { cap: "updates.check" },
    "settings.update-channel": { cap: "updates.channel_set" },
    "settings.update-apply": { cap: "updates.apply" },
    "settings.update-back": { cap: "updates.rollback" },
  },
};

const CHANNELS: readonly [string, string][] = [["stable", "Stable"], ["beta", "Beta"], ["nightly", "Nightly"]];
const SERVER_SAYS: Record<string, string> = {
  updating: "It is updating and will restart.", done: "It was updated.", current: "It is up to date.",
  "went-back": "The update did not work, so it went back to the version before.", unreachable: "It could not reach the release.",
  failed: "It could not update.", off: "Updates are switched off on it.", custom: "It uses its own download address.",
};
const LAST: Record<string, string> = { ok: "The last update worked.", failed: "The last update failed.", rolled_back: "The last update was undone." };
const RESULT: Record<string, string> = { ok: "worked", failed: "failed", rolled_back: "undone" };

function make(c: Part) {
  let may = false, team = false, status: Dyn = null, history: Dyn[] = [], checked: Dyn = null;
  let sure: { kind: "apply" | "back"; to: string } | null = null, busy = "", note = "";

  async function read(): Promise<void> {
    const [s, h] = await Promise.all([c.ask("settings.update-status"), c.ask("settings.update-history")]);
    status = s;
    history = Array.isArray(h?.updates) ? h.updates : [];
  }

  async function load(): Promise<void> {
    const [who, at] = await Promise.all([c.ask("settings.whoami"), c.ask("settings.space-owner")]);
    may = holdsRole(who?.roles, "owner", "admin");
    // updating and going back need a Team Space; check and channel do not
    team = at?.space?.kind === "team";
    if (may) await read();
    c.redraw();
  }

  /** The machine the server runs on does the updating (a containerised server). */
  const onMachine = () => status?.server !== undefined && !status?.managedElsewhere;

  async function run(label: string, failed: string, job: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = label; note = ""; sure = null; c.redraw();
    try { note = await job(); } catch (e) { note = refused(failed, e); }
    busy = ""; c.redraw();
  }

  const check = () => run("Checking.", "The check did not work.", async () => {
    checked = await c.act("settings.update-check", {});
    return checked?.available ? "" : "No newer version.";
  });

  const channel = (to: string) => run("Saving.", "The channel did not change.", async () => {
    const wait = held(await c.act("settings.update-channel", { channel: to }));
    checked = null;
    await read();
    return wait ?? "Channel saved.";
  });

  const apply = (to: string) => run("Updating. This can take a few minutes.", "The update did not work.", async () => {
    const wait = held(await c.act("settings.update-apply", { to }));
    checked = null;
    await read();
    if (wait) return wait;
    if (onMachine()) return "The main computer was asked to update. This takes a few minutes, and it restarts.";
    return history.some((r) => r.to === to && r.result === "failed") ? "The update did not work. The version before is running again." : `Updated to ${to}.`;
  });

  const back = (to: string) => run("Going back.", "Going back did not work.", async () => {
    const wait = held(await c.act("settings.update-back", { to }));
    checked = null;
    await read();
    return wait ?? `Now on ${to}.`;
  });

  const id = (v: string) => `data-id="${E(v)}"`;

  function confirm(): string {
    if (!sure) return "";
    const from = E(status?.current ?? "this version"), to = E(sure.to);
    const text = sure.kind === "back"
      ? `Switch to ${to}? Data written by the newer version stays. The main computer must still have this version.`
      : onMachine()
        ? `Update from ${from} to ${to}? The main computer backs up, updates and restarts. This takes a few minutes. Connected work may pause.`
        : `Update from ${from} to ${to}? A backup is taken first, and it goes back if the new version fails. Connected work may pause.`;
    return c.L(`${text} ${c.btn(sure.kind === "back" ? "Go back" : "Update", "upd-yes", "", "pri")} ${c.pw("Cancel", "upd-no", "", "q")}`);
  }

  function html(): string {
    if (!may) return "";
    let h = `<p class="vs-sub">Updates</p>`;
    if (!status) return h + c.L(`Could not read the update status. ${c.pw("Try again", "upd-again")}`, "g");
    const outside = status.managedElsewhere === true;
    h += c.L(outside ? `The main computer is updated outside Vyre.${status.current ? ` It runs ${E(status.current)}.` : ""}` : `The main computer runs ${E(status.current ?? "an unknown version")}.`);
    const said = SERVER_SAYS[String(status.server)];
    if (said) h += c.L(said, "g");
    if (!onMachine() && LAST[String(status.lastResult)]) h += c.L(LAST[String(status.lastResult)]!, "g");
    // the machine takes only stable and beta
    const offered = CHANNELS.filter(([k]) => !onMachine() || k !== "nightly");
    h += c.L(`Channel: ${offered.map(([k, name]) => (k === status.channel ? `<b>${name}</b>` : c.pw(name, "upd-channel", id(k)))).join(" · ")}`);
    const next = outside ? "" : String(checked?.available ?? status.available ?? "");
    if (next) {
      h += c.L(`Version ${E(next)} is available.`);
      if (!team) h += c.L("Updating from here needs a Team Space.", "g");
    }
    if (checked?.notes) h += c.L(E(checked.notes), "g");
    if (checked?.supportedApps?.length) h += c.L(`Apps that work with it: ${E(checked.supportedApps.join(", "))}.`, "g");
    if (busy) h += c.L(busy, "g");
    else if (sure) h += confirm();
    else if (!outside) h += c.L(`${c.btn("Check for updates", "upd-check")}${next && team ? ` ${c.btn(`Update to ${E(next)}`, "upd-review", id(next), "pri")}` : ""}`);
    if (note) h += c.L(E(note), "g");
    if (history.length) {
      h += `<p class="vs-sub">Past updates</p>`;
      // going back is done on the machine itself where the machine updates
      const canGoBack = team && !outside && !onMachine() && !busy;
      h += history.map((r) => c.L(`${E(c.fmtAt(r.at))}: ${E(r.from)} to ${E(r.to)}, ${RESULT[String(r.result)] ?? "unknown"}, ${E(r.seconds)} s${canGoBack && r.from !== status.current ? ` ${c.pw(`Go back to ${E(r.from)}`, "upd-back", id(r.from))}` : ""}`)).join("");
    }
    return h;
  }

  function press(name: string, arg: string): void {
    if (busy) return;
    if (name === "again") void load();
    else if (name === "check") void check();
    else if (name === "channel") void channel(arg);
    else if (name === "review") { sure = { kind: "apply", to: arg }; note = ""; c.redraw(); }
    else if (name === "back") { sure = { kind: "back", to: arg }; note = ""; c.redraw(); }
    else if (name === "no") { sure = null; c.redraw(); }
    else if (name === "yes" && sure) void (sure.kind === "apply" ? apply(sure.to) : back(sure.to));
  }

  return { load, html, press, input: () => {} };
}

export const partUpdates: OwnDef = { page: "servers", prefix: "upd", make };
