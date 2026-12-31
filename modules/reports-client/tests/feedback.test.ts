// Feedback (ticket 739): a report and a fault of Vyre's own land as a task in the project "Vyre feedback", made once; a repeated fault is counted on one task; the automatic entry carries no words.
// @reads ../migrations/0002_feedback.sql

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { world, trace } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";
import { configureReports, handlers } from "../handlers/index.ts";
import type { ReportsCtx } from "../handlers/submit.ts";

type Fn = (ctx: ReportsCtx, input: never) => Promise<{ taskId?: string; count?: number }>;
const call = (name: string, w: World, input: unknown) =>
  (handlers as unknown as Record<string, Fn>)[name]!(name === "reports.fault" ? asServer(w) : w.ctx, input as never);
/** The server's own tool layer, the only caller reports.fault takes. */
const asServer = (w: World): ReportsCtx => ({ ...w.ctx, principal: { kind: "service", id: "svc_host" } }) as ReportsCtx;

function ready(): World {
  const w = world({ policy: "ask" });
  configureReports(w.drivers);
  return w;
}
afterEach(() => configureReports(null));

const FAULT = { action: "files.write", code: "internal.unexpected", traceId: trace(7) };
const made = (w: World, cap: string) => w.calls.filter((c) => c.cap === cap);
const BUNDLE = {
  context: { place: "files" },
  traceIds: [],
  events: [],
  versions: { app: "1", server: "1", device: "mac" },
  note: "it broke",
};

test("feedback: every report lands in the one project, open only to the people added", async () => {
  const w = ready();
  await call("reports.submit", w, { bundle: BUNDLE });
  await call("reports.submit", w, { bundle: BUNDLE });
  assert.equal(made(w, "projects.create").length, 1, "made once");
  assert.equal((made(w, "access.audience_set")[0]!.input as { audience: string }).audience, "added");
  const tasks = w.tasks as { recordId?: string; title: string }[];
  assert.deepEqual(
    tasks.map((t) => t.recordId),
    ["rec_1", "rec_1"],
  );
  assert.equal(tasks[0]!.title, "Feedback from Omar");
});

for (const [way, broken] of [
  ["no project could be closed", "access.audience_set"],
  ["the project takes no task", "tasks.create"],
] as const)
  test(`feedback: a task outside the closed project carries none of the person's words (${way})`, async () => {
    const w = ready();
    const real = w.ctx.call!.bind(w.ctx);
    w.ctx.call = (async (cap: string, input: { recordId?: string }) => {
      if (cap === broken && (cap !== "tasks.create" || input.recordId !== undefined)) throw new Error("closed");
      return real(cap as never, input as never);
    }) as never;
    await call("reports.submit", w, { bundle: BUNDLE });
    const task = w.tasks[0] as { recordId?: string; title: string; summary: string };
    assert.equal(task.recordId, undefined);
    assert.equal(task.title, "Feedback came in");
    assert.ok(!JSON.stringify([task.title, task.summary, (task as { why?: string }).why]).includes("it broke"));
    assert.ok(!task.title.includes("Omar"), task.title);
  });

test("feedback: the card says what the person typed, and says so plainly when they typed nothing", async () => {
  const w = ready();
  await call("reports.submit", w, { bundle: BUNDLE });
  await call("reports.submit", w, { bundle: { ...BUNDLE, note: "  " } });
  const [typed, empty] = w.tasks as { why: string }[];
  assert.ok(typed!.why.includes("it broke"), typed!.why);
  assert.equal(empty!.why, "A person sent feedback.");
});

test("feedback: a project that cannot be made never loses the report", async () => {
  const w = ready();
  w.noProjects = true;
  const out = await call("reports.fault", w, FAULT);
  assert.ok(out.taskId);
  assert.equal((w.tasks[0] as { recordId?: string }).recordId, undefined);
});

test("feedback: the same fault is one task with a count; another fault is its own", async () => {
  const w = ready();
  const a = await call("reports.fault", w, FAULT);
  const b = await call("reports.fault", w, FAULT);
  assert.equal(b.count, 2);
  assert.equal(b.taskId, a.taskId);
  assert.equal(w.tasks.length, 1);
  assert.equal(
    (made(w, "tasks.update")[0]!.input as { title: string }).title,
    "Vyre failed: files.write (internal.unexpected), 2 times",
  );
  await call("reports.fault", w, { ...FAULT, action: "records.update" });
  assert.equal(w.tasks.length, 2);
});

test("feedback: a fault whose task was closed comes back as a new task", async () => {
  const w = ready();
  await call("reports.fault", w, FAULT);
  w.taskState = "done";
  await call("reports.fault", w, FAULT);
  assert.equal(w.tasks.length, 2);
});

test("feedback: an automatic entry takes ids and codes only, never words, names, files or secrets", async () => {
  const w = ready();
  for (const bad of [
    { ...FAULT, action: "Pat Example could not save the lease.pdf" },
    { ...FAULT, code: "sk_" + "live_0000111122223333" },
    { ...FAULT, traceId: "the password is hunter2" },
  ])
    await assert.rejects(call("reports.fault", w, bad));
  await call("reports.fault", w, { ...FAULT, note: "private words", message: "secret" });
  const sent = JSON.stringify([w.tasks, w.calls.slice(0, -1)]);
  assert.ok(!sent.includes("private words"));
  assert.equal(w.posted.length, 0, "a fault never leaves the company");
});

test("feedback: a person, an agent or an automation cannot file an automatic entry", async () => {
  const w = ready();
  for (const principal of [{ kind: "person", id: "usr_omar" }, { kind: "agent", id: "agt_1" }, { kind: "service", id: "svc_auto" }]) {
    const ctx = { ...w.ctx, principal } as ReportsCtx;
    await assert.rejects((handlers as unknown as Record<string, Fn>)["reports.fault"]!(ctx, FAULT as never), /Only the server/);
  }
  assert.equal(w.tasks.length, 0);
});

test("feedback: nothing is filed into a project that could not be closed, and closing is tried again", async () => {
  const w = ready();
  w.audienceFails = true;
  await call("reports.submit", w, { bundle: BUNDLE });
  await call("reports.submit", w, { bundle: BUNDLE });
  assert.deepEqual((w.tasks as { recordId?: string }[]).map((t) => t.recordId), [undefined, undefined]);
  assert.equal(made(w, "access.audience_set").length, 2, "tried again");
  w.audienceFails = false;
  await call("reports.submit", w, { bundle: BUNDLE });
  assert.equal((w.tasks[2] as { recordId?: string }).recordId, "rec_1");
  assert.equal(made(w, "projects.create").length, 1, "the same project, not a second one");
});

test("feedback: an error sentence, a file name or a named item never leaves, only codes and ids", async () => {
  const w = world({ policy: "on" });
  configureReports(w.drivers);
  w.recent.events = [{ type: "Could not open Pat Example lease 2026.pdf", at: 1 }];
  await call("reports.submit", w, {
    bundle: {
      ...BUNDLE,
      context: { place: "files", itemId: "Pat Example lease 2026.pdf", hash: "files/Pat%20Example" },
      events: [{ type: "Pat Example signed", at: 1 }],
      errors: [{ code: "Pat Example lease.pdf", message: "Could not open Pat Example lease 2026.pdf", at: 1 }],
      note: undefined,
    },
  });
  assert.equal(w.posted.length, 1);
  assert.ok(!JSON.stringify([w.posted, w.tasks]).includes("Pat"), JSON.stringify(w.posted));
});

test("feedback: the task says what happened to the report: sent, not sent, or kept here", async () => {
  const said = async (policy: string, down = false) => {
    const w = world({ policy });
    if (down) w.serviceFails = "down";
    configureReports(w.drivers);
    await call("reports.submit", w, { bundle: BUNDLE });
    const update = made(w, "tasks.update")[0]?.input as { summary?: string } | undefined;
    return update?.summary ?? (w.tasks[0] as { summary: string }).summary;
  };
  assert.match(await said("on"), /It was sent to the Vyre team\./);
  assert.match(await said("on", true), /It has not been sent/);
  assert.match(await said("ask"), /It has not been sent/);
  assert.match(await said("off"), /kept in this Space/);
});

test("feedback: sending later writes the words only onto a task still in the closed project", async () => {
  for (const [recordId, words] of [["rec_1", true], ["rec_open", false], [undefined, false]] as const) {
    const w = ready();
    const out = (await call("reports.submit", w, { bundle: BUNDLE })) as unknown as { reportId: string };
    (w.tasks[0] as { recordId?: string | undefined }).recordId = recordId;
    await call("reports.send_to_vyre", w, { reportId: out.reportId });
    const sent = made(w, "tasks.update").at(-1)!.input as { summary: string };
    assert.ok(sent.summary.includes("sent to the Vyre team"), sent.summary);
    assert.equal(sent.summary.includes("it broke"), words, `${recordId}: ${sent.summary}`);
  }
});
