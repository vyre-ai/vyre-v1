// The reminders that went off, as both the computer and the phone keep them. What is drawn is each one's own.

export interface Reminder {
  id: string;
  /** The notification's own words ("Reminder: Water the plants"). */
  title: string;
  /** The task it is about: when that no longer waits on the person, the reminder has nothing left to say. */
  taskId?: string;
}

export interface Reminders {
  list: Reminder[];
  /** Closed here: the server's list may still hold one for a moment. */
  gone: Set<string>;
  /** Tasks seen waiting on the person, so that one which leaves is known to be done, not merely not read yet. */
  waited: Set<string>;
}
export const noReminders = (): Reminders => ({ list: [], gone: new Set(), waited: new Set() });

export const openOf = (r: Reminders): Reminder[] => r.list.filter((x) => !r.gone.has(x.id));

/** The line: the first one's words and how many more wait behind it; "" when there is nothing to say. */
export function reminderLine(r: Reminders): string {
  const [first, ...rest] = openOf(r);
  return first ? first.title + (rest.length ? ` · ${rest.length} more` : "") : "";
}

/** Given what waits on the person now: the reminders whose task was done since it was last seen waiting. */
export function doneSince(r: Reminders, waiting: ReadonlySet<string>): string[] {
  const done = openOf(r).filter((x) => x.taskId && r.waited.has(x.taskId) && !waiting.has(x.taskId)).map((x) => x.id);
  for (const id of waiting) r.waited.add(id);
  return done;
}
