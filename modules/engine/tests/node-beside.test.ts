// What the default walls open around Node (sandbox-default.ts): Node's own file, and an AI program that sits beside it by the folder of that program. Never a whole disk or a home.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cliInstallRoots, defaultSandbox } from "../sandbox-default.ts";
import { homeDenies } from "../../../sandbox/src/engine-access.ts";

/** A home with Node at `node` and, when asked, a Claude Code installed next to it by npm. PATH and HOME are this home's until the test ends. */
function home(t: TestContext, node: string, claude: boolean) {
  const root = fs.realpathSync(fs.mkdtempSync("/var/tmp/vyre-node-beside-"));
  const dana = path.join(root, "dana");
  const file = path.join(dana, node);
  const bin = path.dirname(file);
  const pkg = path.join(path.dirname(bin), "lib", "node_modules", "@anthropic-ai", "claude-code");
  for (const d of [bin, pkg, path.join(root, "data")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(file, "", { mode: 0o755 });
  if (claude) {
    fs.writeFileSync(path.join(pkg, "cli.js"), "", { mode: 0o755 });
    fs.symlinkSync(path.join(pkg, "cli.js"), path.join(bin, "claude"));
  }
  const was = { PATH: process.env["PATH"], HOME: process.env["HOME"] };
  process.env["PATH"] = `${bin}:/usr/bin:/bin`;
  process.env["HOME"] = dana;
  t.after(() => {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, dana, file, bin, pkg, data: path.join(root, "data") };
}
async function opened(t: TestContext, platform: "linux" | "darwin", w: { data: string; file: string }) {
  const d = await defaultSandbox({ dataDir: w.data, platform, node: w.file, bwrapPaths: ["/bin/sh"] });
  t.after(() => d.close());
  const s = d.plan.sandbox as { kind: string; programRead?: readonly string[]; fixed?: readonly string[] };
  assert.equal(s.kind, platform === "linux" ? "bwrap" : "seatbelt");
  return { read: s.programRead ?? [], fixed: s.fixed ?? [] };
}

for (const platform of ["linux", "darwin"] as const) {
  test(`${platform}: Node in ~/bin does not open the home, with Claude Code beside it or without`, async (t) => {
    for (const claude of [false, true]) {
      const w = home(t, "bin/node", claude);
      const { read } = await opened(t, platform, w);
      for (const p of read) assert.ok(!`${w.dana}/`.startsWith(`${p}/`), `${p} holds the home`);
      if (claude) assert.ok(read.some((p) => w.pkg === p || w.pkg.startsWith(`${p}/`)), `Claude Code can read its own program: ${read.join(" ")}`);
    }
  });

  test(`${platform}: with no AI program beside it, no folder of Node's is opened`, async (t) => {
    const w = home(t, "tools/node-v24/bin/node", false);
    const { read } = await opened(t, platform, w);
    for (const p of read) assert.ok(p === w.file || !w.file.startsWith(`${p}/`), `${p} is open`);
  });

  test(`${platform}: with one beside it, that install is opened and nothing above it`, async (t) => {
    const w = home(t, "tools/node-v24/bin/node", true);
    const { read } = await opened(t, platform, w);
    assert.ok(read.includes(path.join(w.dana, "tools", "node-v24")), read.join(" "));
    assert.ok(!read.includes(path.join(w.dana, "tools")));
  });
}

for (const platform of ["linux", "darwin"] as const)
  test(`${platform}: an AI program installed in the folder that Vyre's data is in does not open the data`, async (t) => {
    const w = home(t, "vyre/bin/node", true);
    const data = path.join(w.dana, "vyre", "data");
    fs.mkdirSync(data);
    const { read } = await opened(t, platform, { file: w.file, data });
    for (const p of read) assert.ok(!data.startsWith(`${p}/`) && p !== data, `${p} holds the data`);
    assert.ok(read.includes(w.pkg), "the program itself is open");
  });

test("darwin: Node's file and a folder that is Node's alone are never written; a folder it shares with other tools is not closed", async (t) => {
  const own = home(t, "tools/node-v24/bin/node", false);
  assert.deepEqual((await opened(t, "darwin", own)).fixed, [own.file, path.join(own.dana, "tools", "node-v24")]);
  const inHome = home(t, "bin/node", false);
  assert.deepEqual((await opened(t, "darwin", inHome)).fixed, [inHome.file]);
  const shared = home(t, ".local/bin/node", false);
  assert.deepEqual((await opened(t, "darwin", shared)).fixed, [shared.file]);
});

test("an AI program's folder is never a whole system folder, or the home of anybody on this computer", () => {
  for (const at of ["/opt/bin/claude", "/home/tom/bin/claude", "/Users/tom/bin/claude", "/root/bin/claude", "/var/bin/claude", "/srv/bin/claude", "/etc/claude", "/home/dana/.local/bin/claude"]) {
    const got = cliInstallRoots({ PATH: path.dirname(at) }, "/home/dana", (p) => p === at, (p) => p);
    for (const p of got) assert.ok(!["/", "/opt", "/home", "/home/tom", "/Users", "/Users/tom", "/root", "/var", "/srv", "/etc", "/home/dana", "/home/dana/.local"].includes(p), `${at} opens ${p}`);
  }
});

// A Mac keeps other programs' data in ~/.local/share and in the var and etc of Homebrew: databases, settings with passwords, sign-ins. The walls open the programs there and nothing else.
test("darwin: the folders that hold other programs' data stay closed, the programs open", async (t) => {
  const w = home(t, "tools/node-v24/bin/node", false);
  const { read } = await opened(t, "darwin", w);
  const open = (p: string): boolean => read.some((r) => p === r || p.startsWith(`${r}/`));
  for (const p of [
    path.join(w.dana, ".local", "share", "opencode", "auth.json"),
    path.join(w.dana, ".local", "state", "x"),
    "/opt/homebrew/var/postgres/x", "/usr/local/var/postgres/x",
    "/opt/homebrew/etc/redis.conf", "/usr/local/etc/redis.conf",
  ])
    assert.ok(!open(p), `${p} is open: ${read.join(" ")}`);
  for (const p of [
    path.join(w.dana, ".local", "bin", "tool"),
    "/opt/homebrew/bin/git", "/opt/homebrew/opt/icu4c/lib/x", "/opt/homebrew/Cellar/x", "/opt/homebrew/etc/openssl@3/openssl.cnf",
    "/usr/local/bin/git", "/usr/local/lib/node_modules/x", "/usr/local/Cellar/x",
  ])
    assert.ok(open(p), `${p} is closed`);
});

test("other programs' sign-ins under ~/.local/share stay closed, also where the tools there are open", () => {
  const closed = homeDenies("/Users/dana", "darwin");
  for (const p of ["opencode", "uv/credentials", "lftp", "tailscale"]) assert.ok(closed.includes(`/Users/dana/.local/share/${p}`), p);
});
