import { sessionApp } from "../../../../../client/src/session-import/apps.ts";
import { relativeDate } from "../../onboarding/sessions-model.ts";
export { confirmedSessionInput } from "../../../../../client/src/session-import/confirm.ts";
export type { SessionPreview } from "../../../../../client/src/session-import/confirm.ts";
/** What an archive row says: the source mark key, the one-line title and the date as the note. Never the raw provider key. */
export function archiveRow(
  a: { provider: string; title: string; startedAt?: number },
  now: number,
): { mark: string; title: string; note: string } {
  return {
    mark: sessionApp(a.provider).mark,
    title: a.title.replace(/\s+/g, " ").trim() || "Untitled session",
    note: relativeDate(a.startedAt ?? 0, now),
  };
}
