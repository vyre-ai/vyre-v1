// A temporary folder of its own for one test file, removed when the file ends. Tests make folders in the temporary folder and do not remove them:
// by 25 Dec 2026 one build machine held 66,000 of them, 37 GB, and its full disk stopped every check.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Caches that many files share on purpose, and pictures a person looks at afterwards, stay where they are: each is linked into the folder.
const KEPT = [
  `tsx-${process.getuid?.() ?? 0}`,
  "tsc-cache-v1",
  "seed-cache-v1",
  "metro-cache",
  "vyre-models",
  "vyre-chrome-shots",
  "vyre-chrome-e2e-shots",
  "vyre-chrome-agent-shots",
  "ownerwalk-shots",
  "v2-faces",
];

const live = new Set();
let wired = false;

const remove = (dir) => {
  live.delete(dir);
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch (e) {
    process.stderr.write(`could not remove ${dir}: ${e.message}\n`);
  }
};

/** env for one test file, with TMPDIR set to a new folder, and drop() to remove that folder.
 *  Linux only: a Mac temporary path is already long, and a socket path below one more folder can pass the system limit. */
export function ownTmp(env, platform = process.platform) {
  if (platform !== "linux") return { env, drop: () => {} };
  if (!wired) {
    wired = true;
    process.on("exit", () => [...live].forEach(remove)); // a runner stopped half way leaves nothing either
  }
  const base = env.TMPDIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, "t-")); // a short name, for the socket paths made below it
  live.add(dir);
  for (const name of KEPT) {
    const shared = path.join(base, name);
    try {
      fs.mkdirSync(shared, { recursive: true });
      fs.symlinkSync(shared, path.join(dir, name));
    } catch (e) {
      process.stderr.write(`no shared ${name}: ${e.message}\n`);
    }
  }
  return { env: { ...env, TMPDIR: dir }, drop: () => remove(dir) };
}
