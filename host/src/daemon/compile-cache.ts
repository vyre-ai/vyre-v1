// Where the compile cache of one version of the server lives: <data dir>/compile-cache/<version> (main.ts selects it at a start, warm-cache.ts fills it, and so does an update before the server is stopped).
import path from "node:path";

/** The folder that holds every version's cache. */
export const cacheRoot = (home: string): string => path.join(path.resolve(home), "compile-cache");
/** The folder of one version (its name is made safe to be a folder name). */
export const cacheDirFor = (home: string, version: string): string =>
  path.join(cacheRoot(home), version.replace(/[^A-Za-z0-9._-]/g, "_"));
