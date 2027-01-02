// The open tab of New site says so to the browser. Without the mark a screen reader cannot tell which of the three ways is chosen, and the button check calls a press on the open tab dead (release run 25 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { NewSiteSheet } from "./NewSiteSheet.tsx";
import { AppsDataProvider } from "../../../v2/editor/data.tsx";

test("New site marks the open tab as the chosen one, and only that one", () => {
  const html = renderToStaticMarkup(
    <AppsDataProvider value={{} as never}>
      <NewSiteSheet onClose={() => undefined} onMade={() => undefined} />
    </AppsDataProvider>,
  );
  const tabs = [...html.matchAll(/<[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, 3);
  assert.deepEqual(
    tabs.map((t) => [/data-testid="([^"]+)"/.exec(t)?.[1], /aria-selected="([^"]+)"/.exec(t)?.[1]]),
    [["new-site-repo", "true"], ["new-site-upload", "false"], ["new-site-agent", "false"]],
  );
});
