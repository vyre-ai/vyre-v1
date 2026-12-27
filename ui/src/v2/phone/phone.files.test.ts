// A file sent with a message is shown with it on the phone, as on the computer.
import test from "node:test";
import assert from "node:assert/strict";
import { msgOf } from "./live.ts";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const thread = (by: string, text: string): Thread =>
  ({
    project: { id: "c", n: "" },
    thread: { id: "t1", n: "Chat", who: [], people: [] },
    messages: [msgOf({ k: "m", id: "m1", by, text, blocks: [{ kind: "file", id: "fil_1", name: "plan <1>.pdf", meta: "12 KB" }, { kind: "file", id: "fil_2", name: "shot.png", meta: "3 KB", src: "data:image/png;base64,AAAA" }] } as never)],
  }) as never;

for (const [whose, by] of [["my own", "jordan"], ["an agent's", "agt_1"]] as const) {
  test(`${whose} message shows its files: a picture seen, the rest by name and size`, () => {
    const html = viewThread(thread(by, "see these"), {}, "");
    assert.match(html, /plan &lt;1&gt;\.pdf<\/b><span>12 KB/);
    assert.match(html, /<img class="ms-pic" src="data:image\/png;base64,AAAA" alt="shot\.png">/);
  });
}

test("a message of files alone has no empty bubble", () => {
  const html = viewThread(thread("jordan", ""), {}, "");
  assert.doesNotMatch(html, /class="ms-t"/);
  assert.match(html, /ms-pic/);
});

test("each sent file is a button that opens that file", () => {
  const html = viewThread(thread("jordan", "see these"), {}, "");
  assert.match(html, /<button class="ms-file" data-a="msgfile" data-id="fil_1"[^>]*><b>plan/);
  assert.match(html, /<button class="ms-open" data-a="msgfile" data-id="fil_2"[^>]*><img/);
});
