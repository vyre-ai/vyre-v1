// The Forum on the product's own capabilities. Names of people and agents come from the host (session.principals), so they are not mapped here.
import { knowFaces } from "../faces/shapes.ts";
import type { LiveClient, LiveMaps } from "../provider/types.ts";
import { called } from "../room/called.ts";
import type { Actions } from "./queries.ts";

interface AgentRow {
  agentId: string;
  name: string;
  face?: string;
  status: string;
}

interface TaskRow {
  id: string;
  title: string;
  assigned: { kind: string; id: string };
}

interface ProjectRow {
  projectId: string;
  title: string;
}

type Post = Actions["forum.post"]["in"];
type Reply = Actions["forum.reply"]["in"];

/** What forum.post and forum.reply take at most. */
const MOST = 20;

/** Who the typed words name after @. All of them go along: the Forum says who it could not tell, and the page says that to the writer. */
function tagged(body: string, client: LiveClient | undefined): Pick<ReturnType<typeof called>, "mentions"> {
  const mentions = (called(body, client).mentions ?? []).slice(0, MOST);
  return mentions.length ? { mentions } : {};
}

export const maps: LiveMaps = {
  get: {
    "forum.feed": { cap: "forum.feed" },
    "forum.get": { cap: "forum.get" },
    "forum.topics": { cap: "forum.topics" },
    "forum.file": { cap: "forum.file" },
    "forum.thread": { cap: "threads.get", out: (a) => ({ title: (a as { thread?: { title?: string } } | null)?.thread?.title ?? "" }) },
    "forum.agents": {
      cap: "agents.list",
      // as many as Team reads: an agent missing here has a face that can not be pressed
      input: () => ({ limit: 500 }),
      out: (a) => {
        const rows = (a as { agents?: AgentRow[] } | null)?.agents ?? [];
        knowFaces(rows);
        return rows.map((r) => ({ id: r.agentId, name: r.name, status: r.status }));
      },
    },
    // the job list with the viewer's own access: the server leaves out every job they may not open
    "forum.doing": {
      cap: "tasks.list",
      input: () => ({ scope: "all", states: ["doing"], limit: 100 }),
      out: (a) => ((a as { tasks?: TaskRow[] } | null)?.tasks ?? []).filter((t) => t.assigned.kind === "agent").map((t) => ({ agentId: t.assigned.id, taskId: t.id, title: t.title })),
    },
    "forum.projects": {
      cap: "projects.list",
      input: () => ({ limit: 200 }),
      out: (a) => ((a as { projects?: ProjectRow[] } | null)?.projects ?? []).map((p) => ({ id: p.projectId, title: p.title })),
    },
  },
  act: {
    "forum.post": { cap: "forum.post", input: (i, _call, client) => ({ ...(i as Post), ...tagged((i as Post).body, client) }) },
    "forum.follow": { cap: "forum.follow" },
    "forum.show": { cap: "forum.show" },
    "forum.reply": { cap: "forum.reply", input: (i, _call, client) => ({ ...(i as Reply), ...tagged((i as Reply).body, client) }) },
    "forum.react": { cap: "forum.react" },
    "forum.choose": { cap: "forum.choose" },
  },
};
