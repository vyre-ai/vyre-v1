// Path mapping: the packet lists apps/app/tests/report*.test.tsx, outside lane L9a (lanes-check); the tests live beside the code.
// P-L9_16 offline: Send while offline queues reports.submit and sends it on reconnect with the original trace ids.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportController } from "./controller.ts";
import { ReportSheet } from "./ReportSheet.tsx";
import { createSampleDeps } from "./sample.ts";

const ctx = { place: "inbox", itemId: "thr_3" } as const;

test("offline Send queues a pending reports.submit op and does not call the server", async () => {
  const run = createSampleDeps({ online: false });
  const ctl = new ReportController(run.deps);
  ctl.open(ctx);
  ctl.setNote("It froze");
  await ctl.send();
  assert.equal(run.submitted.length, 0);
  const ops = run.outbox.list();
  assert.equal(ops.length, 1);
  assert.equal(ops[0]?.cap, "reports.submit");
  assert.equal(ops[0]?.input.bundle.note, "It froze");
  assert.equal(ops[0]?.traceId, ops[0]?.input.bundle.traceIds.at(-1) ?? null);
  assert.equal(ctl.getState().status, "queued");
  assert.equal(ctl.getState().waiting, 1);
  const html = renderToStaticMarkup(<ReportSheet controller={ctl} online={false} autoFocus={false} />);
  assert.match(html, /Queued · it sends when you are back online/);
  assert.match(html, /1 change waiting/);
});

test("on reconnect the queued report is submitted with the trace ids it was built with, not the newer ones", async () => {
  const run = createSampleDeps({ online: false });
  const ctl = new ReportController(run.deps);
  ctl.open(ctx);
  await ctl.send();
  const original = run.outbox.list()[0]?.input.bundle.traceIds.slice();
  const key = run.outbox.list()[0]?.input.idempotencyKey;
  assert.equal(original?.length, 20);
  for (let i = 0; i < 5; i++) run.captures.noteAction(`tr_after_${i}`);
  run.setOnline(true);
  await ctl.reconnect();
  assert.equal(run.submitted.length, 1);
  assert.deepEqual(run.submitted[0]?.bundle.traceIds, original);
  assert.equal(run.submitted[0]?.idempotencyKey, key, "the same idempotency key, so a retry cannot file it twice");
  assert.equal(run.outbox.list().length, 0);
  assert.equal(ctl.getState().waiting, 0);
  assert.equal(ctl.getState().status, "sent", "an open sheet turns from Queued to Sent");
});

test("queued reports go in the order they were made; one that fails is kept for the next try", async () => {
  const run = createSampleDeps({ online: false });
  const a = new ReportController(run.deps);
  a.open({ place: "home" });
  a.setNote("first");
  await a.send();
  a.close();
  const b = new ReportController(run.deps);
  b.open({ place: "files" });
  b.setNote("second");
  await b.send();
  assert.deepEqual(
    run.outbox.list().map((o) => o.input.bundle.note),
    ["first", "second"],
  );
  run.setOnline(true);
  let calls = 0;
  const flaky = {
    ...run.deps,
    submit: async (i: Parameters<typeof run.deps.submit>[0]) => {
      calls += 1;
      if (calls === 2) throw new Error("down");
      return run.deps.submit(i);
    },
  };
  const ctl = new ReportController(flaky);
  await ctl.reconnect();
  assert.deepEqual(
    run.submitted.map((s) => s.bundle.note),
    ["first"],
  );
  assert.deepEqual(
    run.outbox.list().map((o) => o.input.bundle.note),
    ["second"],
  );
  assert.equal(ctl.getState().waiting, 1);
  await ctl.reconnect();
  assert.deepEqual(
    run.submitted.map((s) => s.bundle.note),
    ["first", "second"],
  );
  assert.equal(run.outbox.list().length, 0);
});

test("reconnect with nothing queued does nothing", async () => {
  const run = createSampleDeps();
  const ctl = new ReportController(run.deps);
  await ctl.reconnect();
  assert.equal(run.submitted.length, 0);
});

test("the sheet offline says Send queues the report", () => {
  const run = createSampleDeps({ online: false });
  const ctl = new ReportController(run.deps);
  ctl.open(ctx);
  assert.match(
    renderToStaticMarkup(<ReportSheet controller={ctl} online={false} autoFocus={false} />),
    /You are offline\. Send queues the report/,
  );
});

test("a person who did not tick the Vyre team box is not sent to them, online or after the connection is back", async () => {
  for (const online of [true, false]) {
    const run = createSampleDeps({ online, policy: "ask" });
    const ctl = new ReportController(run.deps);
    ctl.open(ctx);
    ctl.setNote("It froze");
    await ctl.send();
    run.setOnline(true);
    await ctl.reconnect();
    assert.equal(run.submitted.length, 1);
    assert.deepEqual(run.sentToVyre, [], online ? "sent online" : "queued offline");
  }
});

test("Send says to keep it here exactly when the sheet did not say it goes to the Vyre team, also for a queued one", async () => {
  for (const policy of ["off", "ask", "on"] as const) {
    for (const online of [true, false]) {
      const run = createSampleDeps({ online });
      const ctl = new ReportController({ ...run.deps, policy: () => policy, loadPolicy: async () => policy });
      ctl.open(ctx);
      await ctl.send();
      const input = online ? run.submitted[0] : run.outbox.list()[0]?.input;
      assert.equal(input?.keepHere, policy === "on" ? undefined : true, `${policy}, online ${online}`);
    }
  }
});

test("Send pressed while the setting is still loading goes by what the sheet showed then, not by what arrives", async () => {
  for (const before of ["off", "ask"] as const) {
    const run = createSampleDeps();
    let arrive = (_: "on"): void => {};
    const ctl = new ReportController({ ...run.deps, policy: () => before, loadPolicy: () => new Promise<"on">((r) => (arrive = r)) });
    ctl.open(ctx);
    const sending = ctl.send();
    arrive("on");
    await sending;
    assert.equal(run.submitted[0]?.keepHere, true, before);
    assert.deepEqual(run.sentToVyre, [], before);
  }
});

test("two quick presses while the setting is still loading file one report", async () => {
  const run = createSampleDeps();
  let arrive = (_: "on"): void => {};
  const ctl = new ReportController({ ...run.deps, loadPolicy: () => new Promise<"on">((r) => (arrive = r)) });
  ctl.open(ctx);
  const both = [ctl.send(), ctl.send()];
  arrive("on");
  await Promise.all(both);
  assert.equal(run.submitted.length, 1);
});

test("a sheet closed and opened again while Send waits: the first words go, the new ones wait for their own press", async () => {
  const run = createSampleDeps();
  const arrivals: ((p: "on") => void)[] = [];
  let n = 0;
  const ctl = new ReportController({
    ...run.deps,
    policy: () => "off" as const,
    loadPolicy: () => new Promise<"on">((r) => arrivals.push(r)),
    captureScreenshot: async () => `shot_${++n}`,
    uploadLog: async () => `log_${n}`,
  });
  ctl.open(ctx);
  ctl.setNote("first");
  const sending = ctl.send();
  ctl.close();
  ctl.open(ctx);
  ctl.setNote("second half typed");
  arrivals[0]?.("on");
  await sending;
  assert.deepEqual(
    run.submitted.map((s) => [s.bundle.note, s.bundle.screenshotFileId, s.bundle.clientLogFileId, s.keepHere]),
    [["first", "shot_1", "log_1", true]],
  );
  assert.equal(ctl.getState().status, "idle");
  assert.equal(ctl.getState().note, "second half typed");
});

test("a Send that fails after the sheet was closed keeps the report to send later; one that fails in front of the person shows why", async () => {
  for (const after of ["closed", "reopened", "watching"] as const) {
    const run = createSampleDeps();
    const ctl = new ReportController({ ...run.deps, submit: () => Promise.reject(new Error("down")) });
    ctl.open(ctx);
    ctl.setNote("It froze");
    const sending = ctl.send();
    if (after !== "watching") ctl.close();
    if (after === "reopened") ctl.open(ctx);
    await sending;
    assert.deepEqual(run.outbox.list().map((o) => o.input.bundle.note), after === "watching" ? [] : ["It froze"], after);
    if (after === "watching") assert.equal(ctl.getState().error, "down");
  }
});

test("a kept report goes with the next good Send or the next opening, and a refused one does not hold it back", async () => {
  for (const by of ["send", "open"] as const) {
    const run = createSampleDeps();
    let down = true;
    const submit: typeof run.deps.submit = async (i) => {
      if (down || i.bundle.note === "refused") throw new Error("down");
      return run.deps.submit(i);
    };
    const ctl = new ReportController({ ...run.deps, submit });
    for (const note of ["refused", "kept"]) {
      ctl.open(ctx);
      ctl.setNote(note);
      const sending = ctl.send();
      ctl.close();
      await sending;
    }
    // each try is alone: for the Send case the server is still down when the sheet opens
    const settle = (): Promise<unknown> => new Promise((done) => setImmediate(done));
    down = by === "send";
    ctl.open(ctx);
    await settle();
    if (by === "send") {
      down = false;
      ctl.setNote("next");
      await ctl.send();
      await settle();
    }
    assert.deepEqual(run.submitted.map((s) => s.bundle.note).sort(), by === "send" ? ["kept", "next"] : ["kept"], by);
    assert.deepEqual(run.outbox.list().map((o) => o.input.bundle.note), ["refused"], by);
  }
});
