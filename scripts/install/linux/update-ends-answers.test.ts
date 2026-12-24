// An update that replaces a 1.x ends the running answers before the stop: 1.x writes an answer that a stop cuts off as finished, so nobody would be told and 2.0 would find nothing to pick up. The real function of
// vyre-server runs here against a small server that answers as the local address of 1.x does.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "vyre-server");
const TOKEN = "adm_only_for_this_test";

interface Trial {
  /** answers that run when the update comes to the stop */
  turns: number;
  /** the version that is replaced */
  from?: string;
  mode?: "live" | "stopped";
  /** the server refuses to end them */
  refuses?: boolean;
  /** no server runs */
  down?: boolean;
}

async function update(t: Trial): Promise<{ status: number | null; order: string[]; text: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-update-ends-"));
  const order = path.join(dir, "order");
  const from = t.from ?? "1.0.1";
  let turns = t.turns;
  const server = http.createServer((req, res) => {
    const known = req.headers.authorization === `Bearer ${TOKEN}`;
    if (known && req.method === "POST" && req.url === "/local/daemon/stop-turns") {
      fs.appendFileSync(order, "end answers\n");
      if (!t.refuses) turns = 0;
    }
    res.writeHead(known ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: { turns } }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = String((server.address() as AddressInfo).port);
  if (t.down) await new Promise((r) => server.close(r));
  try {
    const image = `VYRE_IMAGE=fixture@sha256:${"a".repeat(64)}\n`;
    for (const v of [from, "2.0.0"]) {
      fs.mkdirSync(path.join(dir, "releases", v), { recursive: true });
      fs.writeFileSync(path.join(dir, "releases", v, "images.lock"), image);
      fs.writeFileSync(path.join(dir, "releases", v, "VERSION"), `${v}\n`);
    }
    fs.symlinkSync(`releases/${from}`, path.join(dir, "current"));
    fs.writeFileSync(path.join(dir, "compose.env"), image);
    fs.writeFileSync(path.join(dir, "vyre.env"), "");
    fs.mkdirSync(path.join(dir, "data", "space"), { recursive: true });
    fs.writeFileSync(path.join(dir, "data", "space", "events.db"), "x");
    fs.writeFileSync(path.join(dir, "data", "space", "admin.token"), `${TOKEN}\n`);
    const log = (w: string): string => `echo "${w}" >>"${order}"`;
    // docker exec <container> node ...: the same program, run here; everything that needs a real Docker is a line in the order
    const body = [
      `docker(){ if [ "$1" = exec ]; then shift 2; "$@"; else return 0; fi; }`,
      `spacedb_vyred(){ printf box; }`,
      `fetch_release(){ REL_VERSION=2.0.0; }; unpack_release(){ :; }; prewarm_cache(){ :; }; backup_stream_ready(){ return 0; }; trim_colima(){ :; }`,
      `backup_stream(){ ${log("copy")}; mkdir -p "$DIR/t/space" "$DIR/t/caddy"; : >"$DIR/t/space/events.db"; tar -C "$DIR/t" -czf "$1" space/events.db caddy; }`,
      `dc(){ ${log("dc $1")}; }; stop_strays(){ :; }; sync_image(){ :; }; up_stack(){ ${log("start")}; }; wait_healthy(){ return 0; }`,
      `ensure_metadata_block(){ :; }; refresh_bin(){ :; }; ensure_userns(){ :; }; ensure_schedules(){ :; }; prune_releases(){ :; }; prune_images(){ :; }`,
      `cmd_update --yes --version 2.0.0 --sha256 ${"a".repeat(64)} ${t.mode === "stopped" ? "--stopped-backup" : ""}`,
    ].join("\n");
    const child = spawn("sh", ["-c", `. "${SERVER}"\n${body}`], {
      env: {
        PATH: process.env["PATH"] ?? "",
        TMPDIR: dir,
        VYRE_SOURCE_ONLY: "1",
        VYRE_TEST_MODE: "1",
        VYRE_TEST_OS: "Linux",
        VYRE_DIR: dir,
        VYRE_DATA_DIR: path.join(dir, "data", "space"),
        VYRE_PORT: port,
        VYRE_END_WAIT_MS: "300",
      },
    });
    let text = "";
    child.stdout.on("data", (b) => (text += String(b)));
    child.stderr.on("data", (b) => (text += String(b)));
    const status = await new Promise<number | null>((r) => child.once("close", r));
    return { status, text, order: fs.existsSync(order) ? fs.readFileSync(order, "utf8").trim().split("\n") : [] };
  } finally {
    if (!t.down) await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("answers that run in a 1.x are ended right before the stop, whichever way the backup is made", async () => {
  const live = await update({ turns: 2 });
  assert.equal(live.status, 0, live.text);
  assert.deepEqual(live.order, ["copy", "end answers", "dc stop", "start"], live.text);
  assert.match(live.text, /Ended 2 answers that were still being written\. Their chats say so/);
  const stopped = await update({ turns: 1, mode: "stopped" });
  assert.equal(stopped.status, 0, stopped.text);
  assert.deepEqual(stopped.order, ["end answers", "dc stop", "copy", "start"], stopped.text);
  assert.match(stopped.text, /Ended 1 answer that was still being written\. Its chat says so/);
});

test("nothing is ended or said when no answer runs", async () => {
  const r = await update({ turns: 0 });
  assert.equal(r.status, 0, r.text);
  assert.deepEqual(r.order, ["copy", "dc stop", "start"]);
  assert.doesNotMatch(r.text, /Ended|could not/);
});

test("a 2.0 is left to pick its answers up again by itself", async () => {
  const r = await update({ turns: 2, from: "2.0.0-rc.1" });
  assert.equal(r.status, 0, r.text);
  assert.deepEqual(r.order, ["copy", "dc stop", "start"]);
});

test("answers that can not be ended never stop the update, and it says that some may be cut off", async () => {
  const refused = await update({ turns: 2, refuses: true });
  assert.equal(refused.status, 0, refused.text);
  assert.deepEqual(refused.order, ["copy", "end answers", "dc stop", "start"]);
  assert.match(refused.text, /2 answers could not be ended and may be cut off/);
  const down = await update({ turns: 0, down: true });
  assert.equal(down.status, 0, down.text);
  assert.deepEqual(down.order, ["copy", "dc stop", "start"]);
  assert.match(down.text, /could not ask the server which answers are still being written/);
  for (const t of [refused.text, down.text]) assert.doesNotMatch(t, new RegExp(TOKEN));
});
