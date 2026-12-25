// A person leaves the Space by themselves (part 7: only what was theirs stops). Their team agent keeps working for everybody else: the Space's owner holds it, reaches its folder, and gets one line in Needs you.
// With a real server, because the move uses the server's own authority: nobody is there to press.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { ownAgent } from "../../fixtures/own-agent.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
type Json = { data?: unknown; error?: { code?: string } };
type Made = { agent: { agentId: string; folderId: string } };

test("someone leaves: their team agent goes on under the Space's owner, a colleague's routine on it stays on, and theirs is off", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-left-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "team.example.com"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "agent-left",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  const post = async (token: string, p: string, body: unknown): Promise<{ status: number; body: Json }> => {
    const r = await fetch(`${d.url}${p}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? (JSON.parse(text) as Json) : {} };
  };
  const ok = async <T = unknown>(token: string, p: string, body: unknown): Promise<T> => {
    const r = await post(token, p, body);
    assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.body)}`);
    return r.body.data as T;
  };
  const owner = d.token; // the local admin token acts as the Space owner
  const join = async (name: string): Promise<{ id: string; token: string }> => {
    const invite = await ok<{ link: string }>(owner, "/v1/members/invites/create", {
      role: "rol_member",
      idempotencyKey: `left-invite-${name}`,
    });
    const code = decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? "");
    const r = await ok<{ personId: string; token: string }>("", "/v1/members/accept", {
      code,
      username: name,
      password: PASSWORD,
      deviceName: "Mac",
      deviceClass: "desktop",
      keys: KEYS,
    });
    return { id: r.personId, token: r.token };
  };
  try {
    const leaver = await join("leaver"),
      stays = await join("stays");
    const agent = (
      await ok<Made>(leaver.token, "/v1/agents/create", { name: "Bookkeeper", idempotencyKey: "left-agent" })
    ).agent;
    const resting = (
      await ok<Made>(leaver.token, "/v1/agents/create", { name: "Archive", idempotencyKey: "left-agent-2" })
    ).agent.agentId;
    await ok(leaver.token, "/v1/agents/pause", { agentId: resting });
    // a member's new agent is theirs until it is given to somebody. Shared with a group it is the team's; with people by name it stays among them (agent.owner.named.live.test.ts)
    const crew = (
      await ok<{ group: { id: string } }>(owner, "/v1/access/groups/create", {
        name: "Crew",
        members: [{ kind: "person", id: stays.id }],
        idempotencyKey: "left-crew",
      })
    ).group.id;
    for (const [who, id, subject] of [
      [leaver.token, agent.agentId, { kind: "group", id: crew }],
      [leaver.token, resting, { kind: "group", id: crew }],
    ] as const)
      await ok(who, "/v1/access/share", {
        resource: { type: "agent", id },
        subject,
        level: "use",
        idempotencyKey: `left-share-${id}`,
      });
    // theirs alone: an agent they kept to themselves, their Assistant, and an app they connected
    const diary = (
      await ok<Made>(leaver.token, "/v1/agents/create", { name: "Diary", sharing: "me", idempotencyKey: "left-diary" })
    ).agent;
    type Row = { id: string; folderId: string; ownerId: string; paused: number };
    const rowOf = (where: string): Row | undefined =>
      d.db!.all(`SELECT id, folderId, ownerId, paused FROM agents_agent WHERE ${where}`)[0] as Row | undefined;
    await ownAgent((cap, input) => ok(leaver.token, `/v1/${cap.replaceAll(".", "/")}`, input));
    const isTheirs = `kind = 'assistant' AND ownerId = '${leaver.id}'`;
    await d.hooks!.pump();
    const assistant = rowOf(isTheirs);
    assert.ok(assistant, "the person has their Assistant");
    const app = (
      await ok<Made>(leaver.token, "/v1/agents/create", { name: "Laptop", sharing: "me", idempotencyKey: "left-app" })
    ).agent;
    d.db!.run("UPDATE agents_agent SET runtime = 'outside' WHERE id = ?", app.agentId);
    const alone = [
      { agentId: assistant.id, folderId: assistant.folderId },
      { agentId: app.agentId, folderId: app.folderId },
      { agentId: diary.agentId, folderId: diary.folderId },
    ];
    const holder = (await ok<{ space: { owner: string } }>(owner, "/v1/spaces/get", {})).space.owner;
    assert.notEqual(holder, leaver.id);
    for (const [id, who] of [
      ["rtn_leaver", leaver.id],
      ["rtn_stays", stays.id],
    ])
      d.db!.run(
        "INSERT INTO agents_routine (id, agentId, ownerId, title, cron, prompt, enabled, createdAt, updatedAt) VALUES (?, ?, ?, 'Morning', '0 9 * * *', 'Go', 1, 1, 1)",
        id,
        agent.agentId,
        who,
      );

    const ownerOf = (id: string) =>
      (d.db!.all("SELECT owner_id FROM access_resources WHERE id = ?", id)[0] as { owner_id: string }).owner_id;
    const foldersBefore = alone.map((f) => ownerOf(f.folderId));
    await ok(leaver.token, "/v1/spaces/leave", { confirm: true });
    const row = () =>
      d.db!.all("SELECT ownerId, paused, pausedReason FROM agents_agent WHERE id = ?", agent.agentId)[0] as Record<
        string,
        unknown
      >;
    const enabled = (id: string) =>
      (d.db!.all("SELECT enabled FROM agents_routine WHERE id = ?", id)[0] as { enabled: number }).enabled;
    const until = Date.now() + 20_000;
    // two things follow a leave, in either order: access goes (their routine stops), and they are gone (what is theirs alone rests)
    const rests = () => rowOf(`id = '${diary.agentId}'`)?.paused === 1;
    while ((enabled("rtn_leaver") === 1 || !rests()) && Date.now() < until) await new Promise((r) => setImmediate(r));

    assert.deepEqual({ ...row() }, { ownerId: holder, paused: 0, pausedReason: null });
    const asleep = d.db!.all("SELECT ownerId, paused FROM agents_agent WHERE id = ?", resting)[0] as object;
    assert.deepEqual({ ...asleep }, { ownerId: holder, paused: 1 }, "one that was paused stays paused");
    const on = d.db!.all("SELECT id, enabled FROM agents_routine WHERE agentId = ? ORDER BY id", agent.agentId);
    assert.deepEqual(
      on.map((r) => ({ ...(r as object) })),
      [
        { id: "rtn_leaver", enabled: 0 },
        { id: "rtn_stays", enabled: 1 },
      ],
    );
    for (const [type, id] of [
      ["agent", agent.agentId],
      ["folder", agent.folderId],
    ]) {
      const shares = (
        await ok<{
          shares: {
            grant: { subject: { id: string } };
            through: string;
          }[];
        }>(owner, "/v1/access/shares_of", { resource: { type, id } })
      ).shares;
      const who = shares.map((x) => `${x.through}:${x.grant.subject.id}`);
      assert.ok(who.includes(`owner:${holder}`), `the ${type} is the holder's: ${who.join(", ")}`);
      assert.ok(!who.some((w) => w.endsWith(`:${leaver.id}`)), `the person who left has nothing on the ${type}`);
    }
    for (const a of alone) {
      assert.equal(rowOf(`id = '${a.agentId}'`)?.ownerId, leaver.id, "an agent that was theirs alone is not handed on");
      assert.notEqual(ownerOf(a.agentId), holder, "nor is the right to manage it");
    }
    assert.deepEqual(
      alone.map((f) => ownerOf(f.folderId)),
      foldersBefore,
      "leaving hands on none of their folders",
    );
    assert.equal(rowOf(`id = '${diary.agentId}'`)?.paused, 1, "it rests");
    const askedOfLeaver = () =>
      d.db!.all(
        "SELECT c.title FROM tasks_core c JOIN tasks_meta m ON m.id = c.id WHERE json_extract(m.assigned, '$.id') = ? AND c.state NOT IN ('done', 'canceled')",
        leaver.id,
      );
    while (askedOfLeaver().length > 0 && Date.now() < until) await new Promise((r) => setImmediate(r));
    assert.deepEqual(askedOfLeaver(), [], "nothing is asked of somebody who left");
    const all = (
      await ok<{ tasks: { title: string; assigned?: { id: string } }[] }>(owner, "/v1/tasks/list", { scope: "all" })
    ).tasks;
    // also not what was asked of them and taken back: it names their routines
    assert.deepEqual(all.filter((t) => t.assigned?.id === leaver.id).map((t) => t.title), [], "their own items show nobody anything");
    const told = all.filter((t) => t.title.includes("left, so "));
    assert.deepEqual(
      told.map((t) => [t.title.toLowerCase(), t.assigned?.id]),
      [["leaver left, so archive and bookkeeper are yours for now. choose who gets them next.", holder]],
    );
  } finally {
    await d.stop();
  }
});
