// The MCP socket bridge (ruling 61), on this machine with a real unix socket and a fake endpoint: a line in is posted with the session token as the bearer and the reply comes back as a line; a wrong
// token is closed before anything is posted; an endpoint that is down gives a JSON-RPC error, not a hang; the shim file and the socket are in the scratch folder and the socket goes with close().
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { linkFolder } from "../../../sandbox/src/link-folder.ts";
import { mcpConnection, openMcpBridge, restrictSocket, SHIM_SOURCE } from "../mcp-bridge.ts";

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-mcpb-")));

function lines(c: net.Socket, n: number): Promise<string[]> {
  return new Promise((ok) => {
    const got: string[] = [];
    let buf = "";
    c.setEncoding("utf8");
    c.on("data", (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        got.push(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (got.length === n) ok(got);
      }
    });
    c.on("close", () => ok(got));
  });
}

test("a line is posted to the endpoint with the session token, and the reply is a line", async () => {
  const seen: Array<{ auth: string | null; body: string }> = [];
  const f = (async (_u: string, init: RequestInit) => {
    seen.push({ auth: new Headers(init.headers).get("authorization"), body: String(init.body) });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }), {
      headers: { "content-type": "application/json", "mcp-session-id": "s1" },
    });
  }) as unknown as typeof fetch;
  const b = await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "tok" }, { scratch, fetch: f });
  assert.ok(fs.existsSync(path.join(linkFolder(scratch), "mcp-shim.mjs")));
  assert.equal(fs.readFileSync(path.join(linkFolder(scratch), "mcp-shim.mjs"), "utf8"), SHIM_SOURCE);
  // Windows: a named pipe (sandbox/src/sock.ts); elsewhere the socket is beside the shim
  if (process.platform === "win32") assert.match(b.socket, /^\\\\\.\\pipe\\vyre-mcp-/);
  else assert.equal(path.dirname(b.socket), linkFolder(scratch));
  const c = net.connect(b.socket);
  const got = lines(c, 1);
  c.write(`${JSON.stringify({ auth: "tok" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
  assert.deepEqual(JSON.parse((await got)[0]!), { jsonrpc: "2.0", id: 1, result: { ok: true } });
  assert.equal(seen[0]!.auth, "Bearer tok");
  assert.match(seen[0]!.body, /tools\/list/);
  c.destroy();
  await b.close();
  if (process.platform !== "win32") assert.ok(!fs.existsSync(b.socket));
});

test("a wrong token is closed before anything is posted", async () => {
  let posted = 0;
  const f = (async () => {
    posted++;
    return new Response("{}");
  }) as unknown as typeof fetch;
  const b = await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "tok" }, { scratch, fetch: f });
  const c = net.connect(b.socket);
  const got = lines(c, 1);
  c.write(`${JSON.stringify({ auth: "nope" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
  assert.deepEqual(await got, []);
  assert.equal(posted, 0);
  await b.close();
});

test("an event-stream reply gives one line per event, and an endpoint that is down gives an error line", async () => {
  const sse = (async () =>
    new Response('data: {"id":1}\n\ndata: {"id":2}\n\n', {
      headers: { "content-type": "text/event-stream" },
    })) as unknown as typeof fetch;
  const b = await openMcpBridge({ url: "http://x/mcp", token: "t" }, { scratch, fetch: sse });
  const c = net.connect(b.socket);
  const got = lines(c, 2);
  c.write(`${JSON.stringify({ auth: "t" })}\n{"jsonrpc":"2.0","id":1,"method":"x"}\n`);
  assert.deepEqual(
    (await got).map((l) => (JSON.parse(l) as { id: number }).id),
    [1, 2],
  );
  await b.close();
  const down = (async () => {
    throw new Error("refused");
  }) as unknown as typeof fetch;
  const b2 = await openMcpBridge({ url: "http://x/mcp", token: "t" }, { scratch, fetch: down });
  const c2 = net.connect(b2.socket);
  const g2 = lines(c2, 1);
  c2.write(`${JSON.stringify({ auth: "t" })}\n{"jsonrpc":"2.0","id":1,"method":"x"}\n`);
  const failure = JSON.parse((await g2)[0]!) as { id: unknown; error?: { message?: string } };
  assert.equal(failure.id, 1, "the client can settle the request instead of waiting forever");
  assert.match(failure.error?.message ?? "", /could not be reached/);
  await b2.close();
});

// A person's data folder can be long (a Windows profile, a Mac's Application Support, a deep home). The live rc.14 Windows report died here: "the MCP socket path is too long for a unix socket:
// 116 characters". A 120-character data folder must still give a bridge the real shim can reach, on every platform (a named pipe on Windows, a short path elsewhere).
test("a 120-character data folder still gives a bridge the shim reaches", async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-long-")));
  let dir = base;
  while (dir.length < 120) dir = path.join(dir, "a-long-folder-name");
  const deep = path.join(dir, "scratch", "usr_dana");
  assert.ok(deep.length >= 120, `the folder is ${deep.length} characters`);
  const f = (async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 7, result: { ok: true } }), {
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
  const b = await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "tok" }, { scratch: deep, fetch: f });
  if (process.platform === "win32") assert.match(b.socket, /^\\\\\.\\pipe\\vyre-mcp-[0-9a-f]+$/);
  // the program the CLI starts, as it starts it: stdin in, stdout out
  const { spawn } = await import("node:child_process");
  const p = spawn(b.stdio.command, b.stdio.args, {
    env: { ...process.env, VYRE_MCP_TOKEN: "tok" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  p.stdout.setEncoding("utf8").on("data", (d: string) => {
    out += d;
  });
  p.stderr.setEncoding("utf8").on("data", (d: string) => {
    err += d;
  });
  p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" })}\n`);
  p.stdin.end();
  const code = await new Promise<number | null>((ok) => p.once("close", ok));
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out.trim()), { jsonrpc: "2.0", id: 7, result: { ok: true } });
  await b.close();
  fs.rmSync(base, { recursive: true, force: true });
});

test("a data folder that cannot set a mode on a socket (virtiofs: chmod gives EINVAL) still gives a working bridge", async () => {
  const bad = (): never => {
    throw Object.assign(new Error("EINVAL: invalid argument, chmod"), { code: "EINVAL" });
  };
  const b = await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "t" }, { scratch, chmod: bad });
  try {
    await new Promise<void>((ok, no) => {
      const c = net.connect(b.socket);
      c.once("connect", () => {
        c.destroy();
        ok();
      });
      c.once("error", no);
    });
  } finally {
    await b.close();
  }
});

test("restrictSocket ignores the modes a mount cannot hold and throws the rest", () => {
  for (const code of ["EINVAL", "ENOTSUP", "EOPNOTSUPP", "EPERM"])
    assert.doesNotThrow(() =>
      restrictSocket("/x", () => {
        throw Object.assign(new Error(code), { code });
      }),
    );
  assert.throws(
    () =>
      restrictSocket("/x", () => {
        throw Object.assign(new Error("gone"), { code: "ENOENT" });
      }),
    /gone/,
  );
  let mode = 0;
  restrictSocket("/x", (_p, m) => {
    mode = m;
  });
  assert.equal(mode, 0o600);
});

test("a link an agent left where Vyre writes its check is replaced, never followed", { skip: process.platform === "win32" }, async () => {
  const s = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-mcpb-")));
  const victim = path.join(s, "victim");
  fs.mkdirSync(victim);
  fs.writeFileSync(path.join(victim, "mcp-shim.mjs"), "mine");
  const o = { scratch: path.join(s, "scratch") };
  fs.mkdirSync(o.scratch);
  fs.symlinkSync(victim, linkFolder(o.scratch));
  await (await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "t" }, o)).close();
  fs.unlinkSync(path.join(linkFolder(o.scratch), "mcp-shim.mjs"));
  fs.symlinkSync(path.join(victim, "mcp-shim.mjs"), path.join(linkFolder(o.scratch), "mcp-shim.mjs"));
  await (await openMcpBridge({ url: "http://127.0.0.1:1/mcp", token: "t" }, o)).close();
  assert.equal(fs.readFileSync(path.join(victim, "mcp-shim.mjs"), "utf8"), "mine");
  assert.equal(fs.readFileSync(path.join(linkFolder(o.scratch), "mcp-shim.mjs"), "utf8"), SHIM_SOURCE);
  fs.rmSync(s, { recursive: true, force: true });
});

test("a line with no end is cut off instead of being kept", () => {
  let destroyed = 0;
  const conn = mcpConnection({ url: "http://127.0.0.1:1/mcp", token: "tok" }, fetch, {
    write: () => undefined,
    end: () => undefined,
    destroy: () => destroyed++,
  });
  const piece = "x".repeat(1024 * 1024);
  for (let i = 0; i < 40 && destroyed === 0; i++) conn.data(piece);
  assert.equal(destroyed, 1);
});
