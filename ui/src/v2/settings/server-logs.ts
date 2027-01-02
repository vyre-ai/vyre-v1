// Server logs on the Computers page: search by level, action and error id, follow one request, and save a search as a file (logs.*, owner, admin and developer).
import type { Dyn } from "./dyn.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";
import { holdsRole } from "./holds-role.ts";
import { refused } from "./refused.ts";
import { saveMade } from "./server-download.ts";

export const mapsServerLogs: Maps = {
  act: {
    "settings.log-search": { cap: "logs.query" },
    "settings.log-trace": { cap: "logs.trace" },
    "settings.log-export": { cap: "logs.export" },
  },
};

const LEVELS: readonly [string, string][] = [["", "Everything"], ["warn", "Warnings and errors"], ["error", "Errors"]];
const TRACE_ID = /^[0-9a-f]{32}$/i;

function make(c: Part) {
  let may = false, open = false, level = "", cap = "", traceId = "", busy = false, note = "", fileId = "";
  let found: Dyn = null, trace: Dyn = null, cursor = "";

  async function load(): Promise<void> {
    may = holdsRole((await c.ask("settings.whoami"))?.roles, "owner", "admin", "developer");
    c.redraw();
  }

  const filter = () => ({
    ...(level ? { level } : {}),
    ...(cap.trim() ? { cap: cap.trim() } : {}),
    ...(traceId.trim() ? { traceId: traceId.trim() } : {}),
  });

  /** False when the error id typed is not one the server can look up. */
  function idReads(): boolean {
    const t = traceId.trim();
    if (!t || TRACE_ID.test(t)) return true;
    note = "An error id is 32 letters and numbers.";
    c.redraw();
    return false;
  }

  async function run(failed: string, job: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; c.redraw();
    try { await job(); } catch (e) { note = refused(failed, e); }
    busy = false; c.redraw();
  }

  // reading the log is itself written down, so nothing is read until it is asked for
  const search = (from: string) => run("The logs could not be read.", async () => {
    found = await c.act("settings.log-search", { ...filter(), ...(from ? { cursor: from } : {}) });
    cursor = from;
    trace = null;
    open = true;
  });

  const follow = (of: string) => run("That request could not be read.", async () => {
    trace = { id: of, ...(await c.act("settings.log-trace", { traceId: of })) };
  });

  const save = () => run("The logs could not be saved.", async () => {
    fileId = String((await c.act("settings.log-export", filter()))?.fileId ?? "");
    await download();
  });

  async function download(): Promise<void> {
    note = fileId && (await saveMade(c, fileId)) ? "Saved to your downloads." : "That did not download.";
  }

  const id = (v: string) => `data-id="${E(v)}"`;
  const line = (r: Dyn) => c.L(`${E(c.fmtAt(r.at))} · ${E(r.level)}${r.cap ? ` · ${E(r.cap)}` : ""} · ${E(r.msg)}${r.traceId && !trace ? ` ${c.pw("Follow", "slog-trace", id(r.traceId))}` : ""}`);

  function traceHtml(): string {
    let h = c.L(`Request ${E(trace.id)} ${c.pw("Back to the list", "slog-list")}`);
    const steps: Dyn[] = trace.spans ?? [], events: Dyn[] = trace.events ?? [], logs: Dyn[] = trace.logs ?? [];
    h += steps.map((s) => c.L(`Step ${E(s.name)} took ${E(Math.round(Number(s.durUs) / 1000))} ms`, "g")).join("");
    h += events.map((e) => c.L(`${E(c.fmtAt(e.at))} · ${E(e.type)}`, "g")).join("");
    h += logs.map(line).join("");
    return steps.length + events.length + logs.length ? h : h + c.L("Nothing was found for that id.", "g");
  }

  function html(): string {
    if (!may) return "";
    let h = `<p class="vs-sub">Server logs</p>`;
    h += c.L(LEVELS.map(([k, name]) => (k === level ? `<b>${name}</b>` : c.pw(name, "slog-level", id(k)))).join(" · "));
    h += c.L(`${c.inp("slog-cap", "Action, for example files.read", cap)} ${c.inp("slog-id", "Error id", traceId)}`);
    h += c.L(`${c.btn(busy ? "Working" : "Show logs", "slog-search", "", "pri")} ${c.btn("Save as a file", "slog-save")}`);
    if (note) h += c.L(`${E(note)}${fileId && !busy ? ` ${c.pw("Download again", "slog-get")}` : ""}`, "g");
    if (!open) return h;
    if (trace) return h + traceHtml();
    const rows: Dyn[] = found?.rows ?? [];
    h += rows.length ? rows.map(line).join("") : c.L("No log lines match.", "g");
    const more = [
      found?.next ? c.pw("Older", "slog-older", id(String(found.next))) : "",
      cursor ? c.pw("Newest", "slog-search") : "",
    ].filter(Boolean).join(" ");
    return more ? h + c.L(more) : h;
  }

  function press(name: string, arg: string): void {
    if (busy) return;
    if (name === "level") { level = arg; c.redraw(); }
    else if (name === "search") { if (idReads()) void search(""); }
    else if (name === "older") void search(arg);
    else if (name === "trace") void follow(arg);
    else if (name === "list") { trace = null; c.redraw(); }
    else if (name === "save") { if (idReads()) void save(); }
    else if (name === "get") void run("That did not download.", download);
  }

  function input(key: string, value: string): void {
    if (key === "cap") cap = value;
    else if (key === "id") traceId = value;
  }

  return { load, html, press, input };
}

export const partServerLogs: OwnDef = { page: "servers", prefix: "slog", make };
