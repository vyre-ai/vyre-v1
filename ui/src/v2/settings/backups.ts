// Backups on the Storage page of a real company: where they go, when the last one was, back up now, check, restore or delete one, encryption, and choose where.
// Restore, delete and turning encryption off are never one press: each says what will happen and waits for a second press on the confirmation.
// A person who may not read the backup setup gets "" and the page has no backups part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

interface Target { kind: "s3" | "drive" | "local"; bucket?: string; region?: string; path?: string; vaultName?: string }
interface Config { target?: Target; schedule: string; enabled: boolean; encrypted: boolean; lastBackupAt?: number }
interface Row { backupId: string; at: number; sizeBytes: number; verified: boolean }
interface Preview { tombstones: number; downtimeSeconds: number }
/** The one confirmation that is open. A restore can be said yes to only once the server has said what it would do. */
type Asking = { what: "off" } | { what: "delete"; id: string } | { what: "restore"; id: string; preview?: Preview; failed?: string };

const KINDS: readonly [Target["kind"], string][] = [["local", "A folder on this server"], ["drive", "A mounted drive"], ["s3", "A bucket"]];
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const size = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** "0 3 * * *" as "03:00"; "" for a schedule that is not once a day. */
const dayTime = (cron: string): string => {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(cron.trim());
  return m ? `${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}` : "";
};

const where = (t: Target): string => {
  const at = t.path ? ` (${t.path})` : "";
  return t.kind === "s3" ? `the bucket ${t.bucket ?? ""}${at}` : t.kind === "drive" ? `a mounted drive${at}` : `a folder on this server${at}`;
};

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeBackups(c: Dyn) {
  const { ask, look, act, redraw, L, pw, btn, inp, nonce, fmtAt } = c;
  let cfg: Config | null = null, rows: Row[] | null = null, read = false;
  const blank = () => ({ kind: "local" as Target["kind"], path: "", bucket: "", region: "", vault: "", time: "03:00", on: true });
  const f = { edit: false, busy: false, note: "", ...blank() };
  let asking: Asking | null = null, turn = 0, encrypt: boolean | null = null, limit = 0, more = false;

  async function load(): Promise<void> {
    const [conf, list, enc] = await Promise.all([ask("settings.backup-config"), ask("settings.backups", limit ? { limit } : undefined), ask("settings.backup-encrypt-now")]);
    cfg = conf && typeof conf.schedule === "string" ? conf : null;
    rows = list?.backups ?? null;
    more = !!list?.next;
    encrypt = enc?.row ? enc.row.value === true : null;
    read = true;
    redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why. */
  async function run(failed: string, done: string, go: () => Promise<void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; redraw();
    try { await go(); f.note = f.note || done; } catch (e) { f.note = `${failed} ${why(e)}`.trim(); }
    f.busy = false;
    await load();
  }

  /** Put a confirmation up or take it down; an answer still on its way for the old one is dropped. */
  function confirm(next: Asking | null): number {
    asking = next; f.note = ""; turn++;
    redraw();
    return turn;
  }

  async function preview(id: string): Promise<void> {
    if (asking?.what === "restore" && asking.id === id && !asking.failed) return;
    const mine = confirm({ what: "restore", id });
    let next: Asking;
    try {
      const p = (await look("settings.backup-preview", { backupId: id })) as Preview | null;
      next = typeof p?.downtimeSeconds === "number" ? { what: "restore", id, preview: p } : { what: "restore", id, failed: "" };
    } catch (e) { next = { what: "restore", id, failed: why(e) }; }
    if (mine !== turn) return;
    asking = next;
    redraw();
  }

  const box = (...lines: string[]): string => `<div class="vs-d">${lines.map((t) => L(t)).join("")}</div>`;

  function question(r: Row): string {
    if (!asking || asking.what === "off" || asking.id !== r.backupId) return "";
    const id = `data-id="${E(r.backupId)}"`, when = E(fmtAt(r.at));
    if (asking.what === "delete") return box(`Delete the backup from ${when}, ${size(r.sizeBytes)}?`, "It is removed from where it is kept. You will not be able to restore it. This can not be undone.", `${btn("Delete this backup", "bk-deletego", id, "pri")} ${pw("Keep it", "bk-no", "", "q")}`);
    const no = pw("Keep things as they are", "bk-no", "", "q"), p = asking.preview;
    if (asking.failed !== undefined) return box(`Could not work out what restoring this would do, so nothing can be restored. Try again. ${E(asking.failed)}`, no);
    if (!p) return box("Checking what restoring this would do.", no);
    return box(`Restore the backup from ${when}?`, "Everything in this workspace goes back to how it was then. Anything added or changed since then is removed.",
      `A fresh backup is made first, so you can come back.${p.tombstones ? " What was erased since then stays erased." : ""}`,
      `The workspace is closed for about ${Number(p.downtimeSeconds)} seconds.`, `${btn("Restore this backup", "bk-restorego", id, "pri")} ${no}`);
  }

  function row(r: Row): string {
    const id = `data-id="${E(r.backupId)}"`;
    return L(`${E(fmtAt(r.at))}, ${size(r.sizeBytes)}. ${r.verified ? "Checked." : pw("Check it", "bk-check", id, "q")} ${pw("Restore", "bk-restore", id, "q")} ${pw("Delete", "bk-delete", id, "q")}`, "g") + question(r);
  }

  function encryption(on: boolean): string {
    if (asking?.what === "off") return box("Turn encryption off for backups made from now on? Anyone who can reach the place they are kept could read those copies. Backups already made stay as they are.", `${btn("Turn it off", "bk-offgo", "", "pri")} ${pw("Keep it on", "bk-no", "", "q")}`);
    return L(pw(on ? "Turn encryption off" : "Turn encryption on", "bk-enc", "", "q"));
  }

  const setEncrypt = (value: boolean): void => void run("Not changed.", "Changed.", async () => {
    f.note = held(await act("settings.backup-encrypt", { key: "backup.encrypt", value })) ?? "";
  });

  /** The second press. Nothing is done unless the confirmation for exactly this is up. */
  function yes(name: string, id: string): void {
    const a = asking;
    if (name === "offgo") { if (a?.what !== "off") return; confirm(null); return setEncrypt(false); }
    if (!a || a.what === "off" || a.id !== id || !rows?.some((r) => r.backupId === id)) return;
    if (name === "deletego" && a.what === "delete") {
      confirm(null);
      void run("The backup was not deleted.", "Backup deleted.", async () => {
        const out = await act("settings.backup-delete", { backupId: id });
        const waits = held(out);
        if (!waits && out?.deleted === false) f.note = "The backup was not deleted.";
        else f.note = waits ?? "";
      });
    } else if (name === "restorego" && a.what === "restore" && a.preview) {
      confirm(null);
      void run("The restore was not started.", "Restore requested. It takes effect when the server restarts.", async () => {
        f.note = held(await act("settings.backup-restore", { backupId: id, confirm: true })) ?? "";
      });
    }
  }

  function form(): string {
    const kinds = KINDS.map(([k, name]) => pw(name, "bk-kind", `data-id="${k}" aria-pressed="${f.kind === k}"`, f.kind === k ? "on" : "q")).join(", ");
    let h = L(`Keep them in: ${kinds}.`);
    if (f.kind === "s3") h += L(`Bucket: ${inp("bkbucket", "company-backups", f.bucket)}`) + L(`Region: ${inp("bkregion", "eu-central-1", f.region)}`) + L(`Its key, by its name in the Vault: ${inp("bkvault", "Backup key", f.vault)}`);
    h += L(`${f.kind === "s3" ? "Folder inside it" : "Folder"}: ${inp("bkpath", "/srv/backups", f.path)}`);
    h += L(`Every day at ${inp("bktime", "03:00", f.time)}`);
    h += L(`Automatic backups: ${pw(f.on ? "On" : "Off", "bk-on", `aria-pressed="${f.on}"`)}`);
    h += L(`${btn("Save", "bk-save", "", "pri")} ${pw("Cancel", "bk-editx", "", "q")}`);
    return `<div class="vs-d">${h}</div>`;
  }

  /** The backups part of the page, or "" when this person may not see it. */
  function html(): string {
    if (!read) return L("Reading the backups.", "g");
    if (!cfg) return "";
    const t = cfg.target, at = dayTime(cfg.schedule);
    let h = "";
    if (!t) h += L("Nothing is backed up yet.") + (f.edit ? "" : L(pw("Choose where", "bk-edit")));
    else {
      const when = !cfg.enabled ? "Automatic backups are off." : at ? "" : "They run on a schedule.";
      h += L(`Backups go to ${E(where(t))}${cfg.enabled && at ? `, every day at ${at}` : ""}. ${when}`);
      h += L(`${cfg.lastBackupAt ? `The last one was ${E(fmtAt(cfg.lastBackupAt))}.` : "None has been made yet."} ${(encrypt ?? cfg.encrypted) ? "They are encrypted." : "They are not encrypted."}`, "g");
      if (!f.edit) h += L(`${btn(f.busy ? "Working" : "Back up now", "bk-run", "", "pri")} ${pw("Change", "bk-edit", "", "q")}`);
    }
    if (encrypt !== null) h += encryption(encrypt);
    if (f.edit) h += form();
    if (f.note) h += L(E(f.note));
    if (!rows) return h + L("The list of backups could not be loaded.", "g");
    h += rows.map(row).join("");
    if (more) h += L(pw("Show older backups", "bk-more", "", "q"));
    return h;
  }

  function edit(): void {
    const t = cfg?.target;
    Object.assign(f, blank(), { edit: true, note: "" });
    if (t) Object.assign(f, { kind: t.kind, path: t.path ?? "", bucket: t.bucket ?? "", region: t.region ?? "", vault: t.vaultName ?? "" });
    if (cfg?.target) Object.assign(f, { time: dayTime(cfg.schedule) || f.time, on: cfg.enabled });
  }

  function save(): void {
    const path = f.path.trim(), bucket = f.bucket.trim(), region = f.region.trim(), vaultName = f.vault.trim();
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(f.time.trim());
    if (f.kind === "s3" && !(bucket && region && vaultName)) f.note = "Fill in the bucket, its region and the name of its key in the Vault.";
    else if (f.kind !== "s3" && !path) f.note = "Give the folder.";
    else if (!m) f.note = "Give the time as hours and minutes, like 03:00.";
    else {
      const target = { kind: f.kind, ...(path ? { path } : {}), ...(f.kind === "s3" ? { bucket, region, vaultName } : {}) };
      // A schedule that is not once a day is kept as it is unless a new time was typed.
      const schedule = cfg?.target && !dayTime(cfg.schedule) && f.time === blank().time ? cfg.schedule : `${Number(m[2])} ${Number(m[1])} * * *`;
      void run("Not saved.", "Saved.", async () => { await act("settings.backup-save", { target, schedule, enabled: f.on }); f.edit = false; });
    }
  }

  /** A press on a thing of this part (data-a starts "bk-", given without it). */
  function press(name: string, id: string): void {
    if (f.busy) return;
    if (name === "restore") void preview(id);
    else if (name === "delete") confirm({ what: "delete", id });
    else if (name === "no") confirm(null);
    else if (name === "enc") { if (encrypt) confirm({ what: "off" }); else if (encrypt === false) setEncrypt(true); }
    else if (name === "offgo" || name === "deletego" || name === "restorego") yes(name, id);
    else if (name === "more") { limit = Math.min(500, (rows?.length ?? 0) + 50); void load(); }
    else if (name === "edit") edit();
    else if (name === "editx") Object.assign(f, { edit: false, note: "" });
    else if (name === "kind") f.kind = KINDS.find(([k]) => k === id)?.[0] ?? f.kind;
    else if (name === "on") f.on = !f.on;
    else if (name === "save") save();
    else if (name === "run") void run("Not backed up.", "Backup started.", async () => { await act("settings.backup-run", { idempotencyKey: nonce() }); });
    else if (name === "check") void run("Not checked.", "It restores cleanly.", async () => { if ((await act("settings.backup-check", { backupId: id }))?.ok !== true) f.note = "This backup did not pass the check."; });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => {
    const to = ({ bkpath: "path", bkbucket: "bucket", bkregion: "region", bkvault: "vault", bktime: "time" } as const)[key as "bkpath"];
    if (to) f[to] = value;
  };

  return { load, html, press, input };
}
