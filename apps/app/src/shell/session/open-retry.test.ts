// open-retry.ts: a failed fetch on the first open is tried again by itself, a few times; an answer from the Space never is.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { CapError } from "../../../../../client/src/gateway/index.ts";
import { OPEN_RETRY_MS, openRetryDelay, scheduleOpenRetry } from "./open-retry.ts";

test("a failed fetch is tried again once after 300 ms, then shown", () => {
  const e = new TypeError("Failed to fetch");
  assert.equal(openRetryDelay(e, 0), 300);
  assert.equal(openRetryDelay(e, OPEN_RETRY_MS.length), null);
});

test("an answer from the Space, and anything that is not a failed fetch, is not tried again here", () => {
  assert.equal(
    openRetryDelay(new CapError({ message: "no", code: "auth.unauthenticated", traceId: "t", status: 401 }), 0),
    null,
  );
  assert.equal(
    openRetryDelay(new CapError({ message: "boom", code: "internal.unexpected", traceId: "t", status: 500 }), 0),
    null,
  );
  assert.equal(openRetryDelay(new Error("This sign-in no longer matches the Space"), 0), null);
  assert.equal(openRetryDelay("nope", 0), null);
});

test("a try again that was taken back never fires: a replaced shell does not re-open the session it left", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let opens = 0;
    const cancel = scheduleOpenRetry(() => void (opens += 1), 300);
    cancel(); // the effect was cleaned up: sign out, another Space, an invite opened
    mock.timers.tick(1000);
    assert.equal(opens, 0, "no late re-open after the cleanup");
    const kept = scheduleOpenRetry(() => void (opens += 1), 300);
    mock.timers.tick(299);
    assert.equal(opens, 0, "not before its wait");
    mock.timers.tick(1);
    assert.equal(opens, 1, "a try that was not taken back still happens, once");
    kept(); // cancelling after it fired is harmless
    mock.timers.tick(1000);
    assert.equal(opens, 1);
  } finally {
    mock.timers.reset();
  }
});

test("the shell takes the pending try back in its effect cleanup and does not set the attempt after it", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./ShellHost.tsx", import.meta.url), "utf8");
  assert.match(
    src,
    /cancelRetry\.current\?\.\(\);\s*cancelRetry\.current = null;\s*opened\?\.close\("shell effect cleanup"\)/,
    "the cleanup cancels the try",
  );
  assert.match(src, /if \(!off\) setAttempt/, "a fired try checks the shell is still the current one");
});
