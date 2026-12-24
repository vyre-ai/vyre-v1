// Holds one daemon with the stand-in model until it is killed. Once the file "kill-at-label" is in its folder, it kills itself (SIGKILL) at the moment it would save where a text came from:
// what the agent wrote is saved by then, its label is not. For test/text-source.killed.live.test.ts.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { boot, standIn } from "../memory-live-kit.ts";

const dir = process.argv[process.argv.indexOf("--data-dir") + 1];
if (!dir) {
  process.stderr.write("missing --data-dir\n");
  process.exit(2);
}
const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest: []) {
  const st = prepare.call(this, sql, ...rest);
  if (!sql.startsWith("INSERT INTO gate_text_source")) return st;
  // a statement is prepared once and used again, so the moment is each time it runs
  const run = st.run.bind(st);
  st.run = ((...args: Parameters<typeof run>) => {
    if (fs.existsSync(path.join(dir, "kill-at-label"))) process.kill(process.pid, "SIGKILL");
    return run(...args);
  }) as typeof st.run;
  return st;
};

const d = await boot(dir, standIn, undefined, { now: () => Date.now() });
setInterval(() => {
  void d.hooks?.pump?.()?.catch?.((e: unknown) => process.stderr.write(`pump: ${String(e)}\n`));
}, 200);
process.stdout.write(`listening ${d.url} ${d.token}\n`);
