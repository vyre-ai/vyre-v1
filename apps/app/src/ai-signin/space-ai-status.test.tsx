// The Space AI key card says its whole sentence: in a narrow card it wraps to a second line, it is not cut off with dots.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { SpaceAiStatus } from "./SpaceAiStatus.tsx";

test("an admin with no Space key reads the whole line about where to add one", () => {
  const out = renderToStaticMarkup(
    <SpaceAiStatus call={async () => ({})} initial={{ key: { set: false, mayManage: true }, admin: null }} />,
  );
  const note = /<div style="([^"]*)">Add one in Console, under AI/.exec(out)?.[1] ?? "";
  assert.match(note, /line-clamp:2/);
});
