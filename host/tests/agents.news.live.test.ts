// An agent is woken when a file lands in a folder or a record changes, on a real server, and only by what its owner may open.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

type Run = { id: string; kind: string; trigger?: Record<string, string> };

test("a file landing and a record changing wake the watching agent; another person's private file does not wake theirs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-news-"));
  const d = await bootOn(dir);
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
  const key = () => `news-${++n}`;
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await ok("identity.claim_owner", { code, spaceId: SPACE, username: "olivia", displayName: "Olivia", password: PASSWORD, ...device, keys: KEYS });
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session.token;
    const invite = await ok("members.invites.create", { role: "rol_member", idempotencyKey: key() }, olivia);
    const inviteCode = decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? "");
    const sam = (await ok("members.accept", { code: inviteCode, username: "sam", password: PASSWORD, ...device, keys: KEYS })).token;

    const agent = async (token: string, name: string) => (await ok("agents.create", { name, sharing: "me", idempotencyKey: key() }, token)).agent;
    const mine = await agent(olivia, "Scout");
    const theirs = await agent(sam, "Sage");
    const watch = (token: string, agentId: string, title: string, on: Record<string, unknown>) =>
      post("agents.routine.save", { agentId, title, kind: "watch", watch: { on: "happening", ...on }, prompt: "Look.", idempotencyKey: key() }, token);

    const folderId = mine.folderId;
    assert.equal((await watch(olivia, mine.agentId, "Files", { event: "file.created", where: { folderId } })).status, 200);
    // what is not theirs cannot be named, and a watch on every file hears only what they may open
    const refused = await watch(sam, theirs.agentId, "Peek", { event: "file.created", where: { folderId } });
    assert.equal(refused.error?.code, "validation.not_found", JSON.stringify(refused));
    assert.equal((await watch(sam, theirs.agentId, "All", { event: "file.created", where: { kind: "text" } })).status, 200);

    const runs = async (token: string): Promise<Run[]> => {
      const out = (await ok("runs.list", { scope: "mine" }, token)) as unknown as { runs: Run[] };
      return out.runs.filter((r) => r.kind === "routine");
    };
    const waitFor = async (token: string, count: number): Promise<Run[]> => {
      for (let i = 0; i < 150; i++) {
        const got = await runs(token);
        if (got.length >= count) return got;
        await new Promise((r) => setTimeout(r, 200));
      }
      return runs(token);
    };

    const file = (await ok("files.create", { folderId, name: "intake.txt", content: { text: "hello" }, kind: "text", idempotencyKey: key() }, olivia)).file;
    const first = await waitFor(olivia, 1);
    assert.equal(first.length, 1, "the file woke the agent");
    const got = (await ok("runs.get", { runId: first[0]!.id }, olivia)) as unknown as { run: Run };
    assert.deepEqual(got.run.trigger, { event: "file.created", thingType: "file", thingId: file.fileId });

    const rec = (await ok("records.create", { type: "contact", fields: { name: "Pat" }, idempotencyKey: key() }, olivia)) as unknown as { record: { recordId?: string; id?: string } };
    const recordId = (rec.record?.recordId ?? rec.record?.id ?? (rec as unknown as Data).recordId)!;
    assert.equal((await watch(olivia, mine.agentId, "Pat", { event: "record.updated", where: { type: "contact", recordId } })).status, 200);
    await ok("records.update", { type: "contact", recordId, patch: { name: "Pat Lee" } }, olivia);
    const second = await waitFor(olivia, 2);
    assert.equal(second.length, 2, "the record change woke the agent");
    const changed = (await Promise.all(second.map((r) => ok("runs.get", { runId: r.id }, olivia)))) as unknown as { run: Run }[];
    assert.ok(changed.some((c) => c.run.trigger?.thingId === recordId && c.run.trigger.recordType === "contact"), JSON.stringify(changed.map((c) => c.run.trigger)));

    assert.deepEqual(await runs(sam), [], "the file in Olivia's private agent folder woke nothing of Sam's");

    // a Personal calendar: its news is its owner's alone
    assert.equal((await watch(olivia, mine.agentId, "Meetings", { event: "calendar_event.created" })).status, 200);
    assert.equal((await watch(olivia, mine.agentId, "Soon", { event: "calendar_event.starting_soon" })).status, 200);
    assert.equal((await watch(sam, theirs.agentId, "Her meetings", { event: "calendar_event.created" })).status, 200);
    assert.equal((await watch(sam, theirs.agentId, "Her soon", { event: "calendar_event.starting_soon" })).status, 200);
    const cal = (await ok("calendar.create_calendar", { title: "Private", personal: true, idempotencyKey: key() }, olivia)) as unknown as { calendar: { calendarId?: string; id?: string } };
    const calendarId = (cal.calendar.calendarId ?? cal.calendar.id)!;
    const startsAt = Date.now() + 10 * 60_000;
    await ok("calendar.create_event", { calendarId, title: "Doctor", startsAt, endsAt: startsAt + 1_800_000, idempotencyKey: key() }, olivia);
    const seen = async (count: number, ms: number): Promise<string[]> => {
      for (let waited = 0; ; waited += 500) {
        const all = (await Promise.all((await runs(olivia)).map((r) => ok("runs.get", { runId: r.id }, olivia)))) as unknown as { run: Run }[];
        const events = all.map((a) => String(a.run.trigger?.event ?? "")).filter((e) => e.startsWith("calendar_event."));
        if (events.length >= count || waited >= ms) return events.sort();
        await new Promise((r) => setTimeout(r, 500));
      }
    };
    assert.deepEqual(await seen(1, 30_000), ["calendar_event.created"]);
    if (process.env["WAIT_SOON"] === "1") assert.deepEqual(await seen(2, 100_000), ["calendar_event.created", "calendar_event.starting_soon"]);
    assert.deepEqual(await runs(sam), [], "Olivia's private meeting started nothing of Sam's");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
