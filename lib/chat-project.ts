// Whose money a chat spends. One rule for the cost list, the budget door and the Watchdog: two answers would let money pass a limit that the other one counts.
export interface ChatScope {
  scopeType?: unknown;
  scopeId?: unknown;
  projectId?: unknown;
}
const idOf = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** How a chat's goal or task is looked up. When one throws, so does projectOfChat: the caller decides what a chat that cannot be read means. */
export interface ChatLookups {
  /** the goal, as the person the chat runs for */
  goal(goalId: string): Promise<{ projectId?: unknown }>;
  /** goals.of_task: the project of the goal the task works for */
  task(taskId: string): Promise<{ projectId?: unknown }>;
}

/** The project a chat belongs to: the project it is about, else the project of the goal it is about or its task works for, else the project it names (a project's main chat), else none: the Space's. */
export async function projectOfChat(chat: ChatScope, look: ChatLookups): Promise<string | null> {
  const about = idOf(chat.scopeId);
  if (about === null) return idOf(chat.projectId);
  if (chat.scopeType === "project") return about;
  const found = chat.scopeType === "goal" ? await look.goal(about) : chat.scopeType === "task" ? await look.task(about) : {};
  return idOf(found.projectId) ?? idOf(chat.projectId);
}
