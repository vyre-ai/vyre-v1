// Reads one row page: first from what this device already holds, then from the Space. A refusal takes the saved page off the screen.
import { fromSaved } from "../saved.ts";
import type { SurfaceData } from "../surface.ts";
import { HIDDEN, loadRow, type RowPage } from "./row-load.ts";

export interface RowReader {
  page: RowPage | null;
  /** The one sentence to show about the last read or write; empty when all is well. */
  problem: string;
  /** The row is not there, or may not be seen: trying again will not help. */
  missing: boolean;
  load(): Promise<void>;
}

export function createRowReader(data: SurfaceData, id: string, now: () => number, show: () => void): RowReader {
  const database = id.startsWith("db~");
  let answered = false;
  let asked = false;
  const reader: RowReader = {
    page: null,
    problem: "",
    missing: false,
    async load() {
      if (!asked) {
        asked = true;
        void fromSaved(data, (saved) => loadRow(saved, id, now())).then((page) => {
          if (!page || page.partly || answered || reader.page) return;
          reader.page = page;
          show();
        });
      }
      try {
        reader.page = await loadRow(data, id, now());
        answered = true;
        reader.problem = reader.problem.startsWith("Not sent") ? reader.problem : "";
      } catch (e) {
        answered = true;
        const x = e as { sentence?: string; code?: string };
        // a database's own sentences already say what to do
        reader.missing = !database && HIDDEN.test(x.code ?? "");
        if (reader.missing) reader.page = null;
        if (!reader.page) reader.problem = reader.missing ? "This is not here, or you may not see it." : (x.sentence ?? "This could not be read. Try again in a moment.");
      }
      show();
    },
  };
  return reader;
}
