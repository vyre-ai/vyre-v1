// The answers on a stop line: each is good for the act on that line and for nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { world, admin, agent, maya } from "../fixtures/world.ts";

const stop = { code: 2, stdout: "", stderr: "not in Contacts", timedOut: false };
type World = ReturnType<typeof world>;
async function guarded(): Promise<{ w: World; id: string }> {
  const w = world();
  w.s.command = async () => stop;
  const set = { scope: "chat", threadId: "thr_a", event: "tool.before", kind: "command", command: "guard" };
  return { w, id: (await w.call("hooks.set", set, maya)).hook.id };
}
const mail = (w: World, input: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  w.fire({ event: "tool.before", tool: "mail_send", cap: "mail.send", input, ...more });
const bash = (w: World, command: string) => w.fire({ event: "tool.before", tool: "Bash", input: { command } });
/** The line the last stop left: its id and the words in their own place. */
const line = (w: World) => ({ id: `msg_${w.s.lines.length}`, subject: w.s.lines.at(-1)!["subject"] });
const press = (w: World, cap: "allow_once" | "allow_always" | "deny", id: string, messageId?: string, who = maya) =>
  w.call(`hooks.${cap}`, { id, threadId: "thr_a", ...(messageId ? { messageId } : {}) }, who);
const SARA = { to: [{ address: "sara@acme.com" }] },
  STRANGER = { to: [{ address: "x@evil.test" }] };

test("two stops in one chat: an answer on the older line is about the older act, for Allow and for Always allow", async () => {
  for (const cap of ["allow_once", "allow_always"] as const) {
    const { w, id } = await guarded();
    assert.ok((await mail(w, SARA)).block);
    const sara = line(w);
    assert.equal(sara.subject, "sending an email to sara@acme.com", "the line says what was stopped and for whom");
    assert.ok((await mail(w, STRANGER)).block);
    await press(w, cap, id, sara.id);
    assert.ok((await mail(w, STRANGER)).block, `${cap}: the newer stop was not on that line`);
    assert.equal((await mail(w, SARA)).block, null, `${cap}: the act on the line goes by`);
  }
});

test("a made-up line, no line, a line of another chat and a line of another hook allow nothing", async () => {
  const { w, id } = await guarded();
  const second = await w.call(
    "hooks.set",
    { scope: "chat", threadId: "thr_b", event: "tool.before", kind: "command", command: "other" },
    maya,
  );
  await mail(w, SARA);
  const here = line(w).id;
  await mail(w, SARA, { threadId: "thr_b" });
  const there = line(w).id;
  for (const cap of ["allow_once", "allow_always"] as const) {
    for (const m of [undefined, "msg_made_up", there])
      await assert.rejects(press(w, cap, id, m), /can not be allowed/, `${cap} ${m}`);
    await assert.rejects(press(w, cap, second.hook.id, here), /can not be allowed/);
  }
  assert.ok((await mail(w, SARA)).block);
});

test("a pass is good for its own act, agent and ten minutes, and for one use", async () => {
  const { w, id } = await guarded();
  await mail(w, SARA);
  await press(w, "allow_once", id, line(w).id);
  assert.ok((await mail(w, STRANGER)).block, "another act");
  assert.ok((await mail(w, SARA, { agentId: "agt_other" })).block, "another agent");
  assert.ok((await bash(w, "git status")).block, "another tool");
  assert.equal((await mail(w, SARA)).block, null);
  assert.ok((await mail(w, SARA)).block, "used up");
  await press(w, "allow_once", id, line(w).id);
  w.advance(10 * 60_000 + 1);
  assert.ok((await mail(w, SARA)).block, "too late");
});

test("one hook for every chat: a line and its pass belong to the chat they are in, and two passes are two uses", async () => {
  const w = world();
  w.s.command = async () => stop;
  const set = { scope: "space", event: "tool.before", kind: "command", command: "guard" };
  const id = (await w.call("hooks.set", set, admin)).hook.id;
  await mail(w, SARA, { threadId: "thr_b" });
  const there = line(w).id;
  for (const cap of ["allow_once", "allow_always"] as const)
    await assert.rejects(press(w, cap, id, there, admin), /can not be allowed/, cap);
  await mail(w, SARA);
  const first = line(w).id;
  await mail(w, SARA);
  const second = line(w).id;
  await press(w, "allow_once", id, first, admin);
  await press(w, "allow_once", id, second, admin);
  assert.ok((await mail(w, SARA, { threadId: "thr_b" })).block, "another chat");
  assert.equal((await mail(w, SARA)).block, null);
  assert.equal((await mail(w, SARA)).block, null, "the second pass");
  assert.ok((await mail(w, SARA)).block);
});

test("a line takes one answer: a second press or a second person adds nothing", async () => {
  const { w, id } = await guarded();
  await mail(w, SARA);
  const l = line(w).id;
  const both = await Promise.allSettled([press(w, "allow_once", id, l), press(w, "allow_once", id, l, admin)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  await assert.rejects(press(w, "allow_always", id, l), /already answered/);
  assert.equal((await mail(w, SARA)).block, null);
  assert.ok((await mail(w, SARA)).block, "one pass, not two");
  const again = line(w).id;
  await press(w, "deny", id, again);
  await assert.rejects(press(w, "allow_once", id, again), /already answered/);
  assert.ok((await mail(w, SARA)).block, "a denied line can not be allowed");
});

test("an email with a part the line can not show is never always allowed, and Allow covers only that very email", async () => {
  const hidden: Array<[string, Record<string, unknown>]> = [
    ["a header", { ...SARA, headers: { Bcc: "x@evil.test" } }],
    ["a draft", { ...SARA, draftId: "eml_1" }],
    ["an attachment", { ...SARA, attachments: ["fil_1"] }],
    ["a reply address", { ...SARA, replyTo: "x@evil.test" }],
    ["a second address on one person", { to: [{ address: "sara@acme.com", email: "x@evil.test" }] }],
    ["a contact in place of an address", { to: [{ address: "sara@acme.com", contactId: "rec_1" }] }],
    ["an address that only looks right", { to: ["s\u0430ra@acme.com"] }],
    ["more people than fit", { to: Array.from({ length: 13 }, (_, n) => `person${n}@acme.com`) }],
    ["nobody", { subject: "hi" }],
  ];
  for (const [name, input] of hidden) {
    const { w, id } = await guarded();
    // a rule for Sara does not carry it either
    await mail(w, SARA);
    await press(w, "allow_always", id, line(w).id);
    assert.ok((await mail(w, input)).block, name);
    const l = line(w);
    assert.match(String(l.subject), /more to it than this line can show/, name);
    await assert.rejects(press(w, "allow_always", id, l.id), /can not be always allowed/, name);
    await press(w, "allow_once", id, l.id); // the refusal did not use up the line
    assert.ok((await mail(w, { ...input, subject: "other" })).block, `${name}: not another one`);
    assert.equal((await mail(w, { ...input, idempotencyKey: "idem_2" })).block, null, `${name}: that very one`);
  }
});

test("copies count: a hidden copy to a stranger is on the line, and a rule for one person does not carry it", async () => {
  const { w, id } = await guarded();
  await mail(w, SARA);
  await press(w, "allow_always", id, line(w).id);
  assert.equal((await mail(w, { to: ["SARA@acme.com"] })).block, null, "however it is written");
  for (const k of ["cc", "bcc"]) {
    assert.ok((await mail(w, { ...SARA, [k]: ["x@evil.test"] })).block, k);
    assert.equal(line(w).subject, "sending an email to sara@acme.com and x@evil.test");
  }
});

test("a command is allowed as the exact line, never as its program", async () => {
  const { w, id } = await guarded();
  await bash(w, "git status");
  const l = line(w);
  assert.equal(l.subject, "running a command (git status)");
  await press(w, "allow_always", id, l.id);
  assert.equal((await bash(w, "git status")).block, null);
  for (const c of ["git push origin main", "git status; rm -rf /", "git  status", "/tmp/git status"])
    assert.ok((await bash(w, c)).block, c);
  for (const c of ["git status\nrm -rf /", "echo \u202egnp", `echo ${"a".repeat(200)}`, `echo ${"one two ".repeat(30)}`, "curl https://a:secretpass@x.test"]) {
    await bash(w, c);
    await assert.rejects(press(w, "allow_always", id, line(w).id), /can not be always allowed/, c);
  }
});

test("a file, a link and a text: only what is spelled out in full", async () => {
  const cases: Array<[string, Record<string, unknown>, string | null]> = [
    ["Write", { file_path: "/work/Notes.md", content: "x" }, "changing a file at /work/Notes.md"],
    ["Write", { file_path: "/work/../etc/passwd", content: "x" }, null],
    ["Write", { file_path: "notes.md", content: "x" }, null],
    ["MultiEdit", { file_path: "/work/a.md", edits: [{ file_path: "/etc/passwd", old_string: "", new_string: "" }] }, null],
    ["WebFetch", { url: "https://acme.com/a", prompt: "x" }, "opening a link on acme.com"],
    ["WebFetch", { url: "https://acme.com@evil.test/", prompt: "x" }, null],
    ["WebFetch", { url: "file:///etc/passwd" }, null],
    ["WebSearch", { query: "acme" }, null],
    ["telephony_send_sms", { to: "+14155550123", body: "hi", numberId: "num_1" }, "sending a text to +14155550123"],
    ["stripe_charge", { to: "sara@acme.com", amount: 5 }, null],
    ["files_share", { path: "/a" }, null],
  ];
  for (const [tool, input, words] of cases) {
    const { w, id } = await guarded();
    await w.fire({ event: "tool.before", tool, input });
    const l = line(w);
    if (words === null) await assert.rejects(press(w, "allow_always", id, l.id), /can not be always allowed/, tool);
    else {
      assert.equal(l.subject, words);
      assert.equal((await press(w, "allow_always", id, l.id)).allowed.what, words);
    }
  }
});

test("rules made before are marked: a named one works until somebody looks, one that was too wide lets nothing by", async () => {
  const { w, id } = await guarded();
  const db = w.ctxFor(maya).db;
  const old = (rule: string, tool: string, target: string) =>
    db.run(
      "INSERT INTO hooks_allow (id, hook_id, tool, target, by, created_at) VALUES (?, ?, ?, ?, ?, 1)",
      rule,
      id,
      tool,
      target,
      "usr_maya",
    );
  old("alw_named", "mail_send", "sara@acme.com");
  old("alw_every", "mail_send", "");
  old("alw_git", "Bash", "git");
  const marks = async () =>
    Object.fromEntries(
      (await w.call("hooks.list", { threadId: "thr_a" }, maya)).hooks[0].allowed.map(
        (r: { id: string; review?: string }) => [r.id, r.review],
      ),
    );
  assert.deepEqual(await marks(), { alw_named: "check", alw_every: "off", alw_git: "off" });
  assert.equal((await mail(w, SARA)).block, null);
  assert.ok((await mail(w, { subject: "to nobody" })).block, "every email no longer works");
  assert.ok((await bash(w, "git")).block);
  await assert.rejects(w.call("hooks.allow_keep", { id: "alw_named" }, agent()), /Only a person/);
  await assert.rejects(w.call("hooks.allow_keep", { id: "alw_named" }, { id: "usr_other", kind: "person" }), /not yours/);
  await assert.rejects(w.call("hooks.allow_keep", { id: "alw_every" }, maya), /too wide/);
  assert.equal((await w.call("hooks.allow_keep", { id: "alw_named" }, maya)).kept, true);
  assert.equal((await marks())["alw_named"], undefined);
  assert.equal((await mail(w, SARA)).block, null);
});

test("a plugin's stop can not be allowed from its line", async () => {
  const w = world();
  w.s.plugins = [{ pluginId: "p1", plugin: "Lint", event: "PreToolUse", matcher: "", command: "x", args: [] }];
  w.s.pluginRun = async () => stop;
  assert.ok((await mail(w, SARA)).block);
  await assert.rejects(press(w, "allow_once", "plugin:p1:0", line(w).id), /does not exist/);
});

test("Deny marks the pressed line only when it is a line of that hook in that chat", async () => {
  const { w, id } = await guarded();
  const second = await w.call("hooks.set", { scope: "chat", threadId: "thr_a", event: "tool.before", kind: "command", command: "other" }, maya);
  await mail(w, SARA);
  const hers = line(w).id;
  const before = JSON.stringify(w.ctxFor(maya).db.all("SELECT * FROM hooks_note"));
  await assert.rejects(press(w, "deny", second.hook.id, hers), /can not be denied/);
  await assert.rejects(press(w, "deny", id, "msg_made_up"), /can not be denied/);
  assert.deepEqual(w.s.resolved, [], "a line of another hook stays as it is");
  assert.equal(JSON.stringify(w.ctxFor(maya).db.all("SELECT * FROM hooks_note")), before, "the agent is not told of a no nobody said");
  await press(w, "deny", id, hers);
  assert.equal(w.s.resolved.length, 1);
});
