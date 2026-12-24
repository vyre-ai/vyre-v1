// Which chat an agent made a change in, by the change's event id. In memory and for the newest changes only: the event log is read by more people than the chat is, so the chat is never written there.
// A listener hears of a change moments after it is made. When the chat is no longer known (a restart, or very many changes in between), whoever needs it asks a person instead.
export interface EventChats {
  note(eventIds: readonly string[], threadId: string): void;
  of(eventId: string): string | undefined;
}

export function createEventChats(max = 5000): EventChats {
  const chats = new Map<string, string>();
  return {
    note(eventIds, threadId) {
      for (const id of eventIds) chats.set(id, threadId);
      for (const id of chats.keys()) {
        if (chats.size <= max) break;
        chats.delete(id);
      }
    },
    of: (eventId) => chats.get(eventId),
  };
}
