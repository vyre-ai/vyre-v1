// A closed folder can not be moved out of its closing. Vyre's data lies in ~/.local/share/vyre on a desktop, and ~/.local is open because tools are installed there. A program that renames ~/.local/share
// would find the data open under the new name in its next turn. Run with the real bubblewrap, by the same arguments an engine gets; without it the arguments alone are looked at.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { engineAccess } from "../src/index.ts";
import { bwrapWallCommand } from "../src/net/index.ts";

const works = spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "/bin/true"]).status === 0;
const skip: string | false = works ? false : "needs bubblewrap";

function home(t: TestContext, o: { folders?: string[]; programs?: (data: string) => string } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/vyre-hold-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dana = path.join(root, "dana");
  const data = path.join(dana, ".local", "share", "vyre");
  const work = path.join(data, "work", "usr_dana", "thr_1");
  for (const d of [work, path.join(data, "engines"), path.join(dana, ".local", "bin"), path.join(dana, ".local", "share", "tool"), path.join(dana, ".config", "git"), path.join(dana, ".config", "gh")])
    fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(data, "vault.sqlite"), "HUSH");
  fs.writeFileSync(path.join(data, "engines", "claude"), "PROGRAM");
  const args = (): string[] => {
    const access = engineAccess({ where: "own", home: dana, dataDir: data, platform: "linux", own: [work], folders: (o.folders ?? []).map((f) => path.join(dana, f)), exists: fs.existsSync });
    return bwrapWallCommand(
      { id: "vyre-sbx-dana", person: "usr_dana", kind: "bwrap", mounts: [{ host: work, mode: "rw" }], egressHosts: [] },
      { work: [path.join(data, "work")], scratch: [] },
      ["/bin/true"],
      { wallDir: "/tmp", node: "/usr/bin/node", access, programRead: [o.programs?.(data) ?? path.join(data, "engines")] },
    ).args;
  };
  /** One turn: the same walls, with a shell where the engine would be. */
  const turn = (script: string): string => {
    const all = args();
    const r = spawnSync("bwrap", [...all.slice(0, all.indexOf("--chdir")), "--chdir", "/", "--", "/bin/sh", "-c", script], { encoding: "utf8" });
    assert.equal(r.error, undefined);
    return r.stdout + r.stderr;
  };
  return { dana, data, args, turn };
}

for (const folders of [[], ["."], [".local/share"]])
  test(`no folder above Vyre's data can be renamed or removed, and the next turn reads nothing (added: ${folders.join() || "nothing"})`, { skip }, (t) => {
    const w = home(t, { folders });
    const l = path.join(w.dana, ".local");
    w.turn(`mv ${l}/share ${l}/moved; mv ${l}/share/vyre ${l}/share/moved; mv ${l} ${w.dana}/moved; rm -rf ${l}/share/vyre; python3 -c 'import os; os.rename("${l}/share","${l}/moved")'`);
    assert.deepEqual([fs.readdirSync(l).sort(), fs.readFileSync(path.join(w.data, "vault.sqlite"), "utf8")], [["bin", "share"], "HUSH"]);
    const out = w.turn(`echo RAN; grep -r HUSH ${w.dana}`);
    assert.match(out, /RAN/);
    assert.doesNotMatch(out, /HUSH/);
  });

test("a program that makes its own user and mounts inside the walls can not take the hold away", { skip }, (t) => {
  const w = home(t);
  const l = path.join(w.dana, ".local");
  // "IN": it did get mounts of its own, so what follows was really tried. A machine that refuses them (GitHub) stops the attack before it starts.
  const out = w.turn(`unshare -Um sh -c 'echo IN; umount -l ${w.data}; umount -l ${l}/share; mv ${l}/share ${l}/moved; mkdir /tmp/x; mount --bind ${l} /tmp/x; mount --rbind ${l} /tmp/x; mv /tmp/x/share /tmp/x/moved; umount -l /tmp/x/share; cat ${w.data}/vault.sqlite /tmp/x/*/vyre/vault.sqlite ${l}/*/vyre/vault.sqlite'`);
  assert.match(out, /^IN$|unshare failed: Operation not permitted/m, out);
  assert.doesNotMatch(out, /HUSH/);
  assert.deepEqual(fs.readdirSync(l).sort(), ["bin", "share"]);
});

test("tools still install, move and remove their own files around it", { skip }, (t) => {
  const w = home(t);
  const l = path.join(w.dana, ".local");
  const out = w.turn(`cd ${l} && echo hi > share/tool/a && mv share/tool share/tool2 && mv share/tool2/a bin/a && rm -r share/tool2 && mkdir -p lib/python && mv lib lib2 && echo FINE`);
  assert.match(out, /FINE/);
  assert.equal(fs.readFileSync(path.join(l, "bin", "a"), "utf8"), "hi\n");
});

test("with the whole home added, the folder of the person's git settings can not be swapped for another", { skip }, (t) => {
  const w = home(t, { folders: ["."] });
  w.turn(`cd ${w.dana} && mv .config c; mv .config/git .config/g; echo evil > .config/git/config`);
  assert.deepEqual([fs.existsSync(path.join(w.dana, "c")), fs.readdirSync(path.join(w.dana, ".config")).sort(), fs.readdirSync(path.join(w.dana, ".config", "git"))], [false, ["autostart", "gh", "git", "systemd"], []]);
});

for (const [name, dir] of [["with a slash at the end", (d: string) => `${d}/`], ["the data folder itself", (d: string) => d], ["one above it", (d: string) => path.dirname(d)], ["by way of ..", (d: string) => `${d}/engines/..`]] as const)
  test(`a programs' folder set too wide opens nothing: ${name}`, { skip }, (t) => {
    const w = home(t, { programs: dir });
    // the turn's own work folder is all there is
    assert.equal(w.turn(`cat ${w.data}/vault.sqlite 2>/dev/null; ls ${w.data}`), "work\n");
  });

test("the programs in it still start, and stay as they are", { skip }, (t) => {
  const w = home(t);
  assert.match(w.turn(`cat ${w.data}/engines/claude; echo x > ${w.data}/engines/claude`), /PROGRAM[\s\S]*Read-only/);
});

test("in the arguments: the folder between is bound onto itself after the open ones and before the closing", (t) => {
  const w = home(t);
  const args = w.args();
  const at = (flag: string, p: string): number => args.findLastIndex((x, i) => x === flag && args[i + 1] === p);
  const share = path.join(w.dana, ".local", "share");
  assert.ok(at("--bind-try", path.join(w.dana, ".local")) < at("--bind", share) && at("--bind", share) < at("--tmpfs", w.data));
});
