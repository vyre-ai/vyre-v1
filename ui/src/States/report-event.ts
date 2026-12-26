// The window event that opens Report a problem (apps/app/src/shell/report/install.ts listens). In its own file so the plain v2 screens can raise it without loading React Native.
export const REPORT_PROBLEM_EVENT = "vyre:report-problem";

/** Open the Report a problem sheet from a menu. */
export function openReportProblem(): void {
  const g = globalThis as { dispatchEvent?: (e: unknown) => boolean; CustomEvent?: new (t: string, i: { detail: unknown }) => unknown };
  if (g.dispatchEvent && g.CustomEvent) g.dispatchEvent(new g.CustomEvent(REPORT_PROBLEM_EVENT, { detail: {} }));
}
