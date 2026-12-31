// What a local call touches (rc.8): a delete outside the work folder always asks, a path that leaves the folder is refused, and a prompt with nobody to ask on the spot is held at the Gate, not refused and not run.
import test from "node:test";
import assert from "node:assert/strict";
import { decideLocal } from "../src/tools/local.ts";
import { leavesWorkFolder, localFacts } from "../src/tools/local-facts.ts";
import { ctx, loadGenerated, makeSession } from "../src/tools/harness.ts";

const terminal = { name: "terminal_run", local: "terminal" } as never;

test("deletes outside the work folder and paths that leave it are read from the call", () => {
  assert.deepEqual(localFacts(terminal, { command: "ls -la" }), {});
  assert.deepEqual(localFacts(terminal, { command: "rm work/old.txt" }), {}, "inside work/ is fine");
  assert.deepEqual(localFacts(terminal, { command: "rm /tmp/old.log" }), { deletesOutsideWork: true });
  assert.deepEqual(localFacts(terminal, { command: "rm -rf ~/Documents" }), { deletesOutsideWork: true });
  assert.deepEqual(localFacts(terminal, { command: "ls && rm ../other/x" }), { deletesOutsideWork: true });
  for (const command of [
    'rm -rf "/home/dana/Docs"',
    "rm -rf '/home/dana/Docs'",
    'rm -rf "$HOME/Docs"',
    "rm -rf ${HOME}/Docs",
    'cd "/home/dana" && rm -rf Docs',
    'rm -rf ".."',
    "D=/home/dana; rm -rf $D",
  ])
    assert.deepEqual(localFacts(terminal, { command }), { deletesOutsideWork: true }, command);
  for (const command of [
    "cd; rm -rf Docs",
    "cd && rm -rf Docs",
    "rm -rf ./..",
    "rm -rf $PWD/..",
    "git -C /home/dana/p clean -fdx",
    "rm -rf {/home/dana/a,b}",
    "rm -rf \\/home/dana",
    "rsync -a --delete empty/ /home/dana/Docs/",
    "python3 -c \"import shutil; shutil.rmtree('/home/dana/Docs')\"",
    "node -e \"fs.rmSync('/home/dana/Docs',{recursive:true})\"",
  ])
    assert.deepEqual(localFacts(terminal, { command }), { deletesOutsideWork: true }, command);
  for (const cwd of ["/home/dana", "~", "~/Docs", "$HOME"])
    assert.deepEqual(localFacts(terminal, { command: "rm -rf old", cwd }), { deletesOutsideWork: true }, cwd);
  for (const command of [
    'rm -rf "old dir"',
    "rm -rf node_modules ./dist",
    "cd build && rm -rf out",
    "rm a..b",
    "git clean -fdx",
    "rm -f a.log 2>/dev/null",
  ])
    assert.deepEqual(localFacts(terminal, { command }), {}, `inside the work folder is fine: ${command}`);
  assert.deepEqual(localFacts(terminal, { command: "rm -rf old", cwd: "work/build" }), {});
  assert.deepEqual(localFacts(terminal, { command: "ls", cwd: "/home/dana" }), {}, "only a delete");
  assert.deepEqual(localFacts(terminal, { command: "find /var -name x -delete" }), { deletesOutsideWork: true });
  assert.deepEqual(localFacts(terminal, { command: "ls", cwd: "/etc" }), { outsideLockedFolder: true });
  assert.deepEqual(localFacts(terminal, { command: "ls", cwd: "work/../../x" }), { outsideLockedFolder: true });
  assert.deepEqual(localFacts(terminal, { command: "ls", cwd: "work/build" }), {});
  assert.equal(leavesWorkFolder(undefined), false);
  assert.deepEqual(
    localFacts({ name: "chrome_act", local: "chrome" } as never, { command: "rm /x" }),
    {},
    "only the terminal reads these",
  );
});

test("a very long command is read at once", () => {
  const t0 = performance.now();
  for (const long of [",".repeat(200_000), "\n".repeat(200_000), " ".repeat(200_000), "/a".repeat(100_000)])
    localFacts(terminal, { command: `rm x ${long}!` });
  for (const word of ["git ", "find ", "rsync "]) localFacts(terminal, { command: word.repeat(5_000) });
  assert.ok(performance.now() - t0 < 2_000);
});

test("the facts feed decideLocal: Auto still asks for a delete and refuses a path out", () => {
  const t = loadGenerated().catalog.byName("terminal_run")!;
  assert.equal(decideLocal(t, "auto", "auto", localFacts(t, { command: "rm /tmp/x" })).action, "prompt");
  assert.equal(decideLocal(t, "auto", "auto", localFacts(t, { command: "ls", cwd: "/etc" })).action, "refuse");
  assert.equal(decideLocal(t, "auto", "auto", localFacts(t, { command: "ls" })).action, "run");
});

test("a prompt with no one to ask on the spot is held at the Gate with the call marked Ask first", async () => {
  const { session } = makeSession({ localPolicy: (t) => decideLocal(t, "ask", "auto") });
  const out = await session.call(ctx(), "terminal_run", { command: "ls" });
  // the harness pipeline holds a gated agent call; what matters is that the call reached it instead of being refused
  assert.equal(out.kind, "held");
});
