// The name its owner gave this computer, and an id this install keeps, so the Space can tell that two sign-ins came from one computer.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** macOS keeps the owner's words ("Ivan's MacBook Pro") apart from the network name; elsewhere the host name is the name. */
export function computerName(): string {
  if (process.platform === "darwin") {
    try {
      const name = execFileSync("scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 2000 }).trim();
      if (name) return name;
    } catch {
      return os.hostname();
    }
  }
  return os.hostname();
}

const ID = /^[0-9a-f-]{36}$/;
/** Made once and kept in the data folder. Nothing about the machine or its owner is in it. Undefined when the folder cannot be written: the Space then does not guess. */
export function computerId(dataDir: string): string | undefined {
  const file = path.join(dataDir, "computer-id");
  try {
    const had = readFileSync(file, "utf8").trim();
    if (ID.test(had)) return had;
  } catch (error) {
    // A missing file only means it is not made yet. Any other fault would give this computer a second id.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
  }
  try {
    const made = globalThis.crypto.randomUUID();
    writeFileSync(file, made, { mode: 0o600 });
    return made;
  } catch {
    return undefined;
  }
}
