// What is typed in New chat is kept on this device until it is sent, like the unsent words of any chat.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, typeInto } from "../../../../../../ui/src/testing/dom.ts";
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
const ready = (data: unknown): LiveQuery<unknown> => {
  const snap = { status: "ready" as const, data };
  return { subscribe: () => () => undefined, getSnapshot: () => snap };
};
type Call = { cap: string; input: Record<string, unknown> };

function runtime(): { rt: ShellRuntime; calls: Call[]; opened: string[] } {
  const side = createSampleSidebar();
  const conv = createSample("idle");
  const calls: Call[] = [];
  const opened: string[] = [];
  let made = 0;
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
    calls.push({ cap, input: input as Record<string, unknown> });
    if (cap === "chat.start") return { thread: { threadId: "thr_new" } };
    if (cap === "chat.post") return { message: { messageId: "msg_1", threadSeq: 1 } };
    if (cap === "files.tree")
      return { roots: [{ key: "personal", title: "Personal", kind: "folder", folderId: "fld_me", count: 0 }] };
    if (cap === "files.list")
      return { files: [], folders: [{ folderId: "fld_uploads", name: "Chat uploads" }], hasMore: false };
    if (cap === "files.create") return { file: { fileId: `fil_${++made}`, name: (input as { name: string }).name } };
    return conv.data.call(cap, input);
  };
  const rt: ShellRuntime = {
    screens,
    call: call as ShellRuntime["call"],
    connection: conv.data.connection,
    principals,
    recordTitle: () => undefined,
    me: ME,
    clock: conv.data.clock,
    space: { id: "northwind", kind: "personal", name: "Personal" },
    assistant: { id: "agt_assistant", name: "Assistant" },
    aiConnected: true,
    deferredModules: new Set<string>(),
    isDeferred: () => false,
    calendarConnected: false,
    open: () => undefined,
    openUrl: () => undefined,
  };
  return { rt, calls, opened };
}

const noop = (): void => undefined;
const page = (rt: ShellRuntime) => (
  <ResumeContext.Provider value={{ done: 8, total: 8, open: noop, pill: null }}>
    <Landing rt={rt} nameOf={(id) => id} kindOf={() => "agent"} fill={noop} newKey={() => "k"} say={noop} />
  </ResumeContext.Provider>
);

test("words typed in New chat and not sent are there when New chat is opened again, and gone once sent", async () => {
  const off = installDom();
  const kept = new Map<string, string>();
  const had = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
  });
  try {
    const { rt, opened } = runtime();
    const first = await mount(createRoot, page(rt));
    await typeInto(find(first, "composer-field"), "half a thought");
    const again = await mount(createRoot, page(rt));
    assert.equal(find(again, "composer-field")?.props["value"], "half a thought");
    await press(find(again, "composer-send"));
    for (let i = 0; i < 20 && opened.length === 0; i++) await flush();
    const after = await mount(createRoot, page(rt));
    assert.equal(find(after, "composer-field")?.props["value"], "");
  } finally {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: had });
    off();
  }
});

test("an agent named with @ in New chat is who the chat starts with", async () => {
  const off = installDom();
  try {
    const { rt, calls, opened } = runtime();
    const all = [ME, { id: "agt_designer", name: "Designer", kind: "agent" }] as Principal[];
    const everyone = { status: "ready" as const, data: all };
    rt.principals = { subscribe: () => () => undefined, getSnapshot: () => everyone };
    const root = await mount(createRoot, page(rt));
    await typeInto(find(root, "composer-field"), "@Designer draw the front page");
    await press(find(root, "composer-send"));
    for (let i = 0; i < 20 && opened.length === 0; i++) await flush();
    assert.deepEqual(calls.find((c) => c.cap === "chat.start")?.input["agentIds"], ["agt_designer"]);
  } finally {
    off();
  }
});
