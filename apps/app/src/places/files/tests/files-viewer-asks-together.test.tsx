// A file page far from the server is one wait, not two: what a note needs besides its contents (its links) is asked for as soon as the file says what it is.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { mount, flush, installDom } from "../../../../../../ui/src/testing/dom.ts";
import { FileViewer } from "../viewer/FileViewer.tsx";
import { FilesViewerDataProvider } from "../viewer/data.tsx";
import { createSampleViewer } from "../viewer/sample.ts";

installDom();

test("a note's links are asked for while its contents are still on their way", async () => {
  const s = createSampleViewer();
  const asked: string[] = [];
  const data = {
    ...s.data,
    call: (cap: string) => {
      asked.push(cap);
      if (cap === "files.get") return Promise.resolve({ file: { size: 1, kind: "markdown" } });
      return new Promise<never>(() => undefined);
    },
  };
  const m = await mount(
    createRoot,
    <FilesViewerDataProvider value={data as never}>
      <FileViewer fileId="f_note" />
    </FilesViewerDataProvider>,
  );
  await flush();
  assert.ok(asked.includes("files.viewer_data"));
  assert.ok(asked.includes("memory.graph"), asked.join(" "));
  m.unmount?.();
});
