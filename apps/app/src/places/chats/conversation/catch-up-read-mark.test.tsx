// The chat screen moves the read cursor only to the last message it actually shows, never to whatever is newest on the server.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { CatchUpLine } from "./catch-up.tsx";
import { ConversationDataProvider } from "./data.tsx";
import { flush, installDom } from "../../../../../../ui/src/testing/dom.ts";

const base = { unread: 0, firstMessageId: null, people: [], tasks: [], decisions: [], at: [] };

test("an open chat marks read only up to the last message on screen", async () => {
  installDom();
  const calls: { cap: string; input: unknown }[] = [];
  const data = {
    threadId: "thr_1",
    me: { id: "usr_me", name: "Me" },
    nameOf: (id: string) => id,
    kindOf: () => "person" as const,
    call: async (cap: string, input: unknown) => {
      calls.push({ cap, input });
      return cap === "chat.catch_up" ? base : { unread: 0 };
    },
  };
  const r = createRoot();
  const line = (newest: string, newestSeq: number) => (
    <ConversationDataProvider value={data as never}>
      <CatchUpLine onJump={() => undefined} newest={newest} newestSeq={newestSeq} />
    </ConversationDataProvider>
  );
  await act(async () => {
    r.render(line("msg_9", 12));
  });
  await flush();
  const first = calls.filter((c) => c.cap === "threads.mark_read");
  assert.deepEqual(first, [{ cap: "threads.mark_read", input: { threadId: "thr_1", upto: 12 } }]);
  await act(async () => {
    r.render(line("msg_10", 13));
  });
  await flush();
  const marks = calls.filter((c) => c.cap === "threads.mark_read");
  assert.deepEqual(
    marks[marks.length - 1],
    { cap: "threads.mark_read", input: { threadId: "thr_1", upto: 13 } },
    "a newer message on screen moves the cursor only to that message",
  );
});
