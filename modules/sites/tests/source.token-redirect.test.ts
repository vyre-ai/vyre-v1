import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { remoteHead } from "../handlers/source.ts";

/** A repository address can send git somewhere else. The token was chosen for the address typed, so it goes nowhere else. */
test("a repository address that sends git on to another server gets the token no further", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-redirect-"));
  const key = path.join(dir, "k.pem");
  const cert = path.join(dir, "c.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
  const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  const sent: string[] = [];
  const elsewhere = https.createServer(tls, (q, r) => {
    sent.push(String(q.headers["authorization"] ?? ""));
    // it answers like a repository, so git goes on to post to it
    if (!q.url?.includes("/info/refs")) {
      r.writeHead(404);
      r.end();
      return;
    }
    r.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement" });
    r.end("001e# service=git-upload-pack\n0000000eversion 2\n000cls-refs\n0000");
  });
  await new Promise<void>((r) => elsewhere.listen(0, "127.0.0.1", () => r()));
  const asked: string[] = [];
  const named = https.createServer(tls, (q, r) => {
    asked.push(String(q.headers["authorization"] ?? ""));
    r.writeHead(302, { location: `https://127.0.0.1:${(elsewhere.address() as AddressInfo).port}${q.url}` });
    r.end();
  });
  await new Promise<void>((r) => named.listen(0, "127.0.0.1", () => r()));
  const before = process.env["GIT_SSL_NO_VERIFY"];
  process.env["GIT_SSL_NO_VERIFY"] = "1";
  try {
    await remoteHead(`https://127.0.0.1:${(named.address() as AddressInfo).port}/a/b.git`, "main", "tok-not-for-elsewhere");
    assert.ok(asked.some((a) => a.startsWith("Basic ")), "the address typed is asked with the token");
    assert.deepEqual(sent, [], "nothing is asked of the other server");
  } finally {
    if (before === undefined) delete process.env["GIT_SSL_NO_VERIFY"];
    else process.env["GIT_SSL_NO_VERIFY"] = before;
    named.close();
    elsewhere.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
