// The two jobs on a whole set of rows: put them in a file (records.export), or delete them (records.delete, with Undo by records.restore).
import { E, nf } from "./format.ts";
import { rowId } from "./writes.ts";
import type { Scope } from "./scope.ts";
import type { DRow, Opts, TState } from "./types.ts";

/** records.query gives a table this many rows at most: with fewer loaded, the rows on screen are all there is. */
const LOADED_AT_MOST = 500;
/** How many rows are deleted or brought back side by side. */
const AT_ONCE = 20;
export const JOB_PRESSES = ["export", "bexport", "bdel", "bdelno", "bdelok", "bback", "bfile"];

export function installJobs(Z: Scope): void {
  const V = Z.v;
  const may = (perm: string): boolean => V.ctx.may?.(perm) ?? true;
  const words = (id: string, n: number): string => {
    const t = Z.TABLES[id];
    return `${nf(n)} ${(n === 1 ? t?.one : t?.noun) ?? (n === 1 ? "row" : "rows")}`;
  };
  const why = (e: unknown): string => (e as { sentence?: string } | null)?.sentence ?? "";
  const redraw = (): void => void (!V.dead && Z.g && Z.f.render(Z.g));

  const exportButton = (): string => (may("records.export") ? '<button class="dt-wbtn" data-a="export">Export</button>' : "");

  const jobLine = (s: TState): string => {
    const n = s.note;
    if (!n) return "";
    const more = n.file ? ' <button class="dt-lk" data-a="bfile">Open</button>' : n.back ? ' <button class="dt-lk" data-a="bback">Undo</button>' : n.column ? ' <button class="dt-lk" data-a="colback">Undo</button>' : "";
    return `<p class="dt-saved" role="status"><span>${E(n.text)}</span>${more}</p>`;
  };

  /** What the selection bar offers beside "Tell an agent": nothing a person has no right to. */
  const pickedButtons = (id: string, s: TState): string => {
    const n = s.sel.size;
    if (s.askDel) return `<span class="dt-bq">Delete ${E(words(id, n))}? You can undo it right after.</span><button class="dt-main sm" data-a="bdelok">Delete</button><button class="dt-bc" data-a="bdelno">Cancel</button>`;
    const out = may("records.export") ? '<button class="dt-bc" data-a="bexport">Export</button>' : "";
    const del = may("records.delete") && !Z.TABLES[id]?.detail ? '<button class="dt-bc" data-a="bdel">Delete</button>' : "";
    return out + del;
  };

  const idsOf = async (s: TState, rows: DRow[]): Promise<string[]> =>
    (await Promise.all(rows.map((r) => rowId(r, String(r._i))))).filter((x): x is string => !!x);

  async function exportRows(id: string, s: TState, picked: boolean): Promise<void> {
    const narrowed = picked || !!Z.f.SP(s).f.length || !!s.find.trim();
    const partly = !picked && narrowed && s.rows.length >= LOADED_AT_MOST;
    const rows = picked ? [...s.sel].map((i) => s.rows[i]).filter((r): r is DRow => !!r) : Z.f.view(id, s);
    if (narrowed && !rows.length) return void (s.note = { text: "There is nothing on screen to export." });
    s.note = { text: "Making the file…" };
    redraw();
    const ids = narrowed && !partly ? await idsOf(s, rows) : undefined;
    try {
      const made = (await V.ctx.data.act("data.export", { id, ...(ids ? { rowIds: ids } : {}) })) as { fileId?: string };
      const what = ids ? words(id, ids.length) : `every one of your ${Z.TABLES[id]?.noun ?? "rows"}`;
      s.note = { text: `Saved ${what} as a CSV file in Files.`, ...(made.fileId ? { file: made.fileId } : {}) };
    } catch (e) {
      s.note = { text: `No file was made. ${why(e)}`.trim() };
    }
    redraw();
  }

  /** One call for each row. Gives back the rows the server said yes to, and the first reason for a no. */
  async function each(name: "data.delete-row" | "data.restore-row", id: string, rows: DRow[]): Promise<{ done: DRow[]; why: string }> {
    const done: DRow[] = [];
    let reason = "";
    for (let n = 0; n < rows.length; n += AT_ONCE) {
      await Promise.all(
        rows.slice(n, n + AT_ONCE).map(async (r) => {
          const rid = await rowId(r, String(r._i));
          if (!rid) return void (reason ||= "A row is not saved yet.");
          try {
            await V.ctx.data.act(name, { id, rowId: rid });
            done.push(r);
          } catch (e) {
            reason ||= why(e);
          }
        }),
      );
    }
    return { done, why: reason };
  }

  /** Rows are known by where they stand, so whatever pointed at a place is dropped with the rows that moved. */
  const setRows = (s: TState, rows: DRow[]): void => {
    s.rows = rows.map((r, i) => ((r._i = i), r));
    s.sel.clear();
    s.fresh.clear();
    s.hist = {};
    s.ag = {};
    s.order = [];
    s.cur = s.blk = s.edit = s.open = s.undo = s.fsave = s.fill = null;
  };

  async function deleteRows(id: string, s: TState): Promise<void> {
    const rows = [...s.sel].map((i) => s.rows[i]).filter((r): r is DRow => !!r);
    s.askDel = false;
    s.note = { text: `Deleting ${words(id, rows.length)}…` };
    s.sel.clear();
    redraw();
    const got = await each("data.delete-row", id, rows);
    const gone = new Set(got.done);
    setRows(s, s.rows.filter((r) => !gone.has(r)));
    const failed = rows.length - got.done.length;
    const text = [got.done.length ? `Deleted ${words(id, got.done.length)}.` : "", failed ? `${words(id, failed)} could not be deleted. ${got.why}` : ""].join(" ").trim();
    s.note = { text, ...(got.done.length ? { back: got.done } : {}) };
    redraw();
  }

  async function bringBack(id: string, s: TState, rows: DRow[]): Promise<void> {
    s.note = { text: "Bringing them back…" };
    redraw();
    const got = await each("data.restore-row", id, rows);
    setRows(s, [...s.rows, ...got.done]);
    const left = rows.filter((r) => !got.done.includes(r));
    s.note = left.length
      ? { text: `${words(id, left.length)} did not come back. ${got.why}`.trim(), back: left }
      : { text: `Brought back ${words(id, got.done.length)}.` };
    redraw();
  }

  /** A press on any of these buttons. The caller draws again afterwards. */
  function jobPress(o: Opts, id: string, s: TState, a: string): void {
    if (a === "export" || a === "bexport") void exportRows(id, s, a === "bexport");
    else if (a === "bdel") s.askDel = true;
    else if (a === "bdelno") s.askDel = false;
    else if (a === "bdelok") void deleteRows(id, s);
    else if (a === "bback" && s.note?.back) void bringBack(id, s, s.note.back);
    else if (a === "bfile" && s.note?.file) o.onOpen({ kind: "file", id: s.note.file });
  }

  Object.assign(Z.f, { exportButton, jobLine, pickedButtons, jobPress });
}
