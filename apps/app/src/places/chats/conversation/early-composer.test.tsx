// @tsx
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "test-renderer";
import { Composer } from "../../../../../../ui/src/Composer/index.tsx";
import { installComposerForTests } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { installDom, mount, find, press, flush, typeInto, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { ConversationLoading } from "./Conversation.tsx";
import { moveDraft } from "./EarlyComposer.tsx";
import { draftOf, setDraft } from "./drafts.ts";

installComposerForTests(Composer);
const keep = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => keep.get(k) ?? null,
    setItem: (k: string, v: string) => void keep.set(k, v),
    removeItem: (k: string) => void keep.delete(k),
  },
});

test("a chat that is still opening shows its message box at once, with the line kept for it", () => {
  setDraft("t1", "half a sentence", "p1");
  const out = renderToStaticMarkup(<ConversationLoading early={{ key: "t1", me: "p1" }} />);
  assert.ok(out.includes('data-testid="composer-early"') && out.includes("half a sentence"));
  assert.ok(!renderToStaticMarkup(<ConversationLoading />).includes("composer-early"), "no person, no box");
});

test("what is typed before the chat is there is kept, and pressing Send loses none of it", async () => {
  const restore = installDom();
  try {
    const root = await mount(createRoot, <ConversationLoading early={{ key: "pj:7", me: "p1" }} />);
    await typeInto(find(root, "composer-field"), "are the numbers in?");
    assert.equal(draftOf("pj:7", "p1"), "are the numbers in?");
    await press(find(root, "composer-send"));
    await flush();
    assert.ok(textOf(root).includes("The chat is still opening."));
    assert.equal(draftOf("pj:7", "p1"), "are the numbers in?");
    moveDraft("pj:7", "th_9", "p1");
    assert.deepEqual([draftOf("pj:7", "p1"), draftOf("th_9", "p1")], ["", "are the numbers in?"]);
  } finally {
    restore();
  }
});
