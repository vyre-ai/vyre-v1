// Claude signed in by Claude Code itself (ticket 732), driven through the real child process: a small script stands in for `claude`, so what is tested is what the server gives that program and what it takes back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasSigninFile, signinFolder } from "../../../lib/claude-signin.ts";
import { createClaudeCliSignin } from "./claude-cli-signin.ts";

const LINK = "https://claude.com/cai/oauth/authorize?code=true&state=STATEabc123";

function fake(link = LINK): { program: string; root: string; log: () => string[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-fake-claude-"));
  const program = path.join(dir, "claude");
  fs.writeFileSync(
    program,
    `#!/usr/bin/env node
const fs = require("node:fs");
const what = process.argv.slice(2).join(" ");
const file = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR + "/.credentials.json";
fs.appendFileSync(${JSON.stringify(path.join(dir, "log"))}, what + " env=" + Object.keys(process.env).sort().join(",") + "\\n");
if (what === "auth login") {
  process.stdout.write("Opening browser\\nIf it did not open, visit: " + ${JSON.stringify(link)} + "\\nPaste code here: ");
  process.stdin.once("data", (d) => {
    if (!String(d).startsWith("goodcode")) { console.log("Login failed"); process.exit(1); }
    fs.writeFileSync(file, "{}", { mode: 0o600 });
    process.exit(0);
  });
} else if (what === "auth status --json") {
  console.log(JSON.stringify({ loggedIn: fs.existsSync(file), email: "maya@example.com", orgId: "org-1", orgName: "Acme", loginExpiresAt: "2027-07-18T04:29:00.000Z" }));
} else if (what === "auth logout") fs.rmSync(file, { force: true });
`,
    { mode: 0o755 },
  );
  return { program, root: path.join(dir, "signins"), log: () => fs.readFileSync(path.join(dir, "log"), "utf8").trim().split("\n") };
}

test("the person gets Claude`s link, pastes the code, and the sign-in is kept in a folder of their own", async () => {
  const f = fake();
  const s = createClaudeCliSignin({ root: f.root, program: () => f.program });
  process.env["VYRE_TEST_SECRET"] = "nothing of the server goes in";
  const flow = await s.start("person-a");
  delete process.env["VYRE_TEST_SECRET"];
  assert.equal(flow.url, LINK);
  const done = await flow.finish("goodcode123#STATEabc123");
  assert.equal(done.state, "done");
  assert.equal(done.state === "done" && done.identity?.label, "maya@example.com");
  assert.equal(done.state === "done" && done.ends, Date.parse("2027-07-18T04:29:00.000Z"));
  assert.equal(hasSigninFile(signinFolder(f.root, "person-a")), true);
  assert.equal(s.signedIn("person-a"), true);
  assert.equal(s.signedIn("person-b"), false);
  assert.ok(f.log().every((l) => !l.includes("VYRE_TEST_SECRET")), "the program got the server`s environment");
});

test("a refused code, a code of another sign-in and a code with a second line in it sign nobody in", async () => {
  const f = fake();
  const s = createClaudeCliSignin({ root: f.root, program: () => f.program });
  const flow = await s.start("person-a");
  assert.equal((await flow.finish("goodcode123#OTHERstate")).state, "failed");
  assert.equal((await flow.finish("goodcode123\nmore")).state, "failed");
  const refused = await flow.finish("wrongcode123#STATEabc123");
  assert.equal(refused.state, "failed");
  assert.equal(s.signedIn("person-a"), false);
});

for (const bad of [
  "https://evil.example/oauth/authorize",
  "https://claude.com.evil.example/oauth/authorize",
  "http://claude.com/oauth/authorize",
  "https://x.claude.com/oauth/authorize",
  "https://claude.com@evil.example/oauth/authorize",
])
  test(`a link that is not exactly Claude\`s own is never shown: ${bad}`, async () => {
    const f = fake(bad);
    const s = createClaudeCliSignin({ root: f.root, program: () => f.program, linkWaitMs: 1500 });
    await assert.rejects(() => s.start("person-a"), /did not start/);
  });

test("signing out removes the folder, also when Claude Code cannot be run", async () => {
  const f = fake();
  const s = createClaudeCliSignin({ root: f.root, program: () => f.program });
  await (await s.start("person-a")).finish("goodcode123");
  await s.signOut("person-a");
  assert.equal(fs.existsSync(signinFolder(f.root, "person-a")), false);
  assert.ok(f.log().some((l) => l.startsWith("auth logout")));

  await (await s.start("person-a")).finish("goodcode123");
  const gone = createClaudeCliSignin({ root: f.root, program: () => "/nowhere/claude" });
  await gone.signOut("person-a");
  assert.equal(fs.existsSync(signinFolder(f.root, "person-a")), false);
});
