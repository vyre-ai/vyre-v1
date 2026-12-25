// A page that is still loading shows the one calm loading sign, never a lone line of words.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, installDom, mount, textOf } from "../../../../../ui/src/testing/dom.ts";
import type { LiveQuery, ScreenHooks } from "../../../../../client/src/index.ts";
import type { ShellRuntime } from "../../shell/providers/runtime.tsx";
import { createSample } from "./conversation/sample.ts";
import { GoalsPage } from "./goals/GoalsPage.tsx";
import { TaskDetail } from "./tasks/TaskDetail.tsx";

const never = (): Promise<unknown> => new Promise(() => undefined);
const LOADING = { status: "loading" } as const;
const waiting: LiveQuery<unknown> = { subscribe: () => () => undefined, getSnapshot: () => LOADING as never };

test("the goals page shows the loading sign while it waits", async () => {
  const off = installDom();
  const root = await mount(
    createRoot as never,
    <GoalsPage call={never} changes={undefined} now={0} me="usr_ilian" nameOf={(id) => id} openGoal={() => undefined} agents={[]} assistantId="agt_assistant" />,
  );
  assert.ok(find(root, "quiet"), "the sign is there");
  assert.doesNotMatch(textOf(find(root, "goals-page")!), /Loading/);
  off();
});

test("a task that is still opening shows the loading sign", async () => {
  const off = installDom();
  const conv = createSample("idle");
  const screens: ScreenHooks = { query: () => waiting as never };
  const rt = {
    screens,
    call: never,
    connection: conv.data.connection,
    principals: { subscribe: () => () => undefined, getSnapshot: () => LOADING },
    recordTitle: () => undefined,
    me: { id: "usr_ilian", name: "Ilian Ibarra", kind: "person" },
    clock: conv.data.clock,
    space: { id: "northwind", kind: "team", name: "Northwind" },
    assistant: { id: "agt_assistant", name: "Assistant" },
    aiConnected: true,
    deferredModules: new Set<string>(),
    isDeferred: () => false,
    calendarConnected: false,
    open: () => undefined,
    openUrl: () => undefined,
  } as unknown as ShellRuntime;
  const root = await mount(createRoot as never, <TaskDetail rt={rt} taskId="tsk_1" />);
  assert.ok(find(root, "quiet"), "the sign is there");
  assert.doesNotMatch(textOf(find(root, "task-detail-loading")!), /Opening/);
  off();
});
