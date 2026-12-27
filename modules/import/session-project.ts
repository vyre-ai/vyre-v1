// Which project a chat from this computer belongs to: worked out from the folder it was in and that folder's git remote, if it has one.
import { projectRoot } from "../../lib/project-folder.ts";

export interface Repo {
  remote?: string;
  root?: string;
}

const REMOTE = /^(?:https?:\/\/|git@)([^/:]+)[/:](.+?)(?:\.git)?\/?$/i;
export interface Identity {
  /** `<host/owner/repo>|<folder>`, or `folder|<folder>` for a folder with no remote. */
  key: string;
  root: string;
  title: string;
}

/** The names in a path, from either kind of computer. */
const names = (path: string): string[] => path.split(/[\\/]/).filter((x) => x !== "");
/** The name a binding's project got: the repository's, else the folder's. */
const nameOf = (key: string): string => {
  const at = key.indexOf("|");
  return names(key.startsWith("folder|") ? key.slice(at + 1) : key.slice(0, at)).at(-1) ?? "";
};
const parents = (root: string): string[] => names(root).slice(0, -1);

/** The name for a new project. When an earlier one has it, it also says which folder it is in, with as many folders as it takes to tell them apart. */
export function titleFor(repo: Identity, bindings: ReadonlyArray<{ identityKey: string }>): string {
  const same = bindings.filter((b) => nameOf(b.identityKey).toLowerCase() === repo.title.toLowerCase());
  if (same.length === 0) return repo.title;
  const mine = parents(repo.root);
  const others = same.map((b) => parents(b.identityKey.slice(b.identityKey.indexOf("|") + 1)));
  const tail = (path: string[], n: number): string => path.slice(-n).join("/").toLowerCase();
  let n = 1;
  while (n <= mine.length && others.some((o) => tail(o, n) === tail(mine, n))) n++;
  const where = n <= mine.length ? mine.slice(-n).join("/") : String(same.length + 1);
  return `${repo.title.slice(0, 60)} (${where})`;
}

/** The project a chat belongs to, by the folder it was in. A copy Claude Code made to work in counts as the folder it was made from. */
export function identity(repo: Repo | undefined): Identity | undefined {
  const root = projectRoot(repo?.root);
  if (root === undefined) return undefined;
  const m = repo?.remote?.trim().match(REMOTE);
  const path = m?.[2]!.replace(/\.git$/i, "");
  const title = names(path ?? root).at(-1);
  if (!title) return undefined;
  return { key: `${m && path ? `${m[1]!.toLowerCase()}/${path.toLowerCase()}` : "folder"}|${root}`, root, title };
}

/** What this person's earlier chats made of the folder. A folder that got a remote since, or lost it, is still the same project; two different remotes are not. */
export function boundTo(
  repo: Identity,
  bindings: ReadonlyArray<{ identityKey: string; projectId: string }>,
): string | undefined {
  const bare = `folder|${repo.root}`;
  const same = bindings.find((b) => b.identityKey === repo.key) ?? bindings.find((b) => b.identityKey === bare);
  if (same || repo.key !== bare) return same?.projectId;
  return bindings.find((b) => b.identityKey.slice(b.identityKey.indexOf("|") + 1) === repo.root)?.projectId;
}
