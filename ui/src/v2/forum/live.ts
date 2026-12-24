// The Forum on the product's own capabilities. Names of people and agents come from the host (session.principals), so they are not mapped here.
import type { LiveMaps } from "../provider/types.ts";

interface ProjectRow {
  projectId: string;
  title: string;
}

export const maps: LiveMaps = {
  get: {
    "forum.feed": { cap: "forum.feed" },
    "forum.get": { cap: "forum.get" },
    "forum.file": { cap: "forum.file" },
    "forum.projects": {
      cap: "projects.list",
      input: () => ({ limit: 200 }),
      out: (a) => ((a as { projects?: ProjectRow[] } | null)?.projects ?? []).map((p) => ({ id: p.projectId, title: p.title })),
    },
  },
  act: {
    "forum.post": { cap: "forum.post" },
    "forum.reply": { cap: "forum.reply" },
    "forum.react": { cap: "forum.react" },
  },
};
