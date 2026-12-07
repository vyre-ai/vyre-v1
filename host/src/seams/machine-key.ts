// A secret that belongs to this machine and not to the Space's data (rc.49, ruling 87: the Vault key survives a restart). On a server the installer gives vyred a folder of its own (VYRE_KEY_DIR: a Docker volume,
// so on a Mac it lives inside the VM and never in the folder shared from the Mac), readable by the daemon's user only. The wrap secret is kept there, so a copy of the data folder (a backup, a copied disk,
// a shared folder) carries the sealed wraps but not the secret that opens them. With no folder set (a person's own computer, tests) the file stays in the data folder, as before.
import fs from "node:fs";
import path from "node:path";

const valid = (t: string): boolean => /^[0-9a-f]{32,}$/.test(t);
const read = (file: string): string | null => {
  try {
    const t = fs.readFileSync(file, "utf8").trim();
    return valid(t) ? t : null;
  } catch {
    return null;
  }
};
const fresh = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
/** Overwrite with zeros, then remove: a copy of a secret that must not stay in the data folder. */
function shred(file: string): void {
  try {
    const n = fs.statSync(file).size;
    fs.writeFileSync(file, Buffer.alloc(n));
  } catch {
    /* already gone */
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

/**
 * The hex secret called `name`. With `keyDir`: read from there; one found in the data folder from an earlier release moves there (same value, so wraps made before keep opening) and the data folder's copy is
 * shredded; none anywhere makes a new one. Without `keyDir`: the data folder's file, made at the first start (mode 600). Throws when `keyDir` cannot be written: the secret is never put back in the data folder.
 */
export function machineKey(o: { dataDir: string; keyDir?: string | undefined; name: string }): string {
  const old = path.join(o.dataDir, o.name);
  if (!o.keyDir) {
    const t = read(old);
    if (t) return t;
    const n = fresh();
    fs.writeFileSync(old, `${n}\n`, { mode: 0o600 });
    return n;
  }
  const file = path.join(o.keyDir, o.name);
  fs.mkdirSync(o.keyDir, { recursive: true, mode: 0o700 });
  let t = read(file);
  const carried = read(old);
  if (!t) {
    t = carried ?? fresh();
    fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
    if (read(file) !== t) throw new Error(`${o.name}: the key folder did not keep the secret`);
  }
  if (fs.existsSync(old)) shred(old);
  return t;
}
