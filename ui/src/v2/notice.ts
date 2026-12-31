// The one quiet line a screen shows when it reports that something failed (onAction type "failed"). The computer's windows and the phone's full pages keep it by the same rule.

export interface Notice {
  what: string;
  at: number;
  sentence: string;
  retry: (() => void) | null;
}

/** A repeat within this long is the same notice. */
const GROUP_MS = 10_000;

/** The notice to show after this report, or null when the one on screen already says it (it is then kept fresh in place). */
export function nextNotice(had: Notice | undefined, a: Record<string, unknown>, now: number): Notice | null {
  const what = String(a["what"] ?? "");
  const sentence = typeof a["sentence"] === "string" && a["sentence"] ? a["sentence"] : "Couldn't load this. Try again.";
  const retry = typeof a["retry"] === "function" ? (a["retry"] as () => void) : null;
  const said = !a["sentence"] || had?.sentence === sentence;
  if (had && said && had.what === what && now - had.at < GROUP_MS) {
    had.at = now;
    had.retry = retry ?? had.retry; // Try again means what failed last; a report without one keeps the button working
    return null;
  }
  return { what, at: now, sentence, retry: retry ?? (had?.what === what ? had.retry : null) };
}
