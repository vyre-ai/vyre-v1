// A connection that is reset or sends what cannot be read is said in the log with the request that was on it (rc.45): the capture for the "Failed to fetch" a page showed once on its first read.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createLiveHub } from "../src/ws.ts";

type Line = { msg: string; attrs: Record<string, unknown> };
function sink(lines: Line[]) {
  const logger = () => ({
    debug() {},
    info() {},
    warn: (msg: string, attrs: Record<string, unknown>) => lines.push({ msg, attrs }),
    error: (msg: string, attrs: Record<string, unknown>) => lines.push({ msg, attrs }),
  });
  return { logger } as never;
}
const until = async (f: () => boolean, ms = 3000): Promise<void> => {
  const t0 = Date.now();
  while (!f() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 20));
  assert.ok(f(), "it was said");
};

test("a request the server cannot read is answered 400 as before and said, with its code", async () => {
  const lines: Line[] = [];
  const hub = createLiveHub({ session: () => null, sink: sink(lines) });
  const port = await hub.listen(0);
  try {
    const answer = await new Promise<string>((resolve) => {
      const c = net.connect(port, "127.0.0.1", () => c.write("NOT HTTP AT ALL\r\n\r\n"));
      let got = "";
      c.on("data", (d) => (got += d.toString()));
      c.on("close", () => resolve(got));
    });
    assert.match(answer, /^HTTP\/1\.1 400/, "Node's own answer is kept");
    await until(() => lines.some((l) => l.msg === "http.client_error"));
    const l = lines.find((x) => x.msg === "http.client_error")!;
    assert.equal(typeof l.attrs["code"], "string");
    assert.equal(typeof l.attrs["msOpen"], "number");
    assert.equal(typeof l.attrs["remotePort"], "number");
  } finally {
    await hub.close();
  }
});

test("a connection reset in the middle of a request is said with the connection's bytes and age, and never with the query of an address", async () => {
  const lines: Line[] = [];
  const hub = createLiveHub({ session: () => null, sink: sink(lines) });
  const port = await hub.listen(0);
  try {
    await new Promise<void>((resolve) => {
      const c = net.connect(port, "127.0.0.1", () => {
        c.write("POST /v1/identity/whoami?ticket=SECRET HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\n{");
        setTimeout(() => {
          c.resetAndDestroy();
          resolve();
        }, 50);
      });
    });
    await until(() => lines.length > 0);
    const text = JSON.stringify(lines);
    assert.match(text, /http\.(client|socket)_error/);
    assert.ok(!text.includes("SECRET"), "the query is never logged");
    assert.ok(lines.every((x) => typeof x.attrs["bytesRead"] === "number"));
  } finally {
    await hub.close();
  }
});
