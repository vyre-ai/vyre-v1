// The goal of the project a chat is in, told to the agent that answers there. It is read as the person who asks, so a goal they may not open is not named. A chat about one goal or task already has that goal whole (goals.brief).

/** The first goal of the project that is still open, as one line; nothing when there is none or the read is refused. */
export async function projectGoalLine(
  read: (cap: string, input: unknown, as: string) => Promise<Record<string, unknown> | undefined>,
  projectId: string,
  asker: string,
): Promise<string | undefined> {
  const goals = (await read("goals.list", { scope: "project", projectId, open: true }, asker))?.["goals"];
  const first = (Array.isArray(goals) ? goals[0] : undefined) as { id?: unknown; title?: unknown } | undefined;
  if (typeof first?.id !== "string" || typeof first.title !== "string") return undefined;
  const title = first.title.replace(/\s+/g, " ").trim().slice(0, 140);
  return `The goal of this project is "${title}" (goal ${first.id}). goals_get has its finish line and plan.`;
}
