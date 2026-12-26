// A fresh start of a Space's agents, the files half of the printout: which files in the agents' own folders belong to people and where each would go, and which are the agent's own and go with it. Reads only.
// DECISION: in doubt a file is kept. Only what is known to be the agent's own setup or notes goes: AGENT.md, agent.toml, the hidden folders, and what no person ever wrote in memory, logs, chats, skills and
// routines. What an agent made in work, knowledge or anywhere else is work, and comes along.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { canView, freeName } from "./tree.ts";

type Row = Record<string, unknown>;
export interface FreshAgent {
  agentId: string;
  ownerId: string;
  ownerName: string;
  folderId?: string;
}
export interface FreshFile {
  fileId: string;
  ownerId: string;
  trashed: boolean;
  /** Left out when the asker may not see the file: it is counted and it moves, but its name is not told. Only the file's own name when a folder around it is not theirs to see. */
  from?: string;
  to?: string;
}

const HIDDEN = new Set([".vyre", ".index"]);
const NOTES = new Set(["memory", "logs", "chats", "skills", "routines"]);
/** Vyre writes these beside AGENT.md from the memory map; one a person wrote in is theirs. */
const GUIDES = new Set(["CLAUDE.md", "AGENTS.md"]);

/** Is this the agent's own, by its path inside the agent's folder? `byPerson`: a person wrote one of its versions. */
export function goesWithAgent(path: string, byPerson: boolean, versions: number): boolean {
  const parts = path.split("/");
  const top = parts[0]!;
  if (parts.length === 1) return top === "AGENT.md" || top === "agent.toml" || (GUIDES.has(top) && !byPerson);
  if (HIDDEN.has(top)) return true;
  // the empty map every agent starts with is saved in the name of the person who made the agent
  if (path === "memory/MAP.md" && versions <= 1) return true;
  return NOTES.has(top) && !byPerson;
}

/** The folders below those in t. One that is another agent's own home is that agent's, not this one's. */
export const BELOW = `SELECT d.id FROM files_folder d JOIN t ON d.parent_id = t.id
  WHERE d.system_key IS NULL OR d.system_key NOT GLOB 'agent:*' OR d.system_key GLOB 'agent:*:*'`;

/** Every file under one agent's folder, Trash included. A folder that is another agent's own home is that agent's, not this one's. */
const TREE = `WITH RECURSIVE t(id, path, trashed, way) AS (
  SELECT id, '', deleted_at IS NOT NULL, id FROM files_folder WHERE id = ?
  UNION ALL
  SELECT d.id, t.path || d.name || '/', t.trashed OR d.deleted_at IS NOT NULL, t.way || ' ' || d.id FROM files_folder d JOIN t ON d.parent_id = t.id
  WHERE d.system_key IS NULL OR d.system_key NOT GLOB 'agent:*' OR d.system_key GLOB 'agent:*:*'
)
SELECT f.*, t.path || f.name AS full_path, t.way, t.trashed OR f.deleted_at IS NOT NULL AS in_trash,
  (SELECT COUNT(*) FROM files_file_version v WHERE v.file_id = f.id) AS versions,
  EXISTS (SELECT 1 FROM files_file_version v WHERE v.file_id = f.id AND v.actor GLOB 'usr_*') AS by_person
FROM t JOIN files_file f ON f.folder_id = t.id ORDER BY full_path, f.id`;

interface Found {
  id: string;
  folderId: string;
  /** inside the agent's folder */
  path: string;
  /** every folder it lies in, the agent's own first */
  way: string[];
  trashed: boolean;
  /** the agent's own: it goes with the agent */
  goes: boolean;
  row: Row;
}
/** The one reading of an agent's folder, for the printout and for the move, so they can not disagree. */
export const treeOf = (ctx: Ctx, folderId: string): Found[] =>
  (ctx.db.all(TREE, folderId) as Row[]).map((row) => ({
    id: String(row["id"]),
    folderId: String(row["folder_id"]),
    path: String(row["full_path"]),
    way: String(row["way"]).split(" "),
    trashed: Number(row["in_trash"]) === 1,
    goes: goesWithAgent(String(row["full_path"]), Number(row["by_person"]) === 1, Number(row["versions"])),
    row,
  }));
export const homesOf = (ctx: Ctx, a: FreshAgent): Row[] =>
  ctx.db.all(
    "SELECT * FROM files_folder WHERE system_key = ? OR (id = ? AND system_key IS NULL) ORDER BY id",
    `agent:${a.agentId}`,
    a.folderId ?? "",
  ) as Row[];

export function freshStartFiles(ctx: Ctx, i: { agents: FreshAgent[] }): { files: FreshFile[]; go: number } {
  const files: FreshFile[] = [];
  let go = 0;
  /** one folder per person: two people of one name do not share one */
  const roots = new Map<string, string>();
  const used = new Set<string>();
  const claim = (dir: string, name: string): string => {
    const to = dir + freeName(name, (x) => used.has((dir + x).toLowerCase()));
    used.add(to.toLowerCase());
    return to;
  };
  const seen = new Map<string, boolean>();
  const mayOpen = (id: string): boolean => {
    let yes = seen.get(id);
    if (yes === undefined) seen.set(id, (yes = canView(ctx, "folder", { id } as never)));
    return yes;
  };
  for (const a of i.agents)
    for (const home of homesOf(ctx, a)) {
      const name = String(home["name"]);
      /** numbered among the folders the asker may see: a "(2)" would tell of a hidden one */
      let into: string | undefined;
      for (const f of treeOf(ctx, String(home["id"]))) {
        if (f.goes) {
          go++;
          continue;
        }
        let root = roots.get(a.ownerId);
        if (root === undefined) roots.set(a.ownerId, (root = claim("", `${a.ownerName}'s files from agents`)));
        const file: FreshFile = { fileId: f.id, ownerId: a.ownerId, trashed: f.trashed };
        files.push(file);
        if (!canView(ctx, "file", f.row as never)) continue;
        if (f.way.every(mayOpen)) {
          into ??= claim(`${root}/`, name);
          file.from = `${name}/${f.path}`;
          file.to = `${into}/${f.path}`;
        } else {
          file.from = String(f.row["name"]);
          file.to = `${root}/…/${file.from}`;
        }
      }
    }
  return { files, go };
}
