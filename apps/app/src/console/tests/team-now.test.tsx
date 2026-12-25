// Console Overview > Working now: before the first answer it shows the quiet sign, never a lone word.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { TeamNowSection } from "../pages/overview/TeamNow.tsx";
import { ConsoleDataProvider } from "../shell/data.tsx";
import { createSampleConsole } from "../shell/sample.ts";

test("before the first answer the list is there, without the word Loading and without saying nobody is here", () => {
  const out = renderToStaticMarkup(
    <ConsoleDataProvider value={createSampleConsole().data}>
      <TeamNowSection />
    </ConsoleDataProvider>,
  );
  assert.ok(out.includes('data-testid="team-now-rows"'));
  assert.ok(out.includes('data-testid="quiet"'), out);
  assert.ok(!out.replace(/<[^>]*>/g, "").includes("Loading"), "no lone word on screen; a screen reader still hears it");
  assert.ok(!out.includes('data-testid="team-now-none"'));
});
