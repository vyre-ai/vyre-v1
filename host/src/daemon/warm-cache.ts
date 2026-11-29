// Fills the compile cache (main.ts) for the next start, in a process of its own at the lowest priority, after the server that started it is listening: it imports what a start imports (the daemon and every
// module's handlers, live or stub), and exits; it opens no database, starts nothing and writes nothing outside the cache (host/tests/warm-cache.test.ts proves it); Node writes the cache of what it compiled when the process ends. It changes nothing of the server's.
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { enableCompileCache } from "node:module";
import { cacheDirFor } from "./compile-cache.ts";

// the lock file the server that started this made in the cache folder is removed when it ends, however it ends
const lock = process.env["VYRE_COMPILE_CACHE_LOCK"];
process.on("exit", () => {
  if (lock) fs.rmSync(lock, { force: true });
});
try {
  os.setPriority(19);
} catch {
  /* a platform that does not allow it runs at the normal priority */
}
// An update runs this alone, in a throwaway container of the new release, before the server is stopped (scripts/install/linux/vyre-server prewarm_cache): no server started it, so it names the cache folder itself,
// the one main.ts will select for this version, and leaves every other version's folder alone (the server that is still running uses its own).
const standalone = process.env["VYRE_WARM_STANDALONE"] === "1";
if (standalone) {
  try {
    const dir = cacheDirFor(
      process.env["VYRE_DATA_DIR"] || path.join(os.homedir(), ".vyre"),
      process.env["VYRE_VERSION"] ?? "0.0.0-dev",
    );
    fs.mkdirSync(dir, { recursive: true });
    enableCompileCache(dir); // a folder that holds a cache already (the desktop app keeps one folder across versions) gains what the new version compiles and loses nothing
  } catch {
    process.exit(0); // a cache that cannot be made is no cache: the update goes on without it
  }
}
const root = fileURLToPath(new URL("../../../", import.meta.url));
/** Is the server that started this still there? A warm-up outlives nothing: it stops at once when its parent is gone (a kill of the server, a crash), before it writes anything more. */
const parent = process.ppid;
const parentGone = (): boolean => {
  if (process.env["VYRE_WARM_NO_EXIT"] || standalone) return false; // the test starts it with no parent to follow, and an update runs it with none
  try {
    process.kill(parent, 0);
    return false;
  } catch {
    return true;
  }
};
const load = async (file: string): Promise<void> => {
  if (parentGone()) process.exit(0);
  try {
    await import(pathToFileURL(file).href);
  } catch {
    /* a module that cannot load here is skipped: the server reports it itself */
  }
};
await load(path.join(root, "host/src/daemon/daemon.ts"));
for (const dir of ["modules", "generated/modules"]) {
  const base = path.join(root, dir);
  if (!fs.existsSync(base)) continue;
  for (const id of fs.readdirSync(base)) {
    await load(path.join(base, id, dir === "modules" ? "impl.ts" : "stub-impl.ts"));
  }
}
// the process ends by itself when nothing it imported left a timer, a socket or a handle open (the test sets this to prove it); the server's warm-up ends it at once
if (!process.env["VYRE_WARM_NO_EXIT"]) process.exit(0);
