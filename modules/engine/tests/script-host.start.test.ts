// A started server can run scripts before anything else has used the engine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptHolder } from "../../../agent/src/tools/script.ts";
import { setEngineHost } from "../runtime.ts";

test("run_script has its sandbox as soon as the server hands the engine its host half", () => {
  scriptHolder.host = null;
  try {
    setEngineHost({ dataDir: "/nowhere" } as never);
    assert.ok(scriptHolder.host);
  } finally {
    setEngineHost(null);
    scriptHolder.host = null;
  }
});
