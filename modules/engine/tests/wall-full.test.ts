// A folder with more in it than a wall can close piece by piece is read only for an engine. The person is told so once in a chat, not with every turn.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ACCESS_ENV } from "../../../sandbox/src/index.ts";
import type { Aside } from "../../../sandbox/src/index.ts";
import { workFolder } from "../sandbox.ts";
import { spawnCli } from "../session.ts";

test("a folder with too much in it: each chat hears it once, and the engine is given it read only", { skip: process.platform === "win32" }, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/vyre-full-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [data, many] = [path.join(root, "data"), path.join(root, "many")];
  for (let i = 0; i < 3000; i++) fs.mkdirSync(path.join(many, `p${i}/.git/hooks`), { recursive: true });
  const told: string[] = [];
  const given: unknown[] = [];
  const turn = async (thread: string): Promise<void> => {
    const cwd = workFolder(data, "usr_dana", thread);
    const proc = await spawnCli(
      { sandbox: { kind: "bwrap", proxyPort: 1 } as never, dataDir: data, egressHosts: [] },
      { argv: ["x"], env: { [ACCESS_ENV]: JSON.stringify({ where: "own", folders: [many] }) }, cwd },
      ["x"],
      {
        wrapOf: (_plan, how) => {
          given.push(how?.access?.ro);
          return () => [process.execPath, "-e", ""];
        },
        onAside: (of, a: Aside[]) => told.push(...a.filter((x) => x.full).map((x) => `${of?.threadId} ${x.path}`)),
      },
    );
    proc.endInput();
    await proc.exited;
  };
  await turn("thr_1");
  await turn("thr_1");
  await turn("thr_2");
  assert.deepEqual(given, [[many], [many], [many]]);
  assert.deepEqual(told, [`thr_1 ${many}`, `thr_2 ${many}`]);
});
