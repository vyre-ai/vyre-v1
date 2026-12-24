// The terminal sheet (owner, 1 Dec 2026, #931, rc.45 on Larkin): the text started a quarter of the way in instead of at the sheet's padding, and the chat's right pane could be read past the sheet's right edge.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { SCRIM_BLUR, SheetScrim } from "./WorkParts.tsx";
import { SCREEN_WRAP } from "./xterm-frame.ts";

test("the screen's box is left-aligned, so the text starts at the pane's padding however wide the sheet is", () => {
  assert.equal(SCREEN_WRAP.justifyContent, "flex-start");
  assert.equal(SCREEN_WRAP.display, "flex");
});

test("the page behind an inset sheet is dimmed and blurred, so nothing of it can be read past the sheet's edges", () => {
  const out = renderToStaticMarkup(<SheetScrim windowWidth={1440} />);
  assert.match(out, /backdrop-filter:blur\(18px\)/);
  assert.match(out, /data-testid="sheet-scrim"/);
  assert.equal(renderToStaticMarkup(<SheetScrim windowWidth={500} />), "", "a phone has no inset sheet, so no scrim");
  assert.equal((SCRIM_BLUR as unknown as Record<string, string>)["backdropFilter"], "blur(18px)");
});
