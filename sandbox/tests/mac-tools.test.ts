// Apple's developer tools for an engine on a Mac: git, make, clang and python start from the folder the Mac has chosen. That folder can be read and never changed, and it never opens a closed one.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { engineAccess, macDeveloperTools, seatbeltProfile } from "../src/index.ts";

const onMac = process.platform === "darwin";

/** A made-up Mac: nothing in it but what a test puts there. */
function mac(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(onMac ? os.homedir() : os.tmpdir(), "vyre-tools-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (p: string): string => path.join(root, p);
  const dir = (p: string): string => {
    fs.mkdirSync(at(p), { recursive: true });
    return at(p);
  };
  const choose = (p: string): void => {
    dir("var/db");
    fs.rmSync(at("var/db/xcode_select_link"), { force: true });
    fs.symlinkSync(at(p), at("var/db/xcode_select_link"));
  };
  return { root, at, dir, choose };
}
const XCODE = "Applications/Xcode.app/Contents";
const SMALL = "Library/Developer/CommandLineTools";
const LICENCE = "Library/Preferences/com.apple.dt.Xcode.plist";

test("nothing chosen: Xcode where it normally is, else the Command Line Tools, else nothing", (t) => {
  const m = mac(t);
  assert.deepEqual(macDeveloperTools([], m.root), []);
  m.dir(SMALL);
  assert.deepEqual(macDeveloperTools([], m.root), [m.at(SMALL)]);
  m.dir(`${XCODE}/Developer`);
  assert.deepEqual(macDeveloperTools([], m.root), [m.at(XCODE)]);
  m.dir("Library/Preferences");
  fs.writeFileSync(m.at(LICENCE), "");
  assert.deepEqual(macDeveloperTools([], m.root), [m.at(XCODE), m.at(LICENCE)], "with the file that says the licence was accepted");
});

test("what the Mac has chosen comes first: Xcode under another name, or the small tools beside Xcode", (t) => {
  const m = mac(t);
  m.dir(`${XCODE}/Developer`);
  m.dir(SMALL);
  m.dir("Applications/Xcode-beta 27.app/Contents/Developer");
  m.choose("Applications/Xcode-beta 27.app/Contents/Developer");
  assert.deepEqual(macDeveloperTools([], m.root), [m.at("Applications/Xcode-beta 27.app/Contents")]);
  m.choose(SMALL);
  assert.deepEqual(macDeveloperTools([], m.root), [m.at(SMALL)]);
});

test("a chosen folder that is not Apple's shape, or touches a closed folder by any name, opens nothing", (t) => {
  const m = mac(t);
  m.dir("Users/dana");
  m.choose("Users/dana");
  assert.deepEqual(macDeveloperTools([], m.root), [], "not a developer folder");
  m.dir("data/X.app/Contents/Developer");
  m.dir("Applications/Y.app/Contents/Developer/vault");
  fs.symlinkSync(m.at("data"), m.at("other"));
  fs.symlinkSync(m.at("Applications/Y.app/Contents/Developer/vault"), m.at("keys"));
  m.choose("data/X.app/Contents/Developer");
  for (const closed of [m.at("data"), m.at("DATA"), m.at("other")]) assert.deepEqual(macDeveloperTools([closed], m.root), [], closed);
  // the link names an open place, which leads into the closed one
  fs.symlinkSync(m.at("data/X.app"), m.at("Applications/Link.app"));
  m.choose("Applications/Link.app/Contents/Developer");
  assert.deepEqual(macDeveloperTools([m.at("data")], m.root), []);
  m.choose("Applications/Y.app/Contents/Developer");
  for (const closed of [m.at("Applications/Y.app/Contents/Developer/vault"), m.at("keys")])
    assert.deepEqual(macDeveloperTools([closed], m.root), [], `holds ${closed}`);
  assert.deepEqual(macDeveloperTools([m.at("Applications/Z.app")], m.root), [m.at("Applications/Y.app/Contents")], "a closed folder beside it is no reason");
});

function rules(m: ReturnType<typeof mac>, folders: string[]): string {
  const home = m.dir("Users/dana");
  const work = m.dir("data/work");
  const access = engineAccess({ where: "own", home, dataDir: m.at("data"), platform: "darwin", folders: folders.map(m.at), own: [work], exists: fs.existsSync });
  return seatbeltProfile({ mounts: [{ host: work, mode: "rw" }] } as Parameters<typeof seatbeltProfile>[0], { proxyPort: 9, access: { ...access, tools: macDeveloperTools(access.deny, m.root) } });
}

test("in the rules: read, never written after anything that opens, and the folders above are held", (t) => {
  const m = mac(t);
  m.dir(`${XCODE}/Developer`);
  const lines = rules(m, ["Applications"]).split("\n");
  const opened = lines.findIndex((l) => l.startsWith("(allow file-read* file-write* ") && l.includes(`"${m.at("Applications")}"`));
  const read = lines.indexOf(`(allow file-read* (subpath "${m.at(XCODE)}"))`);
  const shut = lines.indexOf(`(deny file-write* (subpath "${m.at(XCODE)}"))`);
  assert.ok(opened > 0 && read > opened && shut > opened, `${opened} ${read} ${shut}`);
  const held = lines.find((l) => l.startsWith("(deny file-write-unlink file-clone "));
  for (const p of ["Applications", "Applications/Xcode.app"]) assert.ok(held?.includes(`(literal "${m.at(p)}")`), p);
});

test("a real turn: the tools are read and run, and can not be changed, removed or moved away, also with their folder added", { skip: onMac ? false : "needs a Mac" }, (t) => {
  const m = mac(t);
  m.dir(`${XCODE}/Developer`);
  m.dir("Applications/Other.app");
  fs.writeFileSync(m.at(`${XCODE}/Developer/tool`), "#!/bin/sh\necho RAN\n", { mode: 0o755 });
  for (const folders of [[], ["Applications"]]) {
    const r = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-p", rules(m, folders), "--", "/bin/sh", "-c", `cd "$A"; Xcode.app/Contents/Developer/tool; echo x >> Xcode.app/Contents/Developer/tool; touch Xcode.app/Contents/new; chmod 777 Xcode.app/Contents/Developer/tool; rm -rf Xcode.app; mv Xcode.app moved.app; touch Other.app/free; true`],
      { cwd: m.at("data/work"), encoding: "utf8", env: { PATH: "/usr/bin:/bin", A: m.at("Applications") } },
    );
    assert.match(r.stdout, /^RAN$/m, r.stderr);
    assert.equal(fs.readFileSync(m.at(`${XCODE}/Developer/tool`), "utf8"), "#!/bin/sh\necho RAN\n");
    assert.deepEqual(fs.readdirSync(m.at(XCODE)), ["Developer"]);
    assert.equal(fs.statSync(m.at(`${XCODE}/Developer/tool`)).mode & 0o777, 0o755);
    assert.equal(fs.existsSync(m.at("Applications/Other.app/free")), folders.length > 0, "the rest of an added folder stays open");
  }
});
