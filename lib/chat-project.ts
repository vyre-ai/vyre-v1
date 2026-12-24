// Whose money a chat spends. One rule for the cost list, the budget door and the Watchdog: two answers would let money pass a limit that the other one counts.
export interface ChatScope {
  scopeType?: unknown;
  scopeId?: unknown;
  projectId?: unknown;
}
const idOf = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/**
 * The project a chat belongs to: the project it is about, else the project of the goal it is about, else the project it names (a project's main chat, a task's chat), else none: the Space's.
 * `goalOf` reads a goal as the person the chat runs for. When it throws, so does this: the caller decides what a chat that cannot be read means.
 */
export async function projectOfChat(chat: ChatScope, goalOf: (goalId: string) => Promise<{ projectId?: unknown }>): Promise<string | null> {
  const about = idOf(chat.scopeId);
  if (chat.scopeType === "project" && about) return about;
  const ofGoal = chat.scopeType === "goal" && about ? idOf((await goalOf(about)).projectId) : null;
  return ofGoal ?? idOf(chat.projectId);
}
