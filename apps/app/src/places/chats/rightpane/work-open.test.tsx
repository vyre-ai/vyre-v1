// The Computer tab says, for each thing the agent has open, when it closes or why it stays; open ports and browser tabs are rows too.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { RightPaneDataProvider } from "./data.tsx";
import type { ChatRightPaneData } from "./data.tsx";
import { WorkSections } from "./WorkSections.tsx";
import { closingWords } from "./open-words.ts";
import type { WorkspaceData, WorkspaceView } from "./work-model.ts";
import { createSample } from "./sample.ts";
import type { PaneDeps } from "./actions.ts";

const MIN = 60_000;

test("the words for when a thing closes, or why it stays", () => {
  const row = { kind: "terminal" as const, id: "t", name: "t" };
  assert.equal(closingWords({ ...row, closesAt: 5 * MIN }, 0), "Closes in 5 minutes");
  assert.equal(closingWords({ ...row, closesAt: MIN + 1 }, 0), "Closes in 2 minutes");
  assert.equal(closingWords({ ...row, closesAt: 30 }, 0), "Closes now");
  assert.equal(closingWords({ ...row, closesAt: 23 * 60 * MIN }, 0), "Closes in 23 hours");
  assert.equal(closingWords({ ...row, stays: "typed" }, 0), "Stays: something is typed in it");
  assert.equal(closingWords({ ...row, stays: "running" }, 0), undefined);
  assert.equal(closingWords(undefined, 0), undefined);
});

test("terminals say when they close; open ports and browser tabs are on the same pane", async () => {
  const off = installDom();
  try {
    const s = createSample();
    const now = s.data.clock().now;
    const view: WorkspaceView = {
      state: "running",
      canAttach: true,
      sessions: [{ name: "build", terminalId: "trm_build", state: "idle", lastCommand: "npm test", owner: { kind: "agent" } }],
      open: [
        { kind: "terminal", id: "trm_build", name: "build", closesAt: now + 5 * MIN },
        { kind: "server", id: "port:3000", name: "Port 3000 (node)", stays: "running" },
        { kind: "tab", id: "tab1", name: "Pricing page", where: "own", stays: "typed" },
      ],
    };
    const workspace: WorkspaceData = {
      watch: (_a, on) => {
        on(view);
        return () => undefined;
      },
      wake: async () => undefined,
      attach: async () => undefined,
    };
    const data: ChatRightPaneData = { ...s.data, agent: { agentId: s.data.agent.agentId, name: s.data.agent.name }, workspace, browser: s.data.browser };
    const deps: PaneDeps = { call: async () => ({}), note: () => undefined };
    const root = await mount(
      createRoot,
      <RightPaneDataProvider value={data}>
        <WorkSections deps={deps} window={{ start: 0, end: 500 }} />
      </RightPaneDataProvider>,
    );
    await flush();
    assert.match(textOf(find(root, "row-session-build")), /\$ npm test.*Closes in 5 minutes/);
    assert.match(textOf(find(root, "row-port:3000")), /Port 3000 \(node\)/);
    assert.match(textOf(find(root, "row-tab-tab1")), /Pricing page.*In your Chrome.*something is typed in it/);
  } finally {
    off();
  }
});
