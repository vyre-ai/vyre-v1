// A failed walk leaves the pages' console, every response of 400 or more and the daemon's last log rows behind; a walk that passes writes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { failureEvidence } from "./support/failure-evidence.ts";

/** What a walk's test passes to dump(): the last rows of the Space folder's logs.db (this file may open a database; the support file may not). */
function daemonLogRows(spaceDir: string): string[] {
  const db = new DatabaseSync(path.join(spaceDir, "logs.db"), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    const rows = db
      .prepare(
        "SELECT at, level, actor, cap, result, substr(msg, 1, 160) AS msg, substr(attrs, 1, 300) AS attrs FROM logs ORDER BY at DESC LIMIT 50",
      )
      .all() as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => JSON.stringify(r));
  } finally {
    db.close();
  }
}

type Handler = (x: never) => void;
function fakePage() {
  const on = new Map<string, Handler[]>();
  return {
    on: (event: string, f: Handler) => {
      on.set(event, [...(on.get(event) ?? []), f]);
    },
    emit: (event: string, x: unknown) => (on.get(event) ?? []).forEach((f) => f(x as never)),
  };
}

test("what the pages saw and the daemon's last rows are written on failure, and only what is of interest", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-evidence-"));
  const space = path.join(dir, "space");
  fs.mkdirSync(space);
  const db = new DatabaseSync(path.join(space, "logs.db"));
  db.exec("CREATE TABLE logs (at INTEGER, level INTEGER, actor TEXT, cap TEXT, result TEXT, msg TEXT, attrs TEXT)");
  for (let i = 0; i < 80; i++)
    db.prepare("INSERT INTO logs VALUES (?, 20, 'usr_x', 'spaces.get', ?, NULL, '{}')").run(
      i,
      i === 79 ? "auth.unauthenticated" : "ok",
    );
  db.close();
  const ev = failureEvidence();
  const page = fakePage();
  ev.watch(page as never, "context 4 dark phone");
  page.emit("console", { type: () => "error", text: () => "Failed to load resource" });
  page.emit("response", { status: () => 200, url: () => "http://x/ok", request: () => ({ method: () => "GET" }) });
  page.emit("response", {
    status: () => 401,
    url: () => "http://x/v1/spaces/get",
    request: () => ({ method: () => "POST" }),
  });
  page.emit("requestfailed", { url: () => "http://x/v1/live", failure: () => ({ errorText: "net::ERR_ABORTED" }) });
  const out = path.join(dir, "out");
  ev.dump(out, space, daemonLogRows);
  const pages = fs.readFileSync(path.join(out, "failure-pages.txt"), "utf8");
  assert.match(pages, /\[context 4 dark phone\] console\.error: Failed to load resource/);
  assert.match(pages, /response 401 POST http:\/\/x\/v1\/spaces\/get/);
  assert.match(pages, /requestfailed net::ERR_ABORTED http:\/\/x\/v1\/live/);
  assert.doesNotMatch(pages, /http:\/\/x\/ok/, "a 200 is not recorded");
  const log = fs.readFileSync(path.join(out, "failure-daemon-log.txt"), "utf8").trim().split("\n");
  assert.equal(log.length, 50, "the last 50 rows");
  assert.match(log.at(-1)!, /auth\.unauthenticated/, "newest last");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a missing daemon log is said, and nothing is thrown", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-evidence-"));
  failureEvidence().dump(path.join(dir, "out"), path.join(dir, "nowhere"), daemonLogRows);
  assert.match(fs.readFileSync(path.join(dir, "out", "failure-daemon-log.txt"), "utf8"), /could not be read/);
  fs.rmSync(dir, { recursive: true, force: true });
});
