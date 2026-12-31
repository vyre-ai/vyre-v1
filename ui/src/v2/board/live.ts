// The live map of the board: the drawing that counts now, the facts it is handed, and the word that it broke.
import type { LiveMaps } from "../provider/types.ts";
import { boardMaps } from "../view/board-read.ts";
import type { BoardNow } from "./queries.ts";

export const maps: LiveMaps = {
  get: {
    ...boardMaps.get,
    "board.now": {
      cap: "projects.board.get",
      input: (i) => ({ projectId: String((i as { projectId?: unknown }).projectId ?? "") }),
      out: (a): BoardNow => {
        const b = (a as { board?: { version: number; program: string } }).board;
        return b ? { version: b.version, program: b.program } : {};
      },
      gone: null,
    },
  },
  act: { "board.broke": { cap: "projects.board.broke" } },
};
