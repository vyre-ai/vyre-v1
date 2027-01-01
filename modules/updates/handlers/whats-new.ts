// updates.whats_new: the release notes in plain words, the same file the app shows after an update (apps/app/public/whats-new.json, copied into the web export).
// Open to every member and agent: updates.status is the server operator's and says nothing about what changed.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface WhatsNewOut {
  version?: string;
  lines: string[];
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The places the notes can be: the web export this server serves (a release image carries only that), else the source file. */
export const whatsNewPlaces = (env: NodeJS.ProcessEnv = process.env): string[] => [
  path.join(env["VYRE_APP_DIR"] || path.join(repo, "apps/app/dist"), "whats-new.json"),
  path.join(repo, "apps/app/public/whats-new.json"),
];

export async function readWhatsNew(places: readonly string[] = whatsNewPlaces()): Promise<WhatsNewOut> {
  for (const file of places) {
    // a place that is not there or not readable has no notes: the next one is tried
    const raw = await readFile(file, "utf8")
      .then((text) => JSON.parse(text) as { version?: unknown; lines?: unknown })
      .catch(() => null);
    const lines = Array.isArray(raw?.lines) ? raw.lines.filter((l): l is string => typeof l === "string" && l.trim() !== "") : [];
    if (lines.length > 0) return { ...(typeof raw?.version === "string" ? { version: raw.version } : {}), lines };
  }
  return { lines: [] };
}

export const whats_new = async (): Promise<WhatsNewOut> => readWhatsNew();
