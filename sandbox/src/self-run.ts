// The files a computer runs by itself: at sign-in, when a terminal opens, when git or another AI program starts. An engine may read them and never write them, also inside a folder the person added. A line
// put there by a page an agent read would run later outside every wall, as the person. engine-access.ts puts them in `keep`; seatbelt.ts and net/bwrap.ts close them.
// Not in here, because installing tools and working on code needs them: programs in ~/.local/bin and the package folders, and the scripts of a project itself (package.json, .husky).
import fs from "node:fs";
import path from "node:path";
import { setImmediate as others } from "node:timers/promises";

const SHELL = [
  ...[".zshenv", ".zprofile", ".zshrc", ".zlogin", ".zlogout", ".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".bash_aliases", ".profile", ".envrc"],
  ...[".xprofile", ".xsession", ".xsessionrc", ".xinitrc", ".pam_environment", ".tmux.conf", ".vimrc", ".emacs"],
];
const SHELL_FOLDERS = [
  ...[".oh-my-zsh", ".vim", ".emacs.d", ".config/fish", ".config/zsh", ".config/nvim", ".config/tmux", ".config/direnv", ".config/environment.d", ".config/autostart", ".config/systemd", ".config/git"],
  ...[".local/share/systemd", ".local/share/dbus-1", ".local/share/bash-completion", ".local/share/fish"],
];
const MAC_FOLDERS = ["Library/LaunchAgents", "Library/Scripts", "Library/Services", "Library/Application Scripts"];
const TOOLS = [".gitconfig", ".npmrc", ".yarnrc", ".yarnrc.yml", ".cargo/config", ".cargo/config.toml", ".cargo/env"];
const AI = [".claude.json", ".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".codex/hooks.json", ".gemini/settings.json", ".cursor/mcp.json", ".cursor/hooks.json"];
const AI_FOLDERS = [".claude/hooks", ".claude/plugins", ".codex/plugins"];

export interface Keep {
  path: string;
  folder: boolean;
  /** An empty one changes nothing, so where a wall can only close what is there (Linux), it is made. */
  make?: true;
  /** A folder the search for projects did not reach. */
  rest?: true;
}
/** Empty, these start nothing and stand for nothing. */
const MAKE = new Set([".config/autostart", ".config/systemd", ".local/share/systemd", ".local/share/dbus-1", ".local/share/bash-completion", ".local/share/fish"]);

/** Under a home folder. */
export function homeKeeps(home: string, platform: NodeJS.Platform): Keep[] {
  if (platform === "win32") return [];
  const at = (names: readonly string[], folder: boolean): Keep[] => names.map((n) => ({ path: path.posix.join(home, n), folder, ...(MAKE.has(n) ? { make: true as const } : {}) }));
  return [...at([...SHELL, ...TOOLS, ...AI], false), ...at([...SHELL_FOLDERS, ...AI_FOLDERS, ...(platform === "darwin" ? MAC_FOLDERS : [])], true)];
}

/** Of a git folder: its settings and hooks start programs, and `commondir` says where git finds both. */
const gitParts = (git: string): Keep[] => [
  { path: path.posix.join(git, "hooks"), folder: true, make: true },
  ...["config", "config.worktree", "commondir"].map((f) => ({ path: path.posix.join(git, f), folder: false })),
];

const SKIP = new Set(["node_modules", "Library", ".Trash", ".cache", ".npm", ".cargo", ".rustup", ".venv", "venv"]);
/** How far is looked for projects when a turn starts, the nearest first. What is not reached is read only, so no project is open without anybody knowing. */
const MAX_LOOKED = 20_000;
const MAX_REPOS = 200;
/** So many folders are read before other work gets its turn. */
const AT_ONCE = 50;
/** More folders than this are closed by the ones they are in. */
const MAX_REST = 300;

function list(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // not there, or not ours to read: nothing an engine could write in either
  }
}

/** What git itself keeps in a git folder: no other git folder is in there. */
const GIT_OWN = new Set(["objects", "refs", "logs", "hooks", "info", "lfs", "rr-cache", "branches"]);

/** More git folders than this in one, or more folders looked through for them, and it is closed as a whole. */
const MAX_IN_GIT = { found: 400, looked: 4000 };

/** The git folders in a git folder: worktrees, and submodules, whose names may have slashes and which may have their own. Null when there are too many. */
function gitFolders(git: string): string[] | null {
  const found = [git];
  for (const w of list(path.posix.join(git, "worktrees"))) if (w.isDirectory()) found.push(path.posix.join(git, "worktrees", w.name));
  const queue = [path.posix.join(git, "modules")];
  for (let i = 0; i < queue.length; i++) {
    if (found.length > MAX_IN_GIT.found || queue.length > MAX_IN_GIT.looked) return null;
    const here = list(queue[i]!);
    if (i > 0 && here.some((e) => e.name === "HEAD" || e.name === "config")) {
      found.push(queue[i]!);
      for (const w of list(path.posix.join(queue[i]!, "worktrees"))) if (w.isDirectory()) found.push(path.posix.join(queue[i]!, "worktrees", w.name));
    }
    for (const e of here) if (e.isDirectory() && e.name !== "worktrees" && !GIT_OWN.has(e.name)) queue.push(path.posix.join(queue[i]!, e.name));
  }
  return found.length > MAX_IN_GIT.found ? null : found;
}

/** The folders that were not reached, by the ones they are in when there are too many. */
function restOf(dirs: readonly string[], roots: ReadonlySet<string>): Keep[] {
  let rest = new Set(dirs);
  while (rest.size > MAX_REST) {
    const deepest = Math.max(...[...rest].map((d) => d.split("/").length));
    const up = new Set([...rest].map((d) => (d.split("/").length === deepest && !roots.has(d) ? path.posix.dirname(d) : d)));
    // an added folder itself is not closed as a whole: then each folder in it is
    if ([...up].some((d) => roots.has(d)) || up.size === rest.size && [...up].every((d) => rest.has(d))) break;
    rest = up;
  }
  return [...rest].filter((d) => !roots.has(d)).map((d) => ({ path: d, folder: true, rest: true as const }));
}

const MOST = { looked: MAX_LOOKED, repos: MAX_REPOS };

/** The search, one folder at a time. */
function* search(folders: readonly string[], max: typeof MOST): Generator<undefined, Keep[]> {
  const keeps: Keep[] = [];
  const queue = [...folders];
  const seen = new Set(queue);
  let repos = 0;
  let i = 0;
  for (; i < queue.length && i < max.looked && repos < max.repos; i++) {
    yield;
    const dir = queue[i]!;
    for (const e of list(dir)) {
      const p = path.posix.join(dir, e.name);
      if (e.name === ".git") {
        // a file or a link says which folder is the git folder
        const git = e.isDirectory() ? gitFolders(p) : [];
        repos += Math.max(1, git?.length ?? 1);
        if (git === null) keeps.push({ path: p, folder: true, rest: true });
        else if (git.length === 0) keeps.push({ path: p, folder: false });
        else for (const g of git) keeps.push(...gitParts(g));
      } else if (e.isDirectory() && !SKIP.has(e.name) && !seen.has(p)) {
        seen.add(p);
        queue.push(p);
      }
    }
  }
  return [...keeps, ...restOf(queue.slice(i), new Set(folders))];
}

/** The settings and hooks of every git project that is in these folders now, with its submodules and worktrees. A project made during the turn is the engine's own. */
export function projectKeeps(folders: readonly string[], max = MOST): Keep[] {
  const s = search(folders, max);
  for (;;) {
    const r = s.next();
    if (r.done) return r.value;
  }
}

/** The same, and everything else this process does goes on meanwhile: in very large folders it takes seconds. */
export async function projectKeepsSoon(folders: readonly string[], max = MOST): Promise<Keep[]> {
  const s = search(folders, max);
  for (let n = 1; ; n++) {
    const r = s.next();
    if (r.done) return r.value;
    if (n % AT_ONCE === 0) await others();
  }
}

const MAX_LINKS = 40;

/** What a link says, or null for what is not a link or not there. */
function linkTo(p: string): string | null {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

/** Where a path leads: each link on the way, by its own place, and where it ends. What is not there is taken from the folder above it. At a `stop` something else is mounted over the link. */
export function placesOf(p: string, stops: ReadonlySet<string> = new Set()): { links: string[]; real: string } {
  const links: string[] = [];
  let done = "/";
  let rest = p.split("/").filter(Boolean);
  while (rest.length > 0) {
    const at = path.posix.join(done, rest.shift()!);
    const to = stops.has(at) ? null : linkTo(at);
    if (to === null) done = at;
    else {
      links.push(at);
      if (links.length > MAX_LINKS) break; // a circle: it leads nowhere
      if (to.startsWith("/")) done = "/";
      rest = [...to.split("/").filter(Boolean), ...rest];
    }
  }
  return { links, real: done };
}

/** Everything kept, where it really is, with the links on the way. A link right inside a kept folder counts too: a person may keep their settings elsewhere. */
export function keptPlaces(keep: readonly Keep[], stops?: ReadonlySet<string>): { places: Keep[]; links: string[] } {
  const places = new Map<string, Keep>();
  const links = new Set<string>();
  const add = (k: Keep, inside: boolean): void => {
    const at = placesOf(k.path, stops);
    for (const l of at.links) links.add(l);
    if (!places.has(at.real)) places.set(at.real, { ...k, path: at.real });
    if (k.folder && inside) for (const e of list(at.real)) if (e.isSymbolicLink()) add({ path: path.posix.join(at.real, e.name), folder: true }, false);
  };
  for (const k of keep) add(k, k.rest !== true);
  return { places: [...places.values()], links: [...links] };
}

/** A folder the wall mounts: `from` is its name in the access, `path` where it is. */
export interface Mount {
  path: string;
  from: string;
  rw: boolean;
}

/** Where the folders are mounted, the outer ones first. One that is a link inside another is opened where it leads: nothing can be mounted on a link. */
function mountsOf(rw: readonly string[], ro: readonly string[]): Mount[] {
  const at = new Map<string, Mount>();
  const all = [...rw.map((from) => ({ from, rw: true })), ...ro.map((from) => ({ from, rw: false }))];
  for (const m of all.sort((a, b) => a.from.length - b.from.length)) {
    const p = [...at.keys()].some((r) => m.from.startsWith(`${r}/`)) ? placesOf(m.from, new Set(at.keys())).real : m.from;
    // two names of one folder: read only wins
    if (at.get(p)?.rw !== false) at.set(p, { ...m, path: p });
  }
  // a folder that is not there is not mounted: what an engine makes there lies in the folder around it, and is looked after as part of that one
  return [...at.values()].filter((m) => fs.existsSync(m.path)).sort((a, b) => a.path.length - b.path.length);
}

/** The mount a place is in: the innermost one. */
export const opensAt = (mounts: readonly Mount[], p: string): Mount | undefined => mounts.findLast((m) => p === m.path || p.startsWith(`${m.path}/`));

/** What is open, and what is closed inside it, each where it really is; `links` are the links on the way to something closed that lie in an open folder. */
export function closedOf(a: { rw: readonly string[]; ro?: readonly string[]; deny: readonly string[]; keep: readonly Keep[] }): { mounts: Mount[]; rw: string[]; stops: ReadonlySet<string>; deny: string[]; keep: Keep[]; links: string[] } {
  const mounts = mountsOf(a.rw, a.ro ?? []);
  const stops = new Set(mounts.map((m) => m.path));
  const within = (p: string): boolean => {
    const m = opensAt(mounts, p);
    return m !== undefined && m.rw && m.path !== p;
  };
  const denied = a.deny.map((p) => placesOf(p, stops));
  const deny = [...new Set(denied.map((d) => d.real))];
  const kept = keptPlaces(a.keep, stops);
  return {
    mounts,
    rw: mounts.filter((m) => m.rw).map((m) => m.path),
    stops,
    deny,
    keep: kept.places.filter((k) => within(k.path) && !deny.some((d) => k.path === d || k.path.startsWith(`${d}/`))),
    links: [...new Set([...denied.flatMap((d) => d.links), ...kept.links])].filter(within),
  };
}
