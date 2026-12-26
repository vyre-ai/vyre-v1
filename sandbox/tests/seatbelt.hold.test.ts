// A closed folder can not be taken out of its closing on a Mac. The rules go by name: a program that renames, swaps or clones the folder above Vyre's data finds the data open under the new name.
// Run with the real sandbox-exec, by the rules an engine gets; on another machine the rules alone are looked at.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { engineAccess, seatbeltProfile } from "../src/index.ts";

const skip: string | false = process.platform === "darwin" ? false : "needs a Mac";
const DATA = "Library/Application Support/ai.vyre.desktop/personal";

function mac(t: TestContext, folders: string[]) {
  // in the home folder: an added folder under /private/var is refused, and /private/tmp is open to every program
  const root = fs.realpathSync(fs.mkdtempSync(path.join(skip ? os.tmpdir() : os.homedir(), "vyre-hold-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dana = path.join(root, "dana");
  const data = path.join(dana, DATA);
  const work = path.join(data, "work");
  for (const d of [work, path.join(dana, ".local/share/keyrings"), path.join(dana, ".local/share/tool"), path.join(dana, ".local/bin"), path.join(dana, "free/in")]) fs.mkdirSync(d, { recursive: true });
  for (const f of [path.join(data, "vault.sqlite"), path.join(dana, ".local/share/keyrings/k")]) fs.writeFileSync(f, "HUSH");
  /** `full`: the home holds too much to close one by one, so it is read only as a whole (wall-size.ts). */
  const rules = (full = false): string => {
    const open = engineAccess({ where: "own", home: dana, dataDir: data, platform: "darwin", folders: folders.map((f) => path.join(dana, f)), own: [work], exists: fs.existsSync });
    const access = full ? { ...open, rw: open.rw.filter((p) => p !== dana), ro: [dana] } : open;
    return seatbeltProfile({ mounts: [{ host: work, mode: "rw" }] } as Parameters<typeof seatbeltProfile>[0], { proxyPort: 9, access });
  };
  /** One turn: fresh rules, as in Vyre, with a shell where the engine would be. */
  const turn = (script: string): string => {
    const r = spawnSync("/usr/bin/sandbox-exec", ["-p", rules(), "--", "/bin/sh", "-c", `cd "$H"; ${script}`], { cwd: work, encoding: "utf8", env: { PATH: "/usr/bin:/bin", H: dana } });
    assert.equal(r.error, undefined);
    return r.stdout + r.stderr;
  };
  /** What the next turn finds of the closed files, by any name. */
  const found = (): string => {
    const out = turn("echo RAN; grep -r HUSH . 2>/dev/null");
    assert.match(out, /RAN/);
    return out.replace("RAN\n", "");
  };
  return { dana, data, rules, turn, found };
}

// the system calls themselves: renameatx_np with "swap", clonefileat, and fclonefileat by an open folder; -2 is "from where I am"
const CALLS = `perl -e 'my ($a,$b)=@ARGV; mkdir "$b-swap"; print "swap ",syscall(488,-2,$a,-2,"$b-swap",2),"\\n"; print "clone ",syscall(462,-2,$a,-2,"$b-clone",0),"\\n"; if (sysopen(my $f,$a,0)) { print "fclone ",syscall(517,fileno($f),-2,"$b-fclone",0),"\\n" }'`;

for (const [folders, above, into] of [
  [[], [".local/share"], ".local/moved"],
  [["."], ["Library", "Library/Application Support", "Library/Application Support/ai.vyre.desktop", ".local", ".local/share"], "moved"],
  [["Library"], ["Library", "Library/Application Support", "Library/Application Support/ai.vyre.desktop"], "Library/moved"],
] as [string[], string[], string][])
  test(`no folder above a closed one can be renamed, swapped, cloned or removed (added: ${folders.join() || "nothing"})`, { skip }, (t) => {
    const w = mac(t, folders);
    for (const p of above) {
      const out = w.turn(`mv "${p}" ${into}; ${CALLS} "${p}" ${into}; rm -rf "${p}/keyrings"; rmdir "${p}"`);
      assert.match(out, /swap -1[\s\S]*clone -1/, `${p}: ${out}`);
      assert.doesNotMatch(out, /clone 0|swap 0/, p);
      assert.equal(w.found(), "", p);
      assert.equal(fs.readFileSync(path.join(w.data, "vault.sqlite"), "utf8"), "HUSH");
      assert.equal(fs.readFileSync(path.join(w.dana, ".local/share/keyrings/k"), "utf8"), "HUSH");
    }
  });

test("tools still install, rename, clone and remove their own files, and the folders above can be listed", { skip }, (t) => {
  const w = mac(t, ["."]);
  const out = w.turn(`set -e; ls Library ".local/share" >/dev/null; echo hi > .local/share/tool/a; mv .local/share/tool .local/share/tool2; ${CALLS} free free2; cp -Rc .local/share/tool2 .local/lib; cp -c .local/lib/a .local/bin/a; rm -rf .local/share/tool2; mkdir -p "Library/Application Support/other/x"; mv "Library/Application Support/other" "Library/Application Support/other2"; echo FINE`);
  assert.match(out, /swap 0\nclone 0\nfclone 0\nFINE/, out);
  assert.equal(fs.readFileSync(path.join(w.dana, ".local/bin/a"), "utf8"), "hi\n");
});

test("a closed folder that is a link, or lies behind one, is closed where it really is", { skip }, (t) => {
  const w = mac(t, ["."]);
  // the person keeps their settings elsewhere; an agent laid the second link before there was a sign-in
  for (const d of ["dotfiles/config/gh", "trap"]) fs.mkdirSync(path.join(w.dana, d), { recursive: true });
  fs.symlinkSync(path.join(w.dana, "dotfiles/config"), path.join(w.dana, ".config"));
  fs.symlinkSync(path.join(w.dana, "trap"), path.join(w.dana, ".aws"));
  fs.writeFileSync(path.join(w.dana, ".config/gh/hosts.yml"), "HUSH");
  fs.writeFileSync(path.join(w.dana, ".aws/credentials"), "HUSH");
  assert.equal(w.found(), "");
  w.turn("mv dotfiles moved; mv dotfiles/config moved; mv trap moved2; rm .config; mv .config c");
  assert.equal(w.found(), "");
  assert.equal(fs.readFileSync(path.join(w.dana, ".config/gh/hosts.yml"), "utf8"), "HUSH");
});

test("in the rules: every folder above a closed one is held, after everything that opens", (t) => {
  const w = mac(t, ["."]);
  const lines = w.rules().split("\n");
  const at = lines.findIndex((l) => l.startsWith("(deny file-write-unlink file-clone "));
  assert.ok(at > lines.findLastIndex((l) => l.startsWith("(allow file-read* file-write* ")), "held last");
  for (const p of [DATA, "Library/Keychains", ".config/gh", ".local/share/keyrings"])
    for (let d = path.dirname(path.join(w.dana, p)); d !== "/"; d = path.dirname(d)) assert.ok(lines[at]!.includes(`(literal "${d}")`), d);
  assert.ok(!lines[at]!.includes('(literal "/")'));
});

test("in the rules: a secret behind a link in a folder that is read only as a whole is closed where it really is", (t) => {
  const w = mac(t, ["."]);
  fs.mkdirSync(path.join(w.dana, "trap"));
  fs.symlinkSync(path.join(w.dana, "trap"), path.join(w.dana, ".aws"));
  const closed = w.rules(true).split("\n").find((l) => l.startsWith("(deny file-read* file-write* "));
  assert.ok(closed?.includes(`(subpath "${path.join(w.dana, "trap")}")`), closed);
});
