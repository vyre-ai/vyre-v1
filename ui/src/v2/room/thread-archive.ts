// What the presses on a thread list do: fold it, put a thread away, bring it back.
import type { RoomState } from "./view.ts";

interface Room {
  state: RoomState;
  act(name: string, input: Record<string, unknown>): Promise<unknown>;
  repaint(): void;
}

export async function threadArchive(room: Room, name: string, id: string): Promise<void> {
  const { state } = room;
  if (name === "side-threads") state.threadsFolded = !state.threadsFolded;
  else if (name === "threads-archived") state.archivedOpen = !state.archivedOpen;
  else {
    const archived = name === "thread-archive";
    const mark = (on: boolean): void => {
      state.threads = state.threads.map((t) => (t.id === id ? { ...t, archived: on } : t));
      state.justArchived = on ? id : "";
      if (!state.threads.some((t) => t.archived)) state.archivedOpen = false;
      room.repaint();
    };
    // the row moves at once; a refusal puts it back
    mark(archived);
    try {
      await room.act(archived ? "chatmenu.archive" : "chatmenu.unarchive", { threadId: id });
    } catch (e) {
      mark(!archived);
      throw e;
    }
    return;
  }
  room.repaint();
}
