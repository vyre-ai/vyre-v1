// Where the compile cache of one version of the server lives: <data dir>/compile-cache/<version> (main.ts selects it at a start, warm-cache.ts fills it, and so does an update before the server is stopped).
import path from "node:path";

/** The folder that holds every version's cache. */
export const cacheRoot = (home: string): string => path.join(path.resolve(home), "compile-cache");
/** The folder of one version (its name is made safe to be a folder name). */
export const cacheDirFor = (home: string, version: string): string =>
  path.join(cacheRoot(home), version.replace(/[^A-Za-z0-9._-]/g, "_"));

/**
 * The version a cache folder is named for: VYRE_CACHE_VERSION when the launcher names one (the desktop app passes its own version and does not set VYRE_VERSION, which would also change the images the
 * server asks for), else VYRE_VERSION (a server image sets it), else 0.0.0-dev.
 */
export const cacheVersion = (env: NodeJS.ProcessEnv = process.env): string =>
  env["VYRE_CACHE_VERSION"] || env["VYRE_VERSION"] || "0.0.0-dev";
