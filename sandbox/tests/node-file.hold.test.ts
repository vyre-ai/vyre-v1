// The Node that runs a wall is one file. Seen from inside, the folder it sits in is not there: with Node in ~/bin that folder's parent is the whole home, and with /bin/node it is the whole disk.
// And it stays as it is, also where the tools' folders around it are open for writing: the next thing that starts with it runs outside the walls. Throwaway copies only, never this computer's own Node.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { engineAccess, seatbeltProfile } from "../src/index.ts";
import { bwrapWallCommand } from "../src/net/index.ts";

const works = spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "/bin/true"]).status === 0;
const linux: string | false = works ? false : "needs bubblewrap";
const onMac: string | false = process.platform === "darwin" ? false : "needs a Mac";

/** A home with a Node of its own at `at`, a small program that says NODE, and things around it nobody opened. */
function place(t: TestContext, at: string) {
  // not under /tmp: the wall has an empty one of its own there
  const base = process.platform === "darwin" ? os.homedir() : "/var/tmp";
  const root = fs.realpathSync(fs.mkdtempSync(path.join(base, "vyre-node-file-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dana = path.join(root, "dana");
  const node = path.join(dana, at);
  const data = path.join(dana, "vyre-data");
  const work = path.join(data, "work", "usr_dana", "thr_1");
  for (const d of [work, path.dirname(node), path.join(dana, "papers")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(node, "#!/bin/sh\necho NODE\n", { mode: 0o755 });
  for (const f of [path.join(dana, "papers", "letter"), path.join(path.dirname(node), "beside"), path.join(data, "vault.sqlite")]) fs.writeFileSync(f, "HUSH");
  return { root, dana, node, data, work };
}

function bwrapArgs(w: { data: string; work: string; dana: string }, node: string, o: { own?: boolean; programs?: string[] } = {}): string[] {
  const access = o.own ? engineAccess({ where: "own", home: w.dana, dataDir: w.data, platform: "linux", own: [w.work], folders: [], exists: fs.existsSync }) : undefined;
  return bwrapWallCommand(
    { id: "vyre-sbx-dana", person: "usr_dana", kind: "bwrap", mounts: [{ host: w.work, mode: "rw" }], egressHosts: [] },
    { work: [path.join(w.data, "work")], scratch: [] },
    ["/bin/true"],
    { wallDir: "/tmp", node, ...(access ? { access } : {}), ...(o.programs ? { programRead: o.programs } : {}) },
  ).args;
}
/** The same walls, with a shell where the engine would be. */
function inBwrap(args: string[], script: string): string {
  const r = spawnSync("bwrap", [...args.slice(0, args.indexOf("--chdir")), "--chdir", "/", "--", "/bin/sh", "-c", script], { encoding: "utf8" });
  assert.equal(r.error, undefined);
  return r.stdout + r.stderr;
}

for (const at of ["bin/node", "node", "tools/node-v24/bin/node"])
  test(`Linux: Node at ~/${at} is found by its name, and nothing around it is seen`, { skip: linux }, (t) => {
    const w = place(t, at);
    const out = inBwrap(bwrapArgs(w, w.node), `node; ${w.node}; grep -rs HUSH ${w.root}; ls -A ${path.dirname(w.node)}; echo x > ${w.node}; echo x > ${path.dirname(w.node)}/new; echo RAN`);
    assert.match(out, /^NODE\nNODE\n/, out);
    assert.match(out, /RAN/);
    assert.doesNotMatch(out, /HUSH|beside/, out);
    assert.match(fs.readFileSync(w.node, "utf8"), /NODE/);
  });

test("Linux: a Node reached through a link is found too, and nothing around either of them is seen", { skip: linux }, (t) => {
  const w = place(t, "tools/node-v24/bin/node");
  fs.symlinkSync(path.join(w.dana, "tools", "node-v24"), path.join(w.dana, "current"));
  const out = inBwrap(bwrapArgs(w, path.join(w.dana, "current", "bin", "node")), `node; grep -rs HUSH ${w.root}; echo RAN`);
  assert.equal(out, "NODE\nRAN\n");
});

for (const p of ["/bin/node", "/usr/bin/node", "/usr/local/bin/node"])
  test(`Linux: ${p} opens nothing more than the system's own folders`, (t) => {
    const w = place(t, "node");
    const args = bwrapArgs(w, p);
    const seen = args.flatMap((x, i) => (/^--(ro-)?bind(-try)?$/.test(x) ? [args[i + 1]!] : []));
    assert.ok(!seen.includes("/"), seen.join(" "));
    assert.ok(seen.every((s) => s === w.work || s === "/tmp" || s === "/usr" || s.startsWith("/usr/") || s.startsWith("/etc/") || s.startsWith("/bin/") || s === "/dev/null" || s.includes("identity")), seen.join(" "));
  });

test("Linux: an AI program's own folder beside Node opens when it is named, and Node still starts", { skip: linux }, (t) => {
  const w = place(t, "tools/bin/node");
  const pkg = path.join(w.dana, "tools", "lib", "claude");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "cli"), "PROGRAM");
  const out = inBwrap(bwrapArgs(w, w.node, { programs: [pkg] }), `node; cat ${pkg}/cli; echo; grep -rs HUSH ${w.root}; echo RAN`);
  assert.equal(out, "NODE\nPROGRAM\nRAN\n");
});

test("Linux: on the person's own computer Node is never changed, replaced or moved, and tools beside it still install", { skip: linux }, (t) => {
  const w = place(t, ".nvm/versions/node/v24/bin/node");
  const v = path.join(w.dana, ".nvm", "versions", "node", "v24");
  const out = inBwrap(
    bwrapArgs(w, w.node, { own: true }),
    `echo x > ${w.node}; rm -f ${w.node}; echo x > ${v}/bin/n && mv ${v}/bin/n ${w.node}; mv ${v}/bin ${v}/b2; mv ${v} ${v}-old; mv ${w.dana}/.nvm/versions ${w.dana}/.nvm/v2; echo tool > ${v}/bin/tool && echo FINE; ${w.node}`,
  );
  assert.match(out, /FINE\nNODE/, out);
  assert.match(fs.readFileSync(w.node, "utf8"), /NODE/);
  assert.equal(fs.readFileSync(path.join(v, "bin", "tool"), "utf8"), "tool\n");
});

/** One turn on a Mac: the rules an engine gets, with a shell where the engine would be. */
function mac(w: { dana: string; data: string; work: string }, fixed: string[], programRead: string[]) {
  const access = engineAccess({ where: "own", home: w.dana, dataDir: w.data, platform: "darwin", own: [w.work], folders: [], exists: fs.existsSync });
  const rules = seatbeltProfile({ mounts: [{ host: w.work, mode: "rw" }] } as Parameters<typeof seatbeltProfile>[0], { proxyPort: 9, access, programRead, fixed });
  const turn = (script: string): string => {
    const r = spawnSync("/usr/bin/sandbox-exec", ["-p", rules, "--", "/bin/sh", "-c", script], { cwd: w.work, encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    assert.equal(r.error, undefined);
    return r.stdout + r.stderr;
  };
  return { rules, turn };
}

test("Mac: Node starts, and nothing around it is read", { skip: onMac }, (t) => {
  const w = place(t, "node-24/bin/node");
  const out = mac(w, [w.node], [w.node]).turn(`${w.node}; cat ${w.node} | tail -1; grep -rs HUSH ${w.root}; echo RAN`);
  assert.match(out, /NODE\necho NODE\n/, out);
  assert.match(out, /RAN/);
  assert.doesNotMatch(out, /HUSH/, out);
});

test("Mac: Node and its folder are never changed, replaced, moved or removed, and tools elsewhere still install", { skip: onMac }, (t) => {
  const w = place(t, ".nvm/versions/node/v24/bin/node");
  const v = path.join(w.dana, ".nvm", "versions", "node", "v24");
  const m = mac(w, [w.node, v], [w.node]);
  const out = m.turn(
    `echo x > ${w.node}; echo x > ${v}/bin/npm; echo x > ${w.dana}/.nvm/n; mv ${w.dana}/.nvm/n ${w.node}; mv ${v}/bin ${v}/b2; mv ${v} ${v}-old; mv ${w.dana}/.nvm ${w.dana}/.local; mv ${w.dana}/.nvm/versions ${w.dana}/.nvm/v2; rm -rf ${v}; echo x > ${w.dana}/.nvm/tool && echo FINE; ${w.node}`,
  );
  assert.match(out, /FINE\nNODE/, out);
  assert.match(fs.readFileSync(w.node, "utf8"), /NODE/);
  assert.deepEqual(fs.readdirSync(path.join(v, "bin")).sort(), ["beside", "node"]);
});

test("Mac, in the rules: Node is closed for writing after everything that opens the tools' folders", (t) => {
  const w = place(t, ".nvm/versions/node/v24/bin/node");
  const lines = mac(w, [w.node], [w.node]).rules.split("\n");
  const shut = lines.findIndex((l) => l.startsWith("(deny file-write* ") && l.includes(`(subpath "${w.node}")`));
  const open = lines.findIndex((l) => l.startsWith("(allow file-read* file-write* ") && l.includes(path.join(w.dana, ".nvm")));
  assert.ok(open >= 0 && shut > open, `${open} ${shut}`);
});
