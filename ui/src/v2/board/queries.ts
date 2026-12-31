// What the live board of a project asks. The one thing it says is that a drawing broke: a drawing is made by the project's lead, and the server takes it from nobody else.
import type { BoardFacts } from "../view/board-read.ts";
import type { Why } from "./runner.ts";

/** Which drawing counts now. No version: there is none. */
export interface BoardNow {
  version?: number;
  /** the drawing's own code; it is only ever run by runner.ts */
  program?: string;
}

/** null, for both: this person may not see the project (any more). */
export interface Queries {
  "board.now": { in: { projectId: string }; out: BoardNow | null };
  "board.facts": { in: { projectId: string; tzOffsetMin: number }; out: BoardFacts | null };
}
export interface Actions {
  "board.broke": { in: { projectId: string; version: number; why: Why }; out: unknown };
}
