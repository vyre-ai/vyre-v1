// Guard (data, rights): on a real server an agent uploads a Vyre file to a web page only after a person's yes, only a file open to it, and only the version the person was asked about.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../fixtures/seed/core/index.ts";
import { bindSpaceBrowser } from "../modules/computers/sbrowser/port.ts";
import type { BrowserToolCall, SpaceBrowser } from "../modules/computers/sbrowser/port.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const OLIVIA = "tok-olivia";
const SCOUT = "tok-scout";
const made: string[] = [];
after(() => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function server(): Promise<Daemon> {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-upload-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  made.push(dir);
  const who: Record<string, { kind: "person" | "agent"; id: string }> = { [OLIVIA]: { kind: "person", id: "usr_olivia" }, [SCOUT]: { kind: "agent", id: "agt_scout" } };
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "space.example.com"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "upload-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
    session: (h: Record<string, unknown>) => {
      const p = who[/^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1] ?? ""];
      return p ? { space: "spc_core", principal: p, device: "upload-live", ...(p.kind === "agent" ? { actingFor: "usr_olivia" } : {}) } : null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  } as never);
}

interface Data {
  status?: string;
  taskId?: string;
  task: { digest?: string };
  folder: { folderId: string };
  file: { fileId: string };
}
interface Answer {
  status: number;
  data: Data;
  error?: { code: string; message: string };
}
const call = async (d: Daemon, p: string, body: unknown, token: string): Promise<Answer> => {
  const r = await fetch(`${d.url}${p}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const j = JSON.parse(await r.text()) as { data?: Data; error?: Answer["error"] };
  return { status: r.status, data: j.data ?? ({} as Data), ...(j.error ? { error: j.error } : {}) };
};
const ok = async (d: Daemon, p: string, body: unknown, token = OLIVIA): Promise<Data> => {
  const r = await call(d, p, body, token);
  assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const yes = async (d: Daemon, taskId: unknown) => {
  const { digest } = (await ok(d, "/v1/tasks/get", { taskId })).task as { digest?: string };
  return call(d, "/v1/tasks/act", { taskId, action: "approve", digest }, OLIVIA);
};

/** The Space browser, standing in: it keeps what was asked of it. */
function browser(seen: BrowserToolCall[], looked: string[]): SpaceBrowser {
  return {
    available: async () => true,
    tool: async (a: BrowserToolCall) => {
      if (a.tool === "chrome_snapshot") looked.push(a.profileId);
      if (a.tool === "chrome_snapshot") return { url: "https://jobs.acme.test/", title: "Jobs", tree: "", truncated: false };
      if (a.tool !== "chrome_upload") return a.tool === "chrome_tabs" ? { tabs: [] } : {};
      seen.push(a);
      return { ok: true, name: String(a.args["name"]), size: Buffer.from(String(a.args["data"]), "base64").length, field: "Resume" };
    },
    status: async () => [],
    profileUsed: async () => true,
    screenshot: async () => null,
    downloads: async () => [],
    configure: async () => {},
    giveBack: async () => {},
  } as unknown as SpaceBrowser;
}

test("chrome_upload asks first, sends the file as the person saw it, and refuses a file closed to agents", { timeout: 180_000 }, async (t) => {
  const d = await server();
  const seen: BrowserToolCall[] = [];
  const looked: string[] = [];
  bindSpaceBrowser(browser(seen, looked));
  t.after(async () => {
    bindSpaceBrowser(null);
    await d.stop();
  });
  const roots = d.db!.all("SELECT id FROM files_folder WHERE parent_id IS NULL AND root_key = ?", "shared_knowledge") as Array<{ id: string }>;
  const folder = async (name: string): Promise<string> => (await ok(d, "/v1/files/folder/create", { parentId: roots[0]!.id, name, idempotencyKey: `f-${name}` })).folder.folderId;
  const file = async (folderId: string, name: string, text: string): Promise<string> =>
    (await ok(d, "/v1/files/create", { folderId, name, kind: "text", mime: "text/plain", content: { text }, idempotencyKey: `c-${name}` })).file.fileId;
  const open = await folder("Applications");
  const closed = await folder("Private papers");
  const resume = await file(open, "resume.txt", "Dana, ten years of bookkeeping.");
  const secret = await file(closed, "salaries.txt", "not for agents");
  await ok(d, "/v1/files/agent_access/set", { target: { type: "folder", id: closed }, value: "off" });
  const upload = (fileId: string, key: string) => call(d, "/v1/computers/chrome/upload", { fileId, site: "jobs.acme.test", idempotencyKey: key }, SCOUT);

  const refused = await upload(secret, "u-secret");
  if (refused.data.status === "held") {
    const late = await yes(d, refused.data.taskId);
    assert.notEqual(late.status, 200, "a yes does not open a closed file to the agent");
  } else assert.notEqual(refused.status, 200, JSON.stringify(refused));
  assert.equal(seen.length, 0, "a file closed to AI never reaches a browser");

  const held = await upload(resume, "u-1");
  assert.equal(held.data.status, "held", JSON.stringify(held));
  assert.equal(seen.length, 0, "nothing reaches the browser before the yes");
  const card = JSON.stringify(await ok(d, "/v1/tasks/get", { taskId: held.data.taskId }));
  assert.ok(card.includes("jobs.acme.test") && card.includes("resume.txt"), card);
  const went = await yes(d, held.data.taskId);
  assert.equal(went.status, 200, JSON.stringify(went.error));
  assert.equal(seen.length, 1, JSON.stringify(went));
  assert.equal(Buffer.from(String(seen[0]!.args["data"]), "base64").toString(), "Dana, ten years of bookkeeping.");
  assert.equal(seen[0]!.args["site"], "jobs.acme.test");
  assert.equal(seen[0]!.args["fileId"], undefined);

  await ok(d, "/v1/computers/chrome/snapshot", {}, SCOUT);
  assert.equal(seen[0]!.profileId, looked[0], "the upload after a yes lands in the browser the agent was looking at");
  const path = await upload("/etc/passwd", "u-path");
  assert.equal(path.status, 422, "a path on a computer is not a file id");

  const again = await upload(resume, "u-2");
  assert.equal(again.data.status, "held", JSON.stringify(again));
  await ok(d, "/v1/files/write", { fileId: resume, content: { text: "something else entirely" }, idempotencyKey: "w-1" });
  const late = await yes(d, again.data.taskId);
  assert.notEqual(late.status, 200, "the file changed while the person decided");
  assert.equal(seen.length, 1, "nothing was uploaded");
});
