// An agent finds the browser tools from the words a person uses: the first search that means a browser brings the whole set (open, look, click, type, script, size), ten everyday ways of asking each reach the
// tool they mean, and "zoom meeting" still finds meetings. The words live on the tools themselves (agent/src/tools/search-words.ts), and the default listed set does not grow.
import test from "node:test";
import assert from "node:assert/strict";
import { ctx, loadGenerated, makeSession } from "../src/tools/harness.ts";

const BROWSER_SET = [
  "chrome_open",
  "chrome_screenshot",
  "chrome_click",
  "chrome_type",
  "chrome_eval",
  "chrome_size",
] as const;

const names = (q: string): string[] => {
  const { session } = makeSession();
  return session.search(ctx(), q).map((t) => t.name);
};

test("the first search that means a browser brings the whole set (open, look, click, type, script, size) in the default eight", () => {
  const found = names("browser");
  for (const n of BROWSER_SET) assert.ok(found.includes(n), `${n} missing from: ${found.join(" ")}`);
});

test("ten ways of asking each find the browser tool they mean", () => {
  const asks: ReadonlyArray<readonly [string, string]> = [
    ["open a web page", "chrome_open"],
    ["take a screenshot of the page", "chrome_screenshot"],
    ["click a button on the page", "chrome_click"],
    ["type text into a field on the page", "chrome_type"],
    ["evaluate javascript in the page", "chrome_eval"],
    ["run a script on the page", "chrome_eval"],
    ["evaluate", "chrome_eval"],
    ["set the browser window size to phone size", "chrome_size"],
    ["resize the browser window", "chrome_size"],
    ["zoom the browser page", "chrome_size"],
  ];
  for (const [ask, want] of asks) {
    const found = names(ask);
    assert.ok(found.includes(want), `"${ask}" wanted ${want}, got: ${found.join(" ")}`);
  }
});

test("zoom finds both the browser size tool and meetings, and zoom meeting still finds meetings first", () => {
  const zoom = names("zoom");
  assert.ok(zoom.includes("chrome_size"), `chrome_size missing from: ${zoom.join(" ")}`);
  assert.ok(zoom.some((n) => n.startsWith("zoom_meetings")), `meetings missing from: ${zoom.join(" ")}`);
  const meeting = names("zoom meeting");
  assert.ok(meeting[0]?.startsWith("zoom_meetings"), `zoom meeting got: ${meeting.join(" ")}`);
});

test("the default listed set does not grow to hold the browser tools", () => {
  const { defaults } = loadGenerated();
  const { session } = makeSession();
  const listed = new Set(session.toolsFor(ctx()).listed.map((t) => t.name));
  for (const n of BROWSER_SET) {
    assert.equal(defaults.has(n), false, `${n} entered the frozen default list`);
    assert.equal(listed.has(n), false, `${n} is listed at the start`);
  }
});
