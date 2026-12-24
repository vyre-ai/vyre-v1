// When closing a private agent's folder cannot be saved, it is closed all the same.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

test("a folder whose closing cannot be saved is closed all the same, also after a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-unsaved-"));
  let d = await bootOn(dir);
  let n = 0;
  const post = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Reply> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: Reply["error"] };
    return { status: r.status, data: b.data as Data, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Data> => {
    const r = await post(cap, input, token);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.error)}`);
    return r.data!;
  };
  const key = () => `un-${++n}`;
  /** the event log refuses every write that closes a folder, as a full or failing disk would */
  const refuseWrites = (on: boolean): void => {
    const file = fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .find((f) => path.basename(f) === "events.db")!;
    const db = new DatabaseSync(path.join(dir, file));
    db.exec(
      on
        ? `CREATE TRIGGER no_homes BEFORE INSERT ON events WHEN instr(NEW.event, 'evt_agent_home_move_') > 0 BEGIN SELECT RAISE(ABORT, 'disk says no'); END`
        : `DROP TRIGGER no_homes`,
    );
    db.close();
  };
  const written = (): number => {
    const file = fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .find((f) => path.basename(f) === "events.db")!;
    const db = new DatabaseSync(path.join(dir, file));
    const row = db.prepare(`SELECT count(*) AS n FROM events WHERE instr(event, 'evt_agent_home_move_') > 0`).get();
    db.close();
    return Number((row as { n: number }).n);
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await ok("identity.claim_owner", {
      code,
      spaceId: SPACE,
      username: "olivia",
      displayName: "Olivia",
      password: PASSWORD,
      ...device,
      keys: KEYS,
    });
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session.token;
    const invite = await ok("members.invites.create", { role: "rol_member", idempotencyKey: key() }, olivia);
    const inviteCode = decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? "");
    const ruby = (
      await ok("members.accept", { code: inviteCode, username: "ruby", password: PASSWORD, ...device, keys: KEYS })
    ).token;
    const before = written();
    refuseWrites(true);
    const diary = (await ok("agents.create", { name: "Diary", sharing: "me", idempotencyKey: key() }, ruby)).agent;
    await d.hooks!.pump();
    const file = (
      await ok(
        "files.create",
        { folderId: diary.folderId, name: "secret.txt", content: { text: "RUBY SECRET zebra" }, idempotencyKey: key() },
        ruby,
      )
    ).file.fileId;
    const stillShut = async (when: string): Promise<void> => {
      await ok("files.read", { fileId: file, as: "text" }, ruby);
      const r = await post("files.read", { fileId: file, as: "text" }, olivia);
      assert.ok(r.status !== 200, `${when}: the owner of the Space must not read it`);
    };
    await stillShut("while the write fails");
    assert.equal(written(), before, "nothing about the folder was saved, or this test proves nothing");
    await d.stop();
    d = await bootOn(dir);
    await stillShut("after a restart with the write still failing");
    await d.stop();
    refuseWrites(false);
    d = await bootOn(dir);
    await stillShut("after a restart with the disk well again");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
