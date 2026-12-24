// The Files sidebar asks what was learned in the last day. Its question must stay the same from one draw to the next: a time taken to the millisecond made every answer start a new question, without end.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { FilesDataProvider, FilesStateProvider, FilesTree } from "../tree/index.ts";
import { createSampleFiles } from "../list/sample.ts";

test("drawing the Files sidebar again, later, asks the same questions", () => {
  const s = createSampleFiles();
  const start = s.data.clock().now;
  let later = 0;
  const asked = new Set<string>();
  const data = {
    ...s.data,
    clock: () => ({ ...s.data.clock(), now: start + later }),
    live: ((cap, input) => {
      asked.add(cap + " " + JSON.stringify(input));
      return s.data.live(cap, input);
    }) as typeof s.data.live,
  };
  const draw = (): void =>
    void renderToStaticMarkup(
      <FilesDataProvider value={data}>
        <FilesStateProvider initial={{}}>
          <FilesTree />
        </FilesStateProvider>
      </FilesDataProvider>,
    );
  draw();
  const first = [...asked];
  assert.ok(first.some((a) => a.startsWith("memory.learned ")));
  for (later of [1, 250, 5_000, 60_000]) draw();
  assert.deepEqual([...asked], first);
});
