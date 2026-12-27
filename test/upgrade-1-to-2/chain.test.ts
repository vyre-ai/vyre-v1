// The check before a tag must be red when a version does not start. Tried with a stand-in for the server, so it needs no released version.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lostTools } from "./chats.ts";

const HERE = import.meta.dirname;
const CHAIN = fileURLToPath(new URL("./chain.ts", import.meta.url));
/** Answers what chain.ts asks. "never" ends at every start, "again" only on data it has been on before, "closed" does not open the request. */
const server = (how: string): string => `
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { DatabaseSync } from "node:sqlite";
const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
const mark = path.join(arg("--data-dir"), "been-${how}");
if ("${how}" === "never" || ("${how}" === "again" && fs.existsSync(mark))) { console.error("vyred: it does not start"); process.exit(1); }
fs.writeFileSync(mark, "");
new DatabaseSync(path.join(arg("--data-dir"), "events.db")).exec("CREATE TABLE IF NOT EXISTS events (id TEXT, type TEXT)");
const data = { session: { token: "t" }, agent: { agentId: "agt_1" }, fact: { factId: "fct_1" }, taskId: "tsk_1" };
const s = http.createServer((q, r) => { q.resume(); r.statusCode = "${how}" === "closed" && q.url === "/v1/tasks/get" ? 403 : 200; r.end(JSON.stringify({ data })); });
s.listen(Number(arg("--port")), "127.0.0.1", () => console.log("vyred: listening on http://127.0.0.1:" + s.address().port));
process.on("SIGTERM", () => process.exit(0));
`;

test("the check is green only when every version starts, the last one twice, and the request still opens", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chain-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const version = (how: string): string => {
    const at = path.join(dir, how);
    fs.mkdirSync(path.join(at, "host/src/daemon"), { recursive: true });
    fs.writeFileSync(path.join(at, "package.json"), `{"type":"module"}`);
    fs.writeFileSync(path.join(at, "host/src/daemon/main.ts"), server(how));
    return at;
  };
  const [good, never, again, closed] = ["good", "never", "again", "closed"].map(version) as [string, string, string, string];
  const saved = path.join(dir, "saved");
  fs.mkdirSync(path.join(saved, "data"), { recursive: true });
  const person = { username: "x", password: "x", personId: "usr_x" };
  fs.writeFileSync(path.join(saved, "WITNESS.json"), JSON.stringify({ spaceId: "spc_x", people: { owner: person, priya: person } }));
  const company = path.join(dir, "company.tar.gz");
  execFileSync("tar", ["-C", saved, "-czf", company, "WITNESS.json", "data"]);
  const chain = (...versions: string[]): number | null => spawnSync(process.execPath, [CHAIN, company, ...versions, "--no-chats"], { encoding: "utf8" }).status;

  assert.equal(chain(good, good, good), 0, "all start");
  assert.equal(chain(good, never), 1, "the new version does not start");
  assert.equal(chain(good, never, good), 1, "a released version that is not known as broken does not start");
  assert.equal(chain(good, `try:${never}`, good), 0, "a release known as broken may fail, when the next version takes over");
  assert.equal(chain(good, `try:${never}`, never), 1, "and the new version may not");
  assert.equal(chain(good, again), 1, "the new version starts once and not a second time");
  assert.equal(chain(good, closed), 1, "the new version starts, and the request no longer opens");
});

test("a chat that goes on must keep every tool its AI was told of", () => {
  const start = (session: string, names: string[], resume: string | null = null) => ({ resume, session, names });
  assert.deepEqual(lostTools([start("a", ["x", "y"]), start("a", ["x", "y", "z"], "a"), start("b", ["x"])]), [], "more tools, and a new session with fewer, are fine");
  assert.match(lostTools([start("a", ["x", "y"]), start("a", ["x"], "a")]).join(), /lost 1 of its tools: y/);
  assert.match(lostTools([start("a", ["x", "y"]), start("b", ["x"], "a")]).join(), /lost 1 of its tools: y/, "also when it goes on under a new session name");
  assert.match(lostTools([start("a", ["x", "y"]), start("a", ["x", "y"], "a"), start("a", ["y"], "a")]).join(), /lost 1 of its tools: x/, "not only at the first time");
  assert.equal(lostTools([start("a", ["ERROR no answer"])]).length, 1, "a list that could not be read is no proof");
  assert.equal(lostTools([start("a", [])]).length, 1, "and neither is an empty one");
});

test("without the saved companies there is no green", () => {
  const r = spawnSync("sh", [path.join(HERE, "before-tag.sh"), "no-such-commit", "/nowhere", path.join(os.tmpdir(), "nowhere")], { encoding: "utf8", cwd: path.join(HERE, "../..") });
  assert.notEqual(r.status, 0);
});
