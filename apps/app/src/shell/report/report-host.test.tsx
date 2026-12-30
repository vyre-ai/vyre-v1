// Report a problem is mounted in the shell: the error panel's event opens the sheet with the failed action's trace id, and Send submits it through reports.submit.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../ui/src/testing/dom.ts";
import { ReportHost } from "./ReportHost.tsx";
import { REPORT_PROBLEM_EVENT } from "../../../../../ui/src/States/index.tsx";
import type { CapCall } from "../session/caps.ts";

test("the error panel's Report a problem opens the sheet with the trace id, and Send submits it", async () => {
  const win = Object.assign(new EventTarget(), {
    Image: class {
      set src(_v: string) {
        /* never loads */
      }
    },
  });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const calls: { cap: string; input: unknown }[] = [];
  const call = (async (cap: string, input?: unknown) => {
    calls.push({ cap, input });
    if (cap === "settings.get") return { row: { value: (input as { key: string }).key === "reports.vyre" ? "on" : true } };
    if (cap === "reports.submit") return { reportId: "rpt_1", taskId: "tsk_1", sentToVyre: true };
    return {};
  }) as unknown as CapCall;
  try {
    const root = await mount(createRoot, <ReportHost call={call} place="files" />);
    assert.equal(find(root, "report-disclosure"), null, "closed at first");
    win.dispatchEvent(
      Object.assign(new Event(REPORT_PROBLEM_EVENT), {
        detail: { traceId: "tr_8f2a91", code: "files.list", message: "Could not load Files" },
      }),
    );
    await flush();
    assert.ok(find(root, "report-disclosure"), "the sheet is open");
    await press(find(root, "report-send"));
    await flush();
    await flush();
    const submit = calls.find((c) => c.cap === "reports.submit")?.input as {
      bundle: { context: { place: string; itemId?: string }; traceIds: string[] };
    };
    assert.ok(submit, "reports.submit was called");
    assert.equal(submit.bundle.context.place, "files");
    assert.equal(submit.bundle.context.itemId, "tr_8f2a91", "the failed action's trace id is on the report");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

test("with no session the sheet still opens from an error panel and Send queues the report", async () => {
  const win = Object.assign(new EventTarget(), {
    Image: class {
      set src(_v: string) {
        /* never loads */
      }
    },
  });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  try {
    const root = await mount(createRoot, <ReportHost call={null} place="files" />);
    win.dispatchEvent(
      Object.assign(new Event(REPORT_PROBLEM_EVENT), {
        detail: { traceId: "tr_1", message: "Could not reach the Space" },
      }),
    );
    await flush();
    assert.ok(find(root, "report-disclosure"), "the sheet is open");
    assert.ok(find(root, "report-offline"), "it says Send queues the report");
    await press(find(root, "report-send"));
    await flush();
    await flush();
    assert.ok(find(root, "report-result"), "the result shows (Queued)");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

test("a report queued before the session opened is sent once it opens, not left in the queue", async () => {
  const win = Object.assign(new EventTarget(), {
    Image: class {
      set src(_v: string) {
        /* never loads */
      }
    },
  });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const calls: string[] = [];
  const call = (async (cap: string) => {
    calls.push(cap);
    if (cap === "settings.get") return { row: { value: true } };
    if (cap === "reports.submit") return { reportId: "rpt_9", taskId: "tsk_9", sentToVyre: true };
    return {};
  }) as unknown as CapCall;
  try {
    const r = createRoot();
    await act(async () => {
      r.render(<ReportHost call={null} place="files" />);
    });
    win.dispatchEvent(
      Object.assign(new Event(REPORT_PROBLEM_EVENT), {
        detail: { traceId: "tr_q", message: "Could not reach the Space" },
      }),
    );
    await flush();
    await press(find(r.container as never, "report-send"));
    await flush();
    assert.equal(calls.includes("reports.submit"), false, "no session: nothing is sent yet");
    await act(async () => {
      r.render(<ReportHost call={call} place="files" />); // the session opened
    });
    await flush();
    await flush();
    assert.equal(
      calls.filter((c) => c === "reports.submit").length,
      1,
      "the queued report went once the session opened",
    );
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

test("the reporting rule is asked for when the sheet is opened, not when the page loads", async () => {
  const win = Object.assign(new EventTarget(), {
    Image: class {
      set src(_v: string) {
        /* never loads */
      }
    },
  });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const calls: string[] = [];
  const call = (async (cap: string) => {
    calls.push(cap);
    return cap === "settings.get" ? { row: { value: true } } : {};
  }) as unknown as CapCall;
  try {
    const root = await mount(createRoot, <ReportHost call={call} place="files" />);
    await flush();
    assert.deepEqual(calls, [], "a page load asks nothing");
    win.dispatchEvent(Object.assign(new Event(REPORT_PROBLEM_EVENT), { detail: { traceId: "tr_1" } }));
    await flush();
    await flush();
    assert.ok(find(root, "report-disclosure"), "the sheet is open");
    assert.deepEqual(calls, ["settings.get", "settings.get"]);
    assert.equal(find(root, "report-share"), null, "the rule that arrived is on the open sheet: nothing to ask the person");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

test("words typed after /feedback are in the sheet before anything is sent", async () => {
  const win = Object.assign(new EventTarget(), { Image: class { set src(_v: string) {} } });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const calls: { cap: string; input: unknown }[] = [];
  const call = (async (cap: string, input?: unknown) => (calls.push({ cap, input }), cap === "reports.submit" ? { reportId: "rpt_1", taskId: "tsk_1", sentToVyre: false } : { row: { value: "off" } })) as unknown as CapCall;
  try {
    const root = await mount(createRoot, <ReportHost call={call} place="chats" />);
    await act(async () => void win.dispatchEvent(Object.assign(new Event(REPORT_PROBLEM_EVENT), { detail: { note: "the list jumps" } })));
    await flush();
    assert.equal(calls.filter((c) => c.cap === "reports.submit").length, 0, "nothing goes before Send");
    await press(find(root, "report-send"));
    await flush();
    await flush();
    const sent = calls.find((c) => c.cap === "reports.submit")?.input as { bundle: { note?: string } };
    assert.equal(sent.bundle.note, "the list jumps");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

test("a person who turned off sending to Vyre is asked, whatever their role; nobody needs the admin's right to be told", async () => {
  const win = Object.assign(new EventTarget(), { Image: class { set src(_v: string) {} } });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const call = (async (cap: string, input?: unknown) => {
    if (cap !== "settings.get") throw new Error("permission.no_grant");
    return { row: { value: (input as { key: string }).key === "reports.vyre" ? "on" : false } };
  }) as unknown as CapCall;
  try {
    const root = await mount(createRoot, <ReportHost call={call} place="files" />);
    await act(async () => void win.dispatchEvent(Object.assign(new Event(REPORT_PROBLEM_EVENT), { detail: {} })));
    await flush();
    await flush();
    assert.ok(find(root, "report-share"), "they are asked before it goes to the Vyre team");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
});

/** Opens the sheet against a server whose Space setting is `vyre`, with the person own switch on. */
async function openWith(vyre: string, run: (root: Awaited<ReturnType<typeof mount>>, calls: string[]) => Promise<void>): Promise<void> {
  const win = Object.assign(new EventTarget(), { Image: class { set src(_v: string) {} } });
  (globalThis as { window?: unknown }).window = win;
  const restore = installDom();
  const calls: string[] = [];
  const call = (async (cap: string, input?: unknown) => {
    calls.push(cap);
    if (cap === "settings.get") return { row: { value: (input as { key: string }).key === "reports.vyre" ? vyre : true } };
    if (cap === "reports.submit") return { reportId: "rpt_1", taskId: "tsk_1", sentToVyre: false };
    if (cap === "reports.send_to_vyre") return { stored: false };
    return {};
  }) as unknown as CapCall;
  try {
    const root = await mount(createRoot, <ReportHost call={call} place="files" />);
    await act(async () => void win.dispatchEvent(Object.assign(new Event(REPORT_PROBLEM_EVENT), { detail: {} })));
    await flush();
    await flush();
    await run(root, calls);
  } finally {
    delete (globalThis as { window?: unknown }).window;
    restore();
  }
}

test("the sheet follows the company setting: off keeps it with the admins, ask puts the choice to the person", async () => {
  await openWith("off", async (root) => {
    assert.equal(find(root, "report-share"), null);
    assert.equal(textOf(find(root, "report-goes-to")), "Goes to your admins.");
  });
  await openWith("ask", async (root) => {
    assert.ok(find(root, "report-share"));
    assert.equal(textOf(find(root, "report-goes-to")), "Goes to your admins.", "not ticked yet");
  });
});

test("when the Vyre team did not keep the report, Sent does not name them", async () => {
  await openWith("ask", async (root, calls) => {
    await press(find(root, "report-share"));
    await press(find(root, "report-send"));
    await flush();
    await flush();
    assert.ok(calls.includes("reports.send_to_vyre"));
    const said = textOf(find(root, "report-sheet"));
    assert.match(said, /your admins have it/);
    assert.doesNotMatch(said, /the Vyre team and your admins/);
  });
});
