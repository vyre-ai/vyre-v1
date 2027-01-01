// A new config file name in the folders that load an agent or run its engine must be decided: does anything there read tools, keys, limits, approvals or accounts from it?
// If it does, add it to POLICY_FILES in lib/policy-files.ts (the input conditions in host/src/daemon/authority-whens.ts then hold an agent that writes it). If not, add it to NOT_POLICY with why.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { POLICY_FILES, isPolicyFile } from "../lib/policy-files.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const FOLDERS = ["modules/agents", "modules/engine", "modules/files/handlers", "agent/src", "lib", "host/src"];

// Read only from an import (plugins.install, plugins.marketplace.add and install.* are authority), a vendor sign-in file the Vault handles, or the Space's own bookkeeping.
const NOT_POLICY: readonly string[] = [
  "../../../generated/registry.json",
  "../../prices.json",
  "folder-servers.json", // Vyre writes it, beside the trusted copy in a folder the chat can read and not change (modules/engine/folder-load.ts); no agent can write it
  "./models-catalog.json",
  "./prices.json",
  ".claude-plugin/marketplace.json",
  ".claude-plugin/plugin.json",
  ".claude/.credentials.json",
  ".codex-plugin/plugin.json",
  ".codex/auth.json",
  ".grok/auth.json",
  ".credentials.json",
  ".json",
  ".vyre-folder.json",
  ".vyre-goal.json",
  ".vyre-skills.json",
  "/.codex/auth.json",
  "agents/openai.yaml",
  "auth.json",
  "chats/channels.json",
  "compute-jobs.json",
  "computer-access.json", // on the person's own computer: which Spaces they said may run commands there (host/src/compute/computer-access.ts); the host keeps it, no agent loader reads it
  "compute-key.json",
  "compute-state.json",
  "config.json",
  "config.toml",
  "credentials.json",
  "files/folders.json",
  "files/index.json",
  "generated/mcp-tools.json",
  "generated/registry.json",
  "home-manifest.json",
  "hooks.json",
  "hooks/hooks.json",
  "host/modules.json",
  "join.json",
  "kit.json",
  "license.json", // the Space's own license state (host/src/license-kv.ts): a license file Vyre signed, sealed boxes and counters; nothing in it names a tool, key, limit, approval or account an agent runs with
  "login.json", // the session `vyre login` got for a terminal (host/src/cli/login.ts): read only by the CLI to sign its own calls, and the server refuses it every yes, no and widening (host/src/terminal-refuse.ts)
  "logins.json",
  "manifest.json",
  "mcp.json",
  "meta.json",
  "package.json",
  "personal-profile.json",
  "pyproject.toml",
  "records/schema.json",
  "restore-tombstones.json",
  "service-account-prod.json",
  "serviceAccount.json",
  "settings.json",
  "signin-files.json", // the names of the sign-in files Vyre placed in a home (modules/engine/credential-files.ts), to clear after a crash; whoever writes a name there gets at most that file of the same home cleared
  "space.json",
  "token.json",
  "tokenizer.json",
  "tombstones.json",
  "vyre.json",
  "vyred.json"
];

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(root + dir)) {
    const rel = `${dir}/${name}`;
    if (statSync(root + rel).isDirectory()) {
      if (!["node_modules", "tests", "fixtures"].includes(name)) sources(rel, out);
    } else if (rel.endsWith(".ts") && !rel.endsWith(".test.ts")) out.push(rel);
  }
  return out;
}

test("every config file name in the loader's folders is decided: a policy file or not", () => {
  const found = new Set<string>();
  for (const file of FOLDERS.flatMap((d) => sources(d)))
    for (const m of readFileSync(root + file, "utf8").matchAll(/["'`]([A-Za-z0-9_./-]*\.(?:toml|ya?ml|ini|conf|cfg|json))["'`]/g)) found.add(m[1]!);
  const undecided = [...found].filter((n) => !isPolicyFile(n) && !NOT_POLICY.includes(n)).sort();
  assert.deepEqual(undecided, [], "decide each: does the loader or engine read tools, keys, limits, approvals or accounts from it?");
});

test("the policy files are the ones the agent loader and the engine read", () => {
  assert.deepEqual([...POLICY_FILES].sort(), [".mcp.json", "agent.toml"]);
  assert.ok(isPolicyFile("Agents/Mira/agent.toml") && isPolicyFile("skills/x/.mcp.json") && isPolicyFile("AGENT.TOML"));
  assert.ok(!isPolicyFile("AGENT.md") && !isPolicyFile("notes.md") && !isPolicyFile("agent.toml.bak") && !isPolicyFile(undefined));
});

test("a file row is written only by the Files handlers that the door holds: no other module inserts or renames one", () => {
  const SQL = /(INSERT INTO files_file\b|UPDATE files_file SET (blob|name|folder_id|deleted_at))/;
  const ALLOWED = new Set(["modules/files/handlers/tree.ts"]);
  const stray: string[] = [];
  for (const file of ["modules", "host/src", "lib", "agent/src", "kernel/src", "sync"].flatMap((d) => sources(d))) if (!ALLOWED.has(file) && SQL.test(readFileSync(root + file, "utf8"))) stray.push(file);
  assert.deepEqual(stray, [], "write a file row through files.write, files.create, files.copy, files.rename, files.move, files.restore or files.restore_version, so the hold on a policy file applies");
});
