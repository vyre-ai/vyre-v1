// Does this command bring words in from another machine: a page, a file, a repo, an issue a stranger wrote? What it prints is then read like a mail or a page (host/src/daemon/gate-hook.ts), so the commands after it are looked at on a person's own computer
// (modules/terminal/device-lock.ts). A reading of the words, not a wall: a script that fetches by itself is not seen here. In doubt it counts as fetching, and all that costs is a look nobody notices.
const FETCHERS: ReadonlySet<string> = new Set(["curl", "wget", "gh"]);
const GIT_BRINGS = /^(clone|fetch|pull)$/;
/** They install or tell about a tool of that name. */
const ABOUT: ReadonlySet<string> = new Set(["apt", "apt-get", "brew", "dnf", "yum", "apk", "pacman", "which", "whereis", "man", "type", "echo", "printf"]);
/** This computer itself. */
const HERE = /^(?:[a-z]+:\/\/)?(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#].*)?$|^file:\/\/\//i;
/** They send the call somewhere the address does not say. */
const ELSEWHERE = /^(?:-x|--proxy|--resolve|--connect-to|-K|--config|-i|--input-file)/;
const maybeAway = (t: string): boolean => /[.$`@]|:\/\//.test(t);

function partFetches(part: string): boolean {
  const words = part.replace(/["\x27\\]/g, "").split(/\s+/).filter(Boolean);
  const at = words.findIndex((w) => FETCHERS.has(w.split("/").pop()!) || w === "git" || w.endsWith("/git"));
  if (at < 0 || words.slice(0, at).some((w) => ABOUT.has(w))) return false;
  const tool = words[at]!.split("/").pop()!;
  const rest = words.slice(at + 1);
  if (tool === "gh") return true;
  if (tool === "git") {
    const does = rest.findIndex((w) => GIT_BRINGS.test(w));
    if (does < 0) return false;
    // a copy of a folder on this computer
    return rest[does] !== "clone" || rest.slice(does + 1).some((w) => !w.startsWith("-") && !HERE.test(w) && /:|\$|`/.test(w));
  }
  const given = rest.filter((w) => !HERE.test(w));
  return given.length === rest.length ? rest.length > 0 && !rest.every((w) => /^(-V|--version|-h|--help)$/.test(w)) : given.some((w) => maybeAway(w) || ELSEWHERE.test(w));
}

export const fetches = (command: string): boolean => command.split(/[;|\n(){}]|&&|&(?=\s|$)/).some(partFetches);

/** The words this call puts on a command line, whichever way it types them. */
export function typedIn(cap: string, input: unknown): string {
  const i = (typeof input === "object" && input !== null ? input : {}) as { command?: unknown; data?: unknown; keys?: unknown };
  if (cap === "terminal.run" || cap === "terminal.job.start" || cap === "terminal.open") return typeof i.command === "string" ? i.command : "";
  if (cap === "terminal.input") return typeof i.data === "string" ? i.data : "";
  if (cap !== "terminal.keys" || !Array.isArray(i.keys)) return "";
  return (i.keys as Array<{ text?: unknown; paste?: unknown } | null>).map((k) => [k?.text, k?.paste].filter((x) => typeof x === "string").join("")).join("");
}
