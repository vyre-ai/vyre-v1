// The stand-in AI of the chats check must note the session and the tools it was really given, or the check would call a chat whole that lost them.
// @reads /test/upgrade-1-to-2/stand-in-ai.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { aiStarts, lostTools, standIn } from "./chats.ts";

test("the stand-in stands where a release looks for its AI program, and notes each session with its tools", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stand-in-"));
  let tools = ["mail_send", "tasks_create"];
  const vyre = http.createServer((q, r) => {
    let body = "";
    q.on("data", (d) => (body += String(d)));
    q.on("end", () => {
      const known = q.headers.authorization === "Bearer right";
      r.end(known ? JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(body).id, result: { tools: tools.map((name) => ({ name })) } }) : "no");
    });
  });
  vyre.listen(0, "127.0.0.1");
  await once(vyre, "listening");
  t.after(() => {
    vyre.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const release = path.join(dir, "release");
  const data = path.join(dir, "data");
  fs.mkdirSync(path.join(release, "modules/engine"), { recursive: true });
  fs.mkdirSync(path.join(data, "home"), { recursive: true });
  fs.writeFileSync(path.join(release, "modules/engine/engine-pins.ts"), `  {\n    program: "claude",\n    version: "9.8.7",\n  }`);
  standIn(data, release);
  const config = { mcpServers: { vyre: { url: `http://127.0.0.1:${(vyre.address() as AddressInfo).port}/mcp`, headers: { authorization: "Bearer ${VYRE_KEY}" } } } };
  const say = async (key: string, resume?: string): Promise<string> => {
    const more = resume === undefined ? [] : ["--resume", resume];
    const c = spawn(path.join(data, "engines/claude/9.8.7/claude"), ["--input-format", "stream-json", "--mcp-config", JSON.stringify(config), ...more], {
      env: { PATH: "/usr/bin:/bin", HOME: path.join(data, "home"), VYRE_KEY: key },
      stdio: ["pipe", "pipe", "inherit"],
    });
    let out = "";
    c.stdout.on("data", (d) => (out += String(d)));
    c.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "good morning" }] } })}\n`);
    await once(c, "close");
    return out;
  };

  assert.match(await say("right"), /good morning/, "it answers with what it was told");
  const [first] = aiStarts(data);
  assert.deepEqual(first?.names, ["mail_send", "tasks_create"]);
  assert.equal(first?.resume, null);
  tools = ["mail_send"];
  await say("right", first!.session);
  assert.equal(aiStarts(data)[1]?.resume, first!.session);
  assert.match(lostTools(aiStarts(data)).join(), /lost 1 of its tools: tasks_create/);
  await say("wrong");
  assert.match(String(aiStarts(data)[2]?.names), /^ERROR/, "tools it could not read are noted as that, not as none");
});
