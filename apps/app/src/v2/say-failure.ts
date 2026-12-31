// What a 2.0 screen says when the Space refused or failed: one line, what happened and what to do now. The code and the trace are never said.
import { wholeLine } from "../../../../lib/words/errors.ts";

export const sayFailure = (e: unknown): string => wholeLine(e);
