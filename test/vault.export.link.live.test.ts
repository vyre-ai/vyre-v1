// A member who asked for an export gets their own link after the yes, and the server never keeps a link it can be read from (tickets 781, 782).
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, req } from "./support/model-space.ts";
import { person } from "./support/limit-people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every file the server wrote, as one text: a link kept anywhere shows here. */
const onDisk = (dir: string): string => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name)).toString("latin1")).join("\n");
const pull = async (d: Daemon, link: string) => { const u = new URL(link); const r = await fetch(`${d.url}${u.pathname}${u.search}`); return { status: r.status, text: await r.text() }; };
const tokenOf = (link: string): string => new URL(link).searchParams.get("token")!;

test("after the owner says yes the member gets their own link, only they can, and none is kept on disk", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, _v, dir) => {
    const member = await person(d, owner, "Member", "noah", "Noah");
    const folderId = (await ok(d, member.token, "vault.folders.create", { name: "Own keys", scope: "mine" })).folder.id;
    await ok(d, member.token, "vault.item.put", { folderId, name: "Own key", kind: "other", fields: [{ key: "k", value: "members-own-value", secret: true }] });
    await member.call("vault.items.export_mine", { expiresIn: "1d", idempotencyKey: "exp-1" });
    const card = ((await ok(d, owner.token, "tasks.list", { scope: "all", limit: 200 })).tasks as Any[]).find((t) => t.kind === "approve" && t.state === "awaiting_approval");
    assert.ok(card, "the member waits for a yes");
    await ok(d, owner.token, "tasks.act", { taskId: card.id, action: "approve" });

    // a member may not list the folder's exports, so asking with no id gives their newest
    const got = (await ok(d, member.token, "vault.exports.link", { idempotencyKey: "link-1" })) as Any;
    assert.match(got.pullUrl, /\/exports\/vex_[a-z0-9_]+\?token=/);
    assert.ok(!onDisk(dir).includes(tokenOf(got.pullUrl)), "the server keeps no link it can be read from");

    const theirs = await req(d, owner.token, "vault.exports.link", { exportId: got.exportId });
    assert.ok(theirs.status >= 400 && !JSON.stringify(theirs.data).includes("token="), "the owner who said yes can not take the link");

    const next = (await ok(d, member.token, "vault.exports.link", {})) as Any;
    assert.equal((await pull(d, got.pullUrl)).status, 404, "the link before stops working");
    const file = await pull(d, next.pullUrl);
    assert.equal(file.status, 200, file.text);
    assert.match(file.text, /members-own-value/);
    assert.ok(!onDisk(dir).includes(tokenOf(next.pullUrl)), "still none on disk after it was used");
  }),
);
