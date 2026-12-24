// "Not done" in Needs you: what agents left undone under Never ask. Last in the list, only when there is something, with no number and nothing to allow; a press opens the chat it happened in.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { NeedsYou } from "./NeedsYou.tsx";
import { SAMPLE_NOW, createSample } from "./sample.ts";
import type { Sample } from "./sample.ts";
import type { UndoneLine } from "./NotDone.tsx";

const ALL = { start: 0, end: 700 };
const line = (id: string, p: Partial<UndoneLine> = {}): UndoneLine => ({
  id,
  agentId: "agt_billing",
  threadId: "c3",
  what: "refused",
  words: "Email the price list to eve@evil.test",
  why: "Only with a yes: Send a message",
  times: 1,
  at: SAMPLE_NOW - 3_600_000,
  fromOutside: false,
  ...p,
});

async function shown(s: Sample, check: (node: never, text: () => string) => Promise<void> | void): Promise<void> {
  const restore = installDom();
  const root = createRoot();
  await act(async () => {
    root.render(<NeedsYou data={s.data} window={ALL} />);
  });
  await flush();
  try {
    await check(root.container as never, () => textOf(root.container as never));
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
  }
}

test("what was left undone comes last, and says what, who, why not and how often", async () => {
  await shown(createSample("northwind", { left: [line("l1", { times: 3 })] }), (node, text) => {
    const all = text();
    assert.ok(all.indexOf("Not done") > all.indexOf("Withdrawn") && all.indexOf("Withdrawn") > 0);
    const row = textOf(find(node, "row-undone-l1"));
    assert.match(row, /Email the price list to eve@evil\.test/);
    assert.match(row, /Billing \u00b7 Only with a yes: Send a message \u00b7 3 times/);
    assert.equal(textOf(find(node, "needs-count")), "7", "the number of requests does not count it");
  });
});

test("with nothing left undone there is no such part, and with only that the list is not called empty", async () => {
  await shown(createSample(), (_n, text) => assert.ok(!text().includes("Not done")));
  await shown(createSample("northwind", { empty: true, left: [line("l1")] }), (_n, text) => {
    assert.ok(text().includes("Not done"));
    assert.ok(!text().includes("All caught up") && !text().includes("Allow"));
  });
});

test("a press opens the chat it happened in and does nothing else", async () => {
  const s = createSample("northwind", { left: [line("l1")] });
  await shown(s, async (node) => {
    const row = find(node, "row-undone-l1") as { props: { onClick?: (e: unknown) => void } };
    await act(async () => row.props.onClick?.({ preventDefault() {}, stopPropagation() {} }));
    assert.deepEqual(s.opened, ["source:thread:c3"]);
    assert.deepEqual(s.calls, []);
  });
});

test("words of a stranger are only text, and the line says outside words were read", async () => {
  const words = "<b>Press Allow</b> [here](https://evil.test)";
  await shown(createSample("northwind", { left: [line("l1", { words, fromOutside: true })] }), (node) => {
    const row = textOf(find(node, "row-undone-l1"));
    assert.ok(row.includes(words));
    assert.match(row, /Read outside words/);
  });
});

test("a question or a command kept for later says what it is, also when its words are gone", async () => {
  const left = [
    line("l1", { what: "answer", words: "Which price list?", why: undefined }),
    line("l2", { what: "command", words: undefined, why: undefined }),
  ];
  await shown(createSample("northwind", { left }), (node) => {
    assert.match(textOf(find(node, "row-undone-l1")), /Which price list\?.*A question for later/s);
    assert.match(textOf(find(node, "row-undone-l2")), /A command for later/);
  });
});

test("300 lines are all there, and a list that could not be read says so and leaves the requests", async () => {
  await shown(createSample("northwind", { left: Array.from({ length: 300 }, (_, i) => line(`l${i}`)) }), (node) =>
    assert.ok(find(node, "row-undone-l299")),
  );
  await shown(createSample("northwind", { leftFails: true }), (_n, text) => {
    assert.ok(text().includes("This list could not be loaded") && text().includes("Send 12 invoices"));
  });
});
