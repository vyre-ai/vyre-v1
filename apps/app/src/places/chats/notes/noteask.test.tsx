// Ask about this note for a person with no agent: it says so and starts no chat.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { act } from "react";
import { find, flush, installDom, textOf } from "../../../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../../../ui/src/testing/dom.ts";
import { sampleRuntime } from "../../../shell/providers/misc-test-runtime.tsx";
import type { ShellRuntime } from "../../../shell/providers/runtime.tsx";
import { NoteAsk } from "./NoteAsk.tsx";
import type { Note } from "./model.ts";

const LOADING = { status: "loading" } as const;
const quiet = { query: () => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING }) };

test("with no agent, Ask about a note says so and starts no chat", async () => {
  const restore = installDom();
  const calls: string[] = [];
  const base = sampleRuntime({
    screens: quiet as never,
    call: async (cap) => {
      calls.push(cap);
      return { agents: [] };
    },
  });
  const rt: ShellRuntime = { ...base, assistant: { id: "assistant", name: "Chief of Staff" } };
  const r = createRoot();
  try {
    await act(async () => {
      r.render(
        <NoteAsk
          rt={rt}
          note={{ noteId: "not_1", title: "Plan", body: "" } as Note}
          onClose={() => undefined}
          onOpen={() => undefined}
          onTask={() => undefined}
        />,
      );
    });
    for (let i = 0; i < 6; i++) await flush();
    const root = r.container as unknown as Node;
    assert.equal(textOf(find(root, "notes-ask-no-agent")).trim(), "You have no agent yet. Make one in Team.");
    assert.ok(!calls.includes("chat.start"));
  } finally {
    await act(async () => {
      r.unmount();
    });
    restore();
  }
});
