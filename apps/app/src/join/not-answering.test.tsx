// The Space-not-answering card: Clear old data says what it removes in one plain line and carries a bin, and the card has no empty gap above its buttons.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, installDom, mount, textOf } from "../onboarding/test-dom.ts";
import { CLEAR_NOTE, NotAnswering } from "./GettingIn.tsx";

test("Clear old data says what it removes, once, in one line, and only when it is offered", async () => {
  const off = installDom();
  try {
    const withClear = await mount(
      createRoot,
      <NotAnswering space="Fresh Co" onRetry={() => undefined} onClear={() => undefined} />,
    );
    assert.ok(find(withClear, "not-answering-clear"), "the fix is there");
    assert.equal(textOf(find(withClear, "not-answering-clear-note") as never), CLEAR_NOTE);
    assert.match(CLEAR_NOTE, /saved copy/);
    assert.match(CLEAR_NOTE, /sign-in stays/);
    const without = await mount(createRoot, <NotAnswering space="Fresh Co" onRetry={() => undefined} />);
    assert.equal(find(without, "not-answering-clear-note"), null, "nothing to say about a fix that is not offered");
  } finally {
    off();
  }
});
