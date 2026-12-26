// The page shown after a crash of the whole app: with a sign-in on this browser it offers Report a problem, what is sent can be read before it goes, and Send sends it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../ui/src/testing/dom.ts";
import { CrashPage } from "./CrashPage.tsx";

type Page = { window?: unknown; localStorage?: unknown; fetch?: unknown; dispatchEvent?: (e: Event) => boolean };

test("without a sign-in the crash page offers no report, since there is nobody to send it to", async () => {
  const restore = installDom();
  try {
    const root = await mount(createRoot, <CrashPage />);
    assert.ok(textOf(root).includes("Vyre stopped working"));
    assert.ok(!textOf(root).includes("Report a problem"));
  } finally {
    restore();
  }
});

test("with a sign-in the crash page opens the report, shows what is sent, and sends it", async () => {
  const g = globalThis as Page;
  const had = { localStorage: g.localStorage, fetch: g.fetch };
  g.window = Object.assign(new EventTarget(), {
    Image: class {
      set src(_v: string) {
        /* never loads */
      }
    },
  });
  const restore = installDom();
  // in a browser the page is its own window; here the event raised on the page has to reach the window the sheet listens on
  g.dispatchEvent = (e) => (g.window as EventTarget).dispatchEvent(e);
  const def = {
    spaceId: "spc_1", name: "Fresh Co", kind: "team", address: "space.test", role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind",
    skinDefault: "system", starred: true, needsYou: false, console: false, terminal: false, counts: {}, dots: {},
  };
  const session = JSON.stringify({ sessions: { "https://space.test": { baseUrl: "https://space.test", token: "t", personId: "p1", marker: "m", def } } });
  g.localStorage = { getItem: (k: string) => (k === "vyre.session.v1" ? session : null), setItem: () => undefined, removeItem: () => undefined, key: () => null, length: 0 };
  const sent: string[] = [];
  g.fetch = async (url: unknown, init?: { body?: unknown }) => {
    sent.push(`${String(url)} ${String(init?.body ?? "")}`);
    return new Response(JSON.stringify({ reportId: "rpt_1", taskId: "tsk_1", sentToVyre: false }), { headers: { "content-type": "application/json" } });
  };
  try {
    const root = await mount(createRoot, <CrashPage />);
    await press(find(root, "state-second"));
    await flush();
    await press(find(root, "report-disclosure"));
    await flush();
    assert.ok(find(root, "report-facts"), "what is sent can be read");
    assert.ok(!sent.some((s) => s.startsWith("https://space.test/v1/reports/submit ")), "nothing has gone yet");
    await press(find(root, "report-send"));
    for (let i = 0; i < 10 && !sent.some((s) => s.startsWith("https://space.test/v1/reports/submit ")); i++) await flush();
    assert.ok(sent.some((s) => s.startsWith("https://space.test/v1/reports/submit ")), "the report was sent");
  } finally {
    g.localStorage = had.localStorage;
    g.fetch = had.fetch;
    delete g.window;
    delete g.dispatchEvent;
    restore();
  }
});
