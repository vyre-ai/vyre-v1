// Stands where Claude Code stands (chats.ts): notes the session it goes on with and the tools Vyre gives it, as the real one reads them at its start, then is the usual stand-in.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const flag = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const vyre = JSON.parse(flag("--mcp-config") ?? "{}").mcpServers?.vyre;
const filled = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, String(v).replace(/\$\{([A-Z0-9_]+)\}/g, (_, n) => process.env[n] ?? "")]));
const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stand-in", version: "1" } } };
const then = [{ jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }];

function overPipe() {
  const c = spawn(vyre.command, vyre.args ?? [], { env: { ...process.env, ...filled(vyre.env) }, stdio: ["pipe", "pipe", "inherit"] });
  const send = (m) => c.stdin.write(`${JSON.stringify(m)}\n`);
  return new Promise((done, fail) => {
    const late = setTimeout(() => fail(new Error("no list after 20 s")), 20_000);
    let rest = "";
    c.on("error", fail);
    c.stdout.on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop();
      for (const l of lines.filter((x) => x.startsWith("{"))) {
        const m = JSON.parse(l);
        if (m.id === 1) then.forEach(send);
        if (m.id === 2) {
          clearTimeout(late);
          done(m.result.tools);
        }
      }
    });
    send(hello);
  }).finally(() => c.kill());
}
async function overHttp() {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", ...filled(vyre.headers) };
  let text = "";
  for (const m of [hello, ...then]) text = await (await fetch(vyre.url, { method: "POST", headers, body: JSON.stringify(m) })).text();
  return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:")).slice(5)).result.tools;
}

if (vyre && !argv.includes("--version") && !argv.includes("--no-session-persistence")) {
  const names = await (vyre.command ? overPipe() : overHttp()).then((t) => t.map((x) => x.name), (e) => [`ERROR ${e.message}`]);
  // the usual stand-in makes its session's name itself and says it in its first line: read it there
  const write = process.stdout.write.bind(process.stdout);
  let noted = false;
  process.stdout.write = (s, ...more) => {
    const session = noted ? undefined : /"session_id":"([^"]+)"/.exec(String(s))?.[1];
    if (session) {
      noted = true;
      fs.appendFileSync(path.join(process.env.HOME, "ai-starts.jsonl"), `${JSON.stringify({ at: Date.now(), resume: flag("--resume") ?? null, session, names })}\n`);
    }
    return write(s, ...more);
  };
}
await import("./fake-cli.mjs");
