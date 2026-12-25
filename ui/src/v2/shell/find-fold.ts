// One project, one row in Find. The index also holds a project's own chat, channel, folder, record and goal under the same name: each opens the project, so beside it they are the same line again.
// They are matched by id, never by name: two things that only share a name both stay.
import type { LiveCall } from "../provider/types.ts";
import type { Hit } from "./types.ts";

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** What a refused read tells us is nothing; a Space that cannot be reached still fails the search. */
async function read(call: LiveCall, cap: Parameters<LiveCall>[0], input: Parameters<LiveCall>[1]): Promise<Record<string, unknown>> {
  try {
    return rec(await call(cap, input));
  } catch (e) {
    if (/^(permission|validation)\./.test(str(rec(e).code))) return {};
    throw e;
  }
}

const isProject = (h: Hit): boolean => h.open?.kind === "project";
const isGoal = (h: Hit): boolean => h.kind === "project";
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The hits without the parts of a project that is itself among them. The project stands where the best of them stood, so Return opens it. */
export async function foldProjects(hits: Hit[], call: LiveCall): Promise<Hit[]> {
  const projects = hits.filter(isProject);
  const others = hits.filter((h) => !isProject(h));
  if (projects.length === 0 || others.length === 0) return hits;
  const chats = others.some((h) => h.open?.kind === "chat");
  const places = chats || others.some((h) => h.open?.kind === "files" || h.open?.kind === "data");
  const part = new Map<Hit, string>();
  await Promise.all([
    ...projects.map(async (p) => {
      if (!places) return;
      const { recordId, channelId, folderId } = rec((await read(call, "projects.get", { projectId: p.id })).project);
      const main = chats && str(channelId) ? str(rec((await read(call, "channels.get", { channelId })).channel).mainThreadId) : "";
      for (const h of others) {
        const mine =
          h.open?.kind === "chat" ? h.open.id === main || h.id === channelId : h.open?.kind === "files" ? h.id === folderId : h.open?.kind === "data" && h.id === recordId;
        if (mine && h.id) part.set(h, p.id);
      }
    }),
    // a project can hold several goals: only the one that carries its name is the same line twice
    ...others.filter((h) => isGoal(h) && projects.some((p) => sameName(p.title, h.title))).map(async (h) => {
      const id = str(rec((await read(call, "goals.get", { goalId: h.id })).goal).projectId);
      if (projects.some((p) => p.id === id && sameName(p.title, h.title))) part.set(h, id);
    }),
  ]);
  const placed = new Set<string>();
  return hits.flatMap((h) => {
    const id = isProject(h) ? h.id : part.get(h);
    if (id === undefined) return [h];
    if (placed.has(id)) return [];
    placed.add(id);
    return projects.filter((p) => p.id === id).slice(0, 1);
  });
}
