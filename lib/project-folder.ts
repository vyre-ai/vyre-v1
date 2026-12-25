// Which folder on a computer can be a project. The server asks before it makes one, and the welcome asks before it shows what stands in a folder, so nobody is shown words that can not come in.
const WORKTREES = /[\\/]\.claude[\\/]worktrees[\\/].*$/;
const HOME = "(?:/(?:Users|home)/[^/]+|/root|[a-z]:/Users/[^/]+)";
/** Folders that hold no one piece of work, written with forward slashes: temporary folders, an app's own sandbox, a whole disk, the home folder, the general folders in it, and Claude Code's own settings. */
const NO_PROJECT = [
  /(^|\/)(tmp|var\/folders)(\/|$)/i,
  /^[a-z]:\/temp(\/|$)/i,
  /\/AppData\/Local\/Temp(\/|$)/i,
  /^\/sessions(\/|$)/i,
  /(^|\/)\.\.?(\/|$)/, // a path that goes up names no folder
  /^(\/(Users|home)|[a-z]:(\/Users)?)$/i,
  new RegExp(`^${HOME}(/(Desktop|Downloads|Documents|\\.claude(/.*)?))?$`, "i"),
];

/** The folder a project is made from, without the copy Claude Code made to work in. Undefined when it holds no one piece of work. */
export function projectRoot(folder: string | undefined): string | undefined {
  const root = (folder ?? "")
    .trim()
    .replace(WORKTREES, "")
    .replace(/[\\/]+$/, "");
  return root === "" || NO_PROJECT.some((x) => x.test(root.replaceAll("\\", "/"))) ? undefined : root;
}
