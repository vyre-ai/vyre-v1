// Each agent answers with its own model (design part 26): the first screen never puts the model last picked somewhere else onto a new chat.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press, textOf, typeInto } from "../../../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../../../ui/src/testing/dom.ts";
import type { LiveQuery, ScreenHooks } from "../../../../../../client/src/index.ts";
import { Composer } from "../../../../../../ui/src/Composer/index.tsx";
import { installComposerForTests } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { createSample } from "../conversation/sample.ts";
import { createSampleSidebar } from "../sidebar/sample.ts";
import type { Principal } from "../../../shell/session/runtime-data.ts";
import { ResumeContext } from "../../../onboarding/resume-context.ts";
import type { ShellRuntime } from "../../../shell/providers/runtime.tsx";
import { Landing } from "./Landing.tsx";

installComposerForTests(Composer);

const ME: Principal = { id: "usr_ilian", name: "Ilian Ibarra", kind: "person" };
const REAL = "agt_real_assistant";
const ready = (data: unknown): LiveQuery<unknown> => {
  const snap = { status: "ready" as const, data };
  return { subscribe: () => () => undefined, getSnapshot: () => snap };
};
type Call = { cap: string; input: Record<string, unknown> };
const noop = (): void => undefined;

function world(opts: { assistantRowAfter: number; last?: Record<string, string> }) {
  const side = createSampleSidebar();
  const conv = createSample("idle");
  const calls: Call[] = [];
  const refused: Call[] = [];
  let listed = 0;
  const fixed: Record<string, LiveQuery<unknown>> = {
    "tasks.my-work.needs": ready({ items: [], total: 0 }),
    "chats.sidebar.recent": ready({
      starred: [],
      today: [],
      yesterday: [],
      earlier: [],
      archived: [],
      nextUnread: null,
    }),
  };
  const screens: ScreenHooks = {
    query: (id, name, state) =>
      fixed[`${id}.${name}`] ??
      (id === "chats.conversation" ? conv.data.screens : side.data.screens).query(id, name, state),
  };
  // one snapshot until it changes, as the real store gives
  const snapshot = { status: "ready" as const, data: [ME] };
  const principals: LiveQuery<Principal[]> = { subscribe: () => () => undefined, getSnapshot: () => snapshot };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const c = { cap, input: input as Record<string, unknown> };
    calls.push(c);
    if (cap === "agents.list")
      return {
        agents: ++listed > opts.assistantRowAfter ? [{ agentId: REAL, name: "Assistant", kind: "assistant" }] : [],
      };
    if (cap === "chat.start") {
      const ids = (c.input["agentIds"] ?? []) as string[];
      if (ids.some((x) => x === "assistant" || !x.startsWith("agt_"))) {
        refused.push(c);
        throw new Error("422 /agentIds/0 does not match the pattern");
      }
      return { thread: { threadId: "thr_new" } };
    }
    if (cap === "engine.last_pick.get") return opts.last ?? {};
    if (cap === "chat.post") return { message: { messageId: "msg_1", threadSeq: 1 } };
    return conv.data.call(cap, input);
  };
  const rtWith = (assistant: { id: string; name: string }): ShellRuntime => ({
    screens,
    call: call as ShellRuntime["call"],
    connection: conv.data.connection,
    principals,
    recordTitle: () => undefined,
    me: ME,
    clock: conv.data.clock,
    space: { id: "northwind", kind: "personal", name: "Personal" },
    assistant,
    aiConnected: true,
    deferredModules: new Set<string>(),
    isDeferred: () => false,
    calendarConnected: false,
    open: () => undefined,
    openUrl: () => undefined,
  });
  return { rtWith, calls, refused };
}

const page = (rt: ShellRuntime, opened: string[]) => (
  <ResumeContext.Provider value={{ done: 8, total: 8, open: noop, pill: null }}>
    <Landing
      rt={rt}
      nameOf={(id) => id}
      kindOf={() => "agent"}
      agents={[]}
      people={[]}
      openChat={(id) => void opened.push(id)}
      openTasks={noop}
      openNeed={noop}
      openProfile={noop}
      fill={noop}
      newKey={() => "k"}
      say={noop}
    />
  </ResumeContext.Provider>
);

test("a model picked last somewhere else is not put on a new chat: the agent answers with its own", async () => {
  const off = installDom();
  try {
    const w = world({ assistantRowAfter: 0, last: { model: "glm-5", provider: "opencode-go", effort: "high" } });
    const opened: string[] = [];
    const r = createRoot();
    await act(async () => {
      r.render(page(w.rtWith({ id: REAL, name: "Assistant" }), opened));
    });
    for (let i = 0; i < 5; i++) await flush();
    const root = r.container as unknown as Node;
    await typeInto(find(root, "composer-field"), "Hi");
    await press(find(root, "composer-send"));
    for (let i = 0; i < 20 && opened.length === 0; i++) await flush();
    const start = w.calls.find((c) => c.cap === "chat.start")!;
    assert.equal(start.input["model"], undefined);
    assert.equal(start.input["provider"], undefined);
    assert.equal(start.input["effort"], undefined);
  } finally {
    off();
  }
});
