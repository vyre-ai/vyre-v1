// Export everything, on the Storage and backup page of a real company: the owner asks for one zip, waits while it is packed and downloads it.
// Only the owner gets the button. A person who may not read the workspace gets "" and no export part.
import { PART_BYTES } from "../../../../lib/file-limits.ts";
import { fromBase64 } from "../base64.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

interface Ready { fileId: string; name: string; leftOut?: number; filesKept?: number }
type Phase = "idle" | "starting" | "waiting" | "packing" | "ready";

const AGAIN_MS = 3000;
const BIGGEST = 256 * 1024 * 1024;
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
/** A save that is still running is waited for, not reported. */
const saving = (e: unknown): boolean => /still in progress|changed during collection/i.test(`${why(e)} ${why((e as { cause?: unknown } | null)?.cause)}`);

const leftOutLine = (left: number, kept: number): string => {
  const them = left === 1 ? "it" : "them", they = left === 1 ? "it lives" : "they live";
  const head = kept === 0 ? "Every file was left out" : left === 1 ? `${left} file was left out` : `${left} files were left out`;
  return `${head}${kept === 0 ? ":" : " because"} the service ${they} in could not give ${them}. NOT-EXPORTED.txt in the zip names ${them}.`;
};

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeExport(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, nonce, later, gone, host } = c;
  let owner: boolean | null = null, phase: Phase = "idle", runId = "", ready: Ready | null = null, key = "", note = "", turn = 0, fetching = false;

  async function load(): Promise<void> {
    const [who, at] = await Promise.all([ask("settings.whoami"), ask("settings.space-owner")]);
    const me = String(who?.principal?.id ?? ""), of = String(at?.space?.owner ?? "");
    owner = me && of ? me === of : null;
    redraw();
  }

  /** Every wait carries the turn it began in: Cancel moves the turn on, and a late answer is dropped. */
  const stale = (mine: number): boolean => mine !== turn || gone();

  async function start(mine: number): Promise<void> {
    try {
      const out = await act("settings.export-start", { idempotencyKey: (key ||= nonce()) });
      if (stale(mine)) return;
      const waits = held(out);
      if (waits) { phase = "idle"; note = waits; return redraw(); }
      if (!out?.runId) throw new Error("");
      runId = String(out.runId); key = ""; phase = "packing";
      redraw();
      await look(mine);
    } catch (e) {
      if (stale(mine)) return;
      if (saving(e)) { phase = "waiting"; later(() => { if (!stale(mine)) void start(mine); }, AGAIN_MS); }
      else { phase = "idle"; note = `The export did not start. ${why(e)}`.trim(); }
      redraw();
    }
  }

  async function look(mine: number): Promise<void> {
    const at = await ask("settings.export-status", { runId }); // no answer only means it is not ready yet
    if (stale(mine)) return;
    if (at?.fileId) { ready = at as Ready; phase = "ready"; return redraw(); }
    later(() => { if (!stale(mine)) void look(mine); }, AGAIN_MS);
  }

  async function download(of: Ready): Promise<void> {
    if (fetching) return;
    fetching = true; note = ""; redraw();
    const size = (await ask("settings.export-file", { fileId: of.fileId }))?.file?.size;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let got = 0;
    while (typeof size === "number" && size <= BIGGEST && got < size) {
      const piece = await ask("settings.export-bytes", { fileId: of.fileId, offset: got, length: PART_BYTES });
      if (typeof piece?.base64 !== "string" || piece.size !== size) break;
      const bytes = fromBase64(piece.base64);
      if (!bytes.length) break;
      parts.push(bytes);
      got += bytes.length;
    }
    fetching = false;
    const el = host();
    if (typeof size === "number" && size > BIGGEST) note = "This download is too large for the browser.";
    else if (typeof size !== "number" || got !== size || !el) note = "That did not download. Try again.";
    else {
      const url = URL.createObjectURL(new Blob(parts, { type: "application/zip" }));
      const a = el.ownerDocument.createElement("a");
      a.href = url; a.download = of.name;
      el.appendChild(a); a.click(); a.remove();
      later(() => URL.revokeObjectURL(url), 1000);
    }
    redraw();
  }

  /** The export part of the page, or "" when this person may not see it. */
  function html(): string {
    if (owner === null) return "";
    if (!owner) return L("Only the owner can export this workspace.", "g");
    const stop = pw("Cancel", "zip-cancel", "", "q");
    let h = "";
    if (phase === "idle") h = L("One zip with your records, files, memory, automations and settings. Private chats, personal memory and secret values are never in it. It is written in the audit log.", "g") + L(btn("Export everything", "zip-start"));
    else if (phase === "waiting") h = L("A save is taking longer than usual. The export starts when it finishes.") + L(stop);
    else if (phase !== "ready") h = L(phase === "starting" ? "Starting the export." : "Packing the export.") + L(stop);
    else if (ready) {
      h = L(`${E(ready.name)} is ready.`);
      if (ready.leftOut) h += L(leftOutLine(ready.leftOut, ready.filesKept ?? 0));
      h += L(`${btn(fetching ? "Working" : "Download", "zip-get", "", "pri")} ${pw("Done", "zip-done", "", "q")}`);
    }
    return note ? h + L(E(note)) : h;
  }

  /** A press on a thing of this part (data-a starts "zip-", given without it). */
  function press(name: string): void {
    if (name === "start" && owner && phase === "idle") { phase = "starting"; note = ""; redraw(); void start(++turn); }
    else if (name === "cancel" || name === "done") { turn++; phase = "idle"; ready = null; note = ""; redraw(); }
    else if (name === "get" && ready) void download(ready);
  }

  return { load, html, press };
}
