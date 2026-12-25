// The files a computer runs by itself: at sign-in, when a terminal opens, when git or another AI program starts. An engine may read them and never write them, also inside a folder the person added. A line
// put there by a page an agent read would run later outside every wall, as the person. engine-access.ts puts them in `keep`; seatbelt.ts and net/bwrap.ts close them.
// Not in here, because installing tools and working on code needs them: programs in ~/.local/bin and the package folders, and the scripts of a project itself (package.json, .husky).
import fs from "node:fs";
import path from "node:path";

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
/** How far is looked for projects when a turn starts. The nearest come first, so of a very big folder the deepest are left out. */
const MAX_LOOKED = 5000;
const MAX_REPOS = 200;

function list(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // not there, or not ours to read: nothing an engine could write in either
  }
}

/** The settings and hooks of every git project that is in these folders now, with its submodules and worktrees. A project made during the turn is the engine's own. */
export function projectKeeps(folders: readonly string[]): Keep[] {
  const keeps: Keep[] = [];
  const queue = [...folders];
  const seen = new Set(queue);
  let repos = 0;
  for (let i = 0; i < queue.length && i < MAX_LOOKED && repos < MAX_REPOS; i++) {
    const dir = queue[i]!;
    for (const e of list(dir)) {
      const p = path.posix.join(dir, e.name);
      if (e.name === ".git") {
        repos++;
        // a file or a link says which folder is the git folder
        if (!e.isDirectory()) keeps.push({ path: p, folder: false });
        else {
          keeps.push(...gitParts(p));
          for (const kind of ["modules", "worktrees"]) for (const m of list(path.posix.join(p, kind))) if (m.isDirectory()) keeps.push(...gitParts(path.posix.join(p, kind, m.name)));
        }
      } else if (e.isDirectory() && !SKIP.has(e.name) && !seen.has(p)) {
        seen.add(p);
        queue.push(p);
      }
    }
  }
  return keeps;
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
  for (const k of keep) add(k, true);
  return { places: [...places.values()], links: [...links] };
}
