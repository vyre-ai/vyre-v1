// Teaching with proof on a booted Space: one agent saves a skill and shares it with its results on finished tasks, another tries it and only then takes it, through the real skills and tasks.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { startDaemon } from "../host/src/daemon/daemon.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { fakePlatform } from "../host/src/platform/index.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const OWNER = "usr_olivia";
let n = 0;

test("an agent teaches another, with proof, on the real doors", { timeout: 600_000 }, async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-teach-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const daemon = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.0.0-test"),
    platform: fakePlatform({
      os: "linux",
      hostname: "teach",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{"apps":{"http":{}}}' }) as never,
    session: (headers) => {
      const id = String(headers.authorization ?? "").replace(/^Bearer /, "");
      const m = /^(agt_[a-z0-9]+):(.*)$/.exec(id);
      if (m) return { space: CORE_SPACE, principal: { kind: "agent", id: m[1] }, actingFor: OWNER, thread: m[2] } as never;
      return id === OWNER ? { space: CORE_SPACE, principal: { kind: "person", id }, device: "teach" } : null;
    },
    intervals: { fast: 3600000, slow: 3600000, encryption: 3600000, commands: 3600000, hooks: 3600000 },
  });
  const attempt = async (cap: string, input: Record<string, unknown>, who: string): Promise<{ status: number; data: Any }> => {
    const r = await fetch(`${daemon.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { authorization: `Bearer ${who}`, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: unknown };
    return { status: r.status, data: b.data ?? b.error };
  };
  const ok = async (cap: string, input: Record<string, unknown>, who: string): Promise<Any> => {
    const r = await attempt(cap, { idempotencyKey: `t-${++n}`, ...input }, who);
    const plain = r.status === 400 && /idempotencyKey/.test(JSON.stringify(r.data)) ? await attempt(cap, input, who) : r;
    assert.equal(plain.status, 200, `${cap} as ${who}: ${JSON.stringify(plain.data)}`);
    return plain.data;
  };

  // A person says yes where Vyre asks. The agent here has opened a skill that not everybody may see, so what it writes afterwards could carry those private words out.
  // Only one of the questions below is one too many (it says so there). All the others are right and must stay.
  const askedFirst = async (cap: string, input: Record<string, unknown>, who: string): Promise<void> => {
    const held = await attempt(cap, { idempotencyKey: `t-${++n}`, ...input }, who);
    assert.equal(held.status, 202, `${cap} waits for a person: ${JSON.stringify(held.data)}`);
    const question = /tsk_[0-9a-z]+/.exec(JSON.stringify(held.data))?.[0];
    assert.ok(question, `the question is there for the person to answer: ${JSON.stringify(held.data)}`);
    await ok("tasks.act", { taskId: question, action: "approve" }, OWNER);
  };

  try {
    const project = await ok("projects.create", { type: "project", title: "Client site" }, OWNER);
    const projectId = project.projectId as string;
    const agents = ((await ok("agents.list", {}, OWNER)).agents as Any[]).map((a) => a.agentId as string);
    assert.ok(agents.length >= 2, "two agents in the seed");
    const chatOf = async (agentId: string) =>
      (await ok("threads.start", { kind: "chat", agentIds: [agentId], projectId, reach: "project" }, OWNER)).thread;
    const [a, b] = [agents[0]!, agents[1]!];
    const ta = await chatOf(a);
    const teacher = `${a}:${ta.threadId}`;
    const learner = `${b}:${(await chatOf(b)).threadId}`;

    // a finished task the agent did and the person said yes to: it has a check of its own
    const checked = (await ok("tasks.create", { title: "Answer the enquiry", assigned: { kind: "agent", id: a }, approver: { kind: "person", id: OWNER }, recordId: ta.recordId }, OWNER)).task;
    await ok("tasks.submit", { taskId: checked.id, summary: "Drafted" }, teacher);
    await ok("tasks.decide", { taskId: checked.id, verdict: "approve" }, OWNER);
    assert.equal((await ok("tasks.get", { taskId: checked.id }, learner)).task.state, "done");
    // a finished task nobody else checked: made for the person, and done by them
    const task = (await ok("tasks.create", { title: "Sort the intake", assigned: { kind: "person", id: OWNER }, recordId: ta.recordId }, OWNER)).task;
    await ok("tasks.submit", { taskId: task.id, summary: "Done" }, OWNER);
    assert.equal((await ok("tasks.get", { taskId: task.id }, teacher)).task.state, "done");

    await ok("skills.save", { text: "---\nname: tidy-intake\ndescription: Sort new enquiries\n---\nRead each one, then file it." }, teacher);
    const jobs = [{ taskId: task.id, ok: true }];
    const post = (await ok("forum.post", { body: "A faster way to sort", place: "project", projectId, skill: "tidy-intake", jobs }, teacher)).post;
    assert.deepEqual(post.skill.results.map((r: Any) => [r.passed, r.total, r.tried]), [[0, 0, 1]], "nobody checked that job, so it proves nothing");

    const open = await ok("forum.get", { postId: post.postId }, learner);
    assert.match(open.post.skill.text, /file it/);
    assert.equal((await attempt("forum.take_skill", { postId: post.postId }, learner)).status !== 200, true, "not before trying it");
    await ok("forum.reply", { postId: post.postId, body: "Tried it, it works", jobs }, learner);
    assert.equal((await attempt("forum.take_skill", { postId: post.postId }, learner)).status !== 200, true, "not on an unchecked job");
    await ok("forum.reply", { postId: post.postId, body: "And on a checked one", jobs: [{ taskId: checked.id, ok: true }] }, learner);
    const took = await ok("forum.take_skill", { postId: post.postId }, learner);
    assert.equal(took.name, "tidy-intake");
    assert.equal((await ok("forum.take_skill", { postId: post.postId }, learner)).name, "tidy-intake", "taking the same words again replaces nothing");
    await ok("skills.save", { text: "---\nname: tidy-intake\ndescription: Sort new enquiries\n---\nMy own better way." }, learner);
    assert.notEqual((await attempt("forum.take_skill", { idempotencyKey: `t-${++n}`, postId: post.postId }, learner)).status, 200, "it does not overwrite what the learner changed");
    assert.match((await ok("skills.load", { name: "tidy-intake" }, learner)).skill.text, /My own better way/);
    // Known question too many (lead, 24 Dec, left for 2.0.1): the agent saves a better version back into the very skill it opened. Only then may this become a plain ok().
    await askedFirst("skills.save", { text: "---\nname: tidy-intake\ndescription: Sort new enquiries\n---\nRead each one, then file it." }, learner);
    const loaded = await ok("skills.load", { name: "tidy-intake" }, learner);
    assert.match(loaded.skill.text, /file it/, "the learner has the skill now");

    // the person has an older skill of the same name, so the learner sees its own under a longer one: still not overwritten
    const other = (words: string, name: string) => `---\nname: ${name}\ndescription: Sort new enquiries\n---\n${words}`;
    const share = async (name: string) => {
      await ok("skills.save", { text: other("Read each one, then file it.", name) }, teacher);
      const p = (await ok("forum.post", { body: `Another: ${name}`, place: "project", projectId, skill: name, jobs }, teacher)).post;
      // right, must stay: an answer in the project could carry the opened skill's words
      await askedFirst("forum.reply", { postId: p.postId, body: "Works", jobs: [{ taskId: checked.id, ok: true }] }, learner);
      return p.postId as string;
    };
    const take = async (postId: string) => (await attempt("forum.take_skill", { idempotencyKey: `t-${++n}`, postId }, learner)).status;
    const clash = await share("clash");
    await ok("skills.save", { text: other("The person words.", "clash") }, OWNER);
    // right, must stay: a different skill could carry the opened skill's words
    await askedFirst("skills.save", { text: other("Mine.", "clash") }, learner);
    assert.notEqual(await take(clash), 200, "the learner's own is kept when a person's skill has the name too");
    // same words, but the learner's own has a file the copy does not
    const filed = await share("filed");
    // right, must stay: a different skill could carry the opened skill's words
    await askedFirst("skills.save", { text: other("Read each one, then file it.", "filed"), files: { "notes.md": "keep me" } }, learner);
    assert.notEqual(await take(filed), 200, "the learner's files are kept");
    assert.equal((await ok("forum.get", { postId: post.postId }, OWNER)).post.skill.results[0].total, 1);
  } finally {
    await daemon.stop();
  }
});
