#!/usr/bin/env node
// The one way to export the app for release: expo export with the daemon's registry hash baked in, then a check that it is there. An export without it says registryHash "" in its
// hello, the server refuses the live socket and nothing live reaches the app: no Working, no streaming, no live line (rc.8 and rc.9 on the Mac).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportEnv } from "./lib/registry-hash.mjs";
import { precompress } from "./lib/precompress.mjs";
import { firstVisits, tooMuch } from "./lib/first-visit.mjs";
import { pagesWithoutScripts } from "./lib/export-pages.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, cwd, env) => {
  const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// Metro keeps its cache in the temporary folder. Two copies of the repository on one machine shared it, and an export then came out with pages that load no script, or looked for files of the other copy
// (22 Dec). So each copy has a temporary folder of its own.
const tmp = path.join(
  os.tmpdir(),
  `vyre-export-${crypto.createHash("sha256").update(repo).digest("hex").slice(0, 12)}`,
);
fs.mkdirSync(tmp, { recursive: true });
run(
  "npx",
  ["expo", "export", "--platform", "web", "--output-dir", "dist"],
  path.join(repo, "apps/app"),
  exportEnv({ TMPDIR: tmp, TMP: tmp, TEMP: tmp }),
);
const blank = pagesWithoutScripts(path.join(repo, "apps/app/dist"));
if (blank.length) {
  console.error(
    `The export is not usable: ${blank.length} pages load no script and would stay blank, for example ${blank[0]}. Remove ${tmp} and export again.`,
  );
  process.exit(1);
}
// what a first visit asks for, counted: it had grown to 250 files, one after the other
const visits = firstVisits(path.join(repo, "apps/app/dist"));
console.log(`first visit: ${visits.map((v) => `${v.name} ${v.files.length} files`).join(", ")}`);
const over = tooMuch(visits);
if (over.length) {
  console.error(`The export is not usable, a first visit would be slow.\n${over.join("\n")}`);
  process.exit(1);
}
run(
  process.execPath,
  [path.join(repo, "scripts/shots/registry-hash-in-bundle.mjs"), path.join(repo, "apps/app/dist")],
  repo,
  process.env,
);
// the text files of the export, compressed once here (brotli and gzip beside each file): the server hands those bytes to a browser that accepts them
const packed = precompress(path.join(repo, "apps/app/dist"));
console.log(
  `precompressed ${packed.files} files: ${(packed.raw / 1048576).toFixed(1)} MB raw, ${(packed.br / 1048576).toFixed(1)} MB brotli, ${(packed.gz / 1048576).toFixed(1)} MB gzip`,
);
