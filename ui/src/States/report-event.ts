// The window event that opens Report a problem (apps/app/src/shell/report/install.ts listens). In its own file so the plain v2 screens can raise it without loading React Native.
export const REPORT_PROBLEM_EVENT = "vyre:report-problem";

/** The words of "/feedback the list jumps" ("" for "/feedback" alone), or null for an ordinary message. */
export const feedbackWords = (text: string): string | null => {
  const m = /^\/feedback(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? (m[1] ?? "") : null;
};

/** Open the Feedback sheet from a menu or a chat, with the words already typed, if any. Nothing is sent until the person presses Send. */
export function openReportProblem(note = ""): void {
  const g = globalThis as { dispatchEvent?: (e: unknown) => boolean; CustomEvent?: new (t: string, i: { detail: unknown }) => unknown };
  if (g.dispatchEvent && g.CustomEvent) g.dispatchEvent(new g.CustomEvent(REPORT_PROBLEM_EVENT, { detail: note ? { note } : {} }));
}
