// A terminal command a person moved to the background while it ran (agent/src/tools/left-running.ts). It started as an ordinary call, so nothing in the terminal names the row that stands for it now.
// This keeps that link, by the call mark (trace span) the command was started with, so a Stop on the row reaches the command in its tab. Only for as long as the command runs, in this process.
const moved = new Map<string, string>();

/** Rows of commands an agent itself started in the background: such a command carries its row, but so does a waited-for command of an automation's run, and only this tells them apart. */
const left = new Set<string>();
export const noteLeft = (runId: string): void => void left.add(runId);
export const forgetLeft = (runId: string): void => void left.delete(runId);
/** Whether a running command goes on by itself, so nobody waits for its answer. */
export const inBackground = (c: { span?: string; runId?: string }): boolean =>
  movedTo(c.span) !== undefined || (c.runId !== undefined && left.has(c.runId));

export const noteMoved = (span: string, runId: string): void => void moved.set(span, runId);
export const forgetMoved = (span: string): void => void moved.delete(span);
/** The row that stands for the command started by this call, when it was moved. */
export const movedTo = (span: string | undefined): string | undefined =>
  span === undefined ? undefined : moved.get(span);
