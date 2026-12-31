// What the two bad-input test files share: the odd values, and how to start a process and talk to it.
import type { TestContext } from "node:test";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";

export const DEEP = "[".repeat(200_000) + "]".repeat(200_000);
/** An object that cannot be turned into a number or a string: it has its own toString and valueOf, and neither is a function. */
export const ODD = '{"toString":1,"valueOf":1}';

export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

export async function until<T>(read: () => Promise<T>): Promise<T> {
  const end = Date.now() + 8000;
  for (;;) {
    try {
      return await read();
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

export interface Running {
  child: ChildProcess;
  log: () => string;
}
export function run(t: TestContext, args: string[], env: NodeJS.ProcessEnv = process.env): Running {
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  child.stderr!.on("data", (c: Buffer) => (err += c.toString("utf8")));
  t.after(() => void child.kill("SIGKILL"));
  return { child, log: () => err };
}

/** The status of one plain GET; rejects when nothing answers. */
export const get = (port: number, path: string, headers: Record<string, string> = {}): Promise<number> =>
  new Promise((ok, no) => {
    http
      .get({ host: "127.0.0.1", port, path, headers, agent: false, timeout: 2000 }, (res) => (res.resume(), ok(res.statusCode ?? 0)))
      .on("timeout", function (this: http.ClientRequest) {
        this.destroy(new Error(`no answer from ${path}`));
      })
      .on("error", no);
  });

/** Bytes as they are, then what came back until the other side closed. */
export function raw(port: number | string, bytes: string, then: "read" | "reset" = "read"): Promise<string> {
  return new Promise((ok) => {
    let got = "";
    const c = typeof port === "number" ? net.connect(port, "127.0.0.1") : net.connect(port);
    c.on("connect", () => {
      c.write(bytes, () => {
        if (then === "reset") (c.resetAndDestroy(), ok(""));
      });
    });
    c.on("data", (d: Buffer) => (got += d.toString("utf8")));
    c.on("error", () => ok(got));
    c.on("close", () => ok(got));
    setTimeout(() => (c.destroy(), ok(got)), 1000).unref();
  });
}
