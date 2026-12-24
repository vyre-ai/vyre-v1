// Find things to redact in the panel of a file: an empty list is only called clean when everything was read, and a text that could not be hidden stays in the list.
import test from "node:test";
import assert from "node:assert/strict";
import type { ReactElement } from "react";
import { Text } from "react-native";
import { createRoot } from "test-renderer";
import { find, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import type { FilesViewerData } from "../viewer/data.tsx";
import { RedactPanel, useLayer } from "../viewer/redact.tsx";

installDom();
const NOW = 1_760_000_000_000;
const some = (text: string) => ({ kind: "name", label: "Name", text, count: 1 });

function Panel({ d }: { d: FilesViewerData }): ReactElement {
  const layer = useLayer(d, "f1", "note.md");
  return (
    <>
      <RedactPanel
        layer={layer}
        name={(id) => id}
        now={NOW}
        fileName="note.md"
        path=""
        onDone={() => undefined}
        onAccess={() => undefined}
        onJump={() => undefined}
      />
      <Text testID="said">{layer.said ?? ""}</Text>
    </>
  );
}
/** One data object for the whole test, as the app gives it: a new one each time would read the file again without end. */
const dataOf = (answers: { suggestions: unknown[]; gaps: string[] }[], refuse: string[] = []): FilesViewerData => ({
  name: (id) => id,
  clock: () => ({ now: NOW }),
  agents: [],
  call: async (cap, input) => {
    const text = (input as { text?: string }).text;
    if (cap === "files.redact.detect") return answers.length > 1 ? answers.shift() : answers[0];
    if (cap === "files.marks.list")
      return {
        state: "needs_review",
        version: 1,
        access: "redacted",
        marks: [],
        unplaced: [],
        names: [],
        requests: [],
      };
    if (cap === "files.agent_view") return { state: "needs", name: "note.md", path: "", text: null };
    if (cap === "events.list") return { events: [] };
    if (cap === "files.marks.add" && text !== undefined && refuse.includes(text)) throw new Error("There is no connection.");
    return {};
  },
});
const has = (root: Parameters<typeof find>[0], id: string): boolean => find(root, id) !== null;

test("nothing found in a file that was read whole says so, with no warning", async () => {
  const d = dataOf([{ suggestions: [], gaps: [] }]);
  const root = await mount(createRoot, <Panel d={d} />);
  await press(find(root, "rx-find"));
  assert.match(textOf(find(root, "rx-sug-none")), /Nothing left to suggest/);
  assert.equal(has(root, "rx-gaps"), false);
});

test("nothing found because the contacts could not be read is never called clean; Check again reads them", async () => {
  const d = dataOf([
    { suggestions: [], gaps: ["contacts"] },
    { suggestions: [some("Elena Rivera")], gaps: [] },
  ]);
  const root = await mount(createRoot, <Panel d={d} />);
  await press(find(root, "rx-find"));
  assert.equal(has(root, "rx-sug-none"), false);
  assert.match(textOf(find(root, "rx-gaps")), /Not completely checked.*contacts could not be read/);
  await press(find(root, "rx-again"));
  assert.equal(has(root, "rx-gaps"), false);
  assert.ok(has(root, "rx-accept-Elena Rivera"));
});

test("a long file or one without readable words says which, without a button that would not help", async () => {
  const root = await mount(createRoot, <Panel d={dataOf([{ suggestions: [], gaps: ["text_cut"] }])} />);
  await press(find(root, "rx-find"));
  assert.match(textOf(find(root, "rx-gaps")), /Only the first part of this long file was checked/);
  assert.equal(has(root, "rx-again"), false);
});

test("a name that could not be hidden stays in the list and the panel says so", async () => {
  const d = dataOf([{ suggestions: [some("Elena Rivera"), some("Dana Alvarez")], gaps: [] }], ["Dana Alvarez"]);
  const root = await mount(createRoot, <Panel d={d} />);
  await press(find(root, "rx-find"));
  await press(find(root, "rx-sug-all"));
  assert.equal(has(root, "rx-accept-Elena Rivera"), false);
  assert.ok(has(root, "rx-accept-Dana Alvarez"));
  assert.equal(textOf(find(root, "said")), "1 is not hidden yet. There is no connection.");
});
