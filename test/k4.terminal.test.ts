// Law K4, part two: an agent's terminal command, and the named exception of a vendor program's own sign-in files. Shared: k4-helpers.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { placeCredentialFiles } from "../modules/engine/credential-files.ts";
import { workspaceContainerConfig, reviewWorkspaceConfig } from "../modules/terminal/workspace.ts";
import { handlers } from "../modules/terminal/impl.ts";
import { bindHost, bindKit, bindValues, commandsOf, ensure, REAL_KIT } from "../modules/terminal/projections.ts";
import { fakeHost, fakeValues, harness, reset } from "../modules/terminal/fixtures/harness.ts";
import type { Harness } from "../modules/terminal/fixtures/harness.ts";
import { SECRET, holds, ITEM, HANDLE } from "./k4-helpers.ts";

// ---- path 4: a terminal command. The module hands the machine an environment for one command; that environment is the command's process.

const AGENT = { kind: "agent" as const, id: "agt_k4" };
async function terminalRun(allow: string[], o: { hosts?: string[]; canEdge?: boolean } = {}) {
  reset();
  const hn: Harness = harness();
  const host = fakeHost({});
  bindHost({ ...host.host, canEdge: async () => o.canEdge === true } as typeof host.host);
  bindKit(REAL_KIT);
  bindValues({
    async lookup(handle) {
      return handle === HANDLE
        ? {
            kind: "value" as const,
            itemId: ITEM,
            value: SECRET,
            spaceOnly: false,
            injectIntoDeployments: false,
            ...(o.hosts ? { allowedHosts: o.hosts } : {}),
          }
        : { kind: "unknown" as const };
    },
  });
  ensure(hn.ctx.db);
  hn.ctx.db.run(
    "INSERT OR REPLACE INTO terminal_rules (person_id, allow, ask, deny, folders, updated_at) VALUES (?, ?, '[]', '[]', '[]', 0)",
    "usr_dana",
    JSON.stringify(allow),
  );
  let refused = "";
  let r: { terminalId: string; output: string } | undefined;
  try {
    r = (await (handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<never>>)["terminal.run"]!(
      hn.as(AGENT, "usr_dana"),
      {
        command: `curl -H 'Authorization: ${HANDLE}' https://api.example.com`,
        idempotencyKey: `idem_k4_${allow.length}_${Math.random()}`,
      },
    )) as never;
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
  }
  const sent = host.calls.filter((c) => c.op === "run").at(-1)?.args as
    | { command?: string; env?: Record<string, string>; edge?: unknown }
    | undefined;
  return { hn, host, r, refused, sent };
}
const everywhere = (x: Awaited<ReturnType<typeof terminalRun>>, extra = ""): string =>
  JSON.stringify(x.host.calls.map((c) => ({ ...(c.args as object), edge: undefined }))) +
  JSON.stringify(x.hn.emitted) +
  JSON.stringify(x.hn.logged) +
  x.refused +
  JSON.stringify(x.r ?? "") +
  (x.r ? JSON.stringify(commandsOf(x.hn.db, x.r.terminalId)) : "") +
  extra;

test("K4 terminal path: an agent's command that names a handle and that no person's rule names is not run, and nothing holds the value", async () => {
  const x = await terminalRun([]);
  assert.match(x.refused, /runs only when you have allowed that command/);
  assert.equal(x.sent, undefined, "the machine was asked to run nothing");
  assert.equal(holds(everywhere(x)), false, "no call, event, log or error holds the value");
});

test("K4 terminal path: a key whose item allows hosts, in a workspace the edge reaches, is a placeholder: the command's environment, line and records hold no value (a person's rule still allowed the command)", async () => {
  const x = await terminalRun(["curl"], { hosts: ["api.example.com"], canEdge: true });
  assert.equal(x.refused, "");
  assert.equal(
    x.sent?.edge !== undefined,
    true,
    "the machine was given the key as an edge key for the command's own proxy",
  );
  assert.equal(
    holds(JSON.stringify(x.sent?.env ?? {})),
    false,
    "the environment of the command's process holds no value",
  );
  assert.equal(holds(x.sent?.command ?? ""), false, "nor does its command line");
  assert.equal(holds(everywhere(x)), false, "nor the record of the command, an event, a log or an error");
});

test(
  "K4 terminal path: a key with no allowed hosts, in a command a person allowed, is run with no value in its environment",
  {
    todo: "KNOWN GAP: a key with no allowed hosts (a database password, ssh) cannot be a placeholder; an allowed command holds it while it runs",
  },
  async () => {
    const x = await terminalRun(["curl"]);
    assert.equal(
      holds(JSON.stringify(x.sent?.env ?? {})),
      false,
      "the environment of the command's process holds no value",
    );
  },
);

// ---- the named exception: a vendor program's own sign-in files

test("K4 named exception, sign-in files: they are in the vendor program's own home only, 0600 in 0700 folders, removed when it ends, and no agent workspace has a path to them", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "k4-signin-"));
  try {
    const cwd = path.join(data, "work", "usr_k4", "thr_k4", "agt_k4");
    fs.mkdirSync(cwd, { recursive: true });
    const files = JSON.stringify({ ".codex/auth.json": JSON.stringify({ tokens: { access_token: SECRET } }) });
    const placed = placeCredentialFiles(data, cwd, files);
    const where: string[] = [];
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (fs.readFileSync(f, "utf8").includes(SECRET)) where.push(f);
      }
    };
    walk(data);
    assert.equal(where.length, 1, "the sign-in is in one place");
    assert.equal(where[0]!.includes(`${path.sep}work${path.sep}`), false, "not in the work folder the agent writes in");
    assert.equal(fs.statSync(where[0]!).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(where[0]!)).mode & 0o777, 0o700);
    placed.release();
    walk(data);
    assert.equal(
      where.filter((f) => fs.existsSync(f) && fs.readFileSync(f, "utf8").includes(SECRET)).length,
      0,
      "removed when the process ends",
    );
    // an agent workspace is a container with named volumes only: no host path, so nothing of the engine's home is in it
    const cfg = workspaceContainerConfig(
      "agt_k4",
      "vyre/agent-workspace:1",
      { projects: ["prj_a"] },
      { owner: "spc_1" },
    );
    for (const b of cfg.HostConfig.Binds)
      assert.match(b, /^vyre-ws[a-z]*-/, `a workspace bind is a named volume: ${b}`);
    assert.deepEqual(reviewWorkspaceConfig(cfg, "agt_k4"), []);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});
