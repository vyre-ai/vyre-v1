// A chat opened before is on the screen from this device before the Space is asked anything; the usual read then replaces what changed, and takes it away if this person lost it.
// Only the messages and the names around them: nothing here is pressed, sent or marked read, and nothing is shown when the messages were not saved.
import type { SurfaceData } from "../surface.ts";
import type { ProjectInfo, Thread, ThreadView } from "./queries.ts";
import { loadProject, mainRow, threadsQuery } from "./project-data.ts";
import { readPeople } from "./people.ts";

export interface FromDevice {
  project: ProjectInfo | null;
  threads: Thread[];
  people: Awaited<ReturnType<typeof readPeople>>;
  id: string;
  view: ThreadView;
}

export async function fromDevice(data: SurfaceData, project: string, asked: string | undefined, now: number): Promise<FromDevice | null> {
  const peek = data.peek;
  if (!peek) return null;
  const device: SurfaceData = { ...data, get: async (q, input) => (await peek(q, input)) ?? null };
  const info = await loadProject(device, project);
  const id = asked ?? (project.startsWith("c:") ? project.slice(2) : info ? mainRow(info)?.id : undefined);
  if (!id) return null;
  const list = threadsQuery(info, project, now);
  const [view, rows, people] = await Promise.all([device.get("room.thread", { thread: id }), device.get(list.name, list.input), readPeople(device, project)]);
  if (!view) return null;
  return { project: info, threads: Array.isArray(rows) ? (rows as Thread[]) : [], people, id, view: view as ThreadView };
}
