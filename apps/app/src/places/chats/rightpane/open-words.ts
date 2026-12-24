// The one list of what an agent has open, as the Computer tab says it: why a thing stays, or when it closes (terminal.workspace_list).
export interface OpenRow {
  kind: "terminal" | "job" | "server" | "tab";
  id: string;
  name: string;
  where?: "shared" | "own";
  stays?: "person" | "running" | "watched" | "held" | "waiting" | "typed" | "in_front" | "busy";
  closesAt?: number;
}

const WHY: Record<NonNullable<OpenRow["stays"]>, string | undefined> = {
  person: "Opened by a person, so it stays",
  watched: "Stays while somebody looks at it",
  typed: "Stays: something is typed in it",
  waiting: "Stays: the agent is waiting on it",
  in_front: "Stays: it is the tab in front",
  busy: "Stays while the agent works",
  // said already by the row itself: the running dot, and who has the keyboard
  running: undefined,
  held: undefined,
};

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** "Closes in 5 minutes", "Stays: something is typed in it", or nothing when the row already says it. */
export function closingWords(row: OpenRow | undefined, now: number): string | undefined {
  if (!row) return undefined;
  if (row.stays !== undefined) return WHY[row.stays];
  if (row.closesAt === undefined) return undefined;
  const minutes = Math.ceil((row.closesAt - now) / 60_000);
  if (minutes <= 1) return "Closes now";
  return minutes < 90 ? `Closes in ${count(minutes, "minute")}` : `Closes in ${count(Math.round(minutes / 60), "hour")}`;
}
