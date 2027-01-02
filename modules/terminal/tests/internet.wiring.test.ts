// 731: the daemon reaches the terminals by name, so a name that is missing or wrong would leave open terminals running and no one told.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as terminal from "../impl.ts";

test("the internet address is given the terminals to apply it to and to close", () => {
  const daemon = readFileSync(new URL("../../../host/src/daemon/daemon.ts", import.meta.url), "utf8");
  const wired = daemon.slice(daemon.indexOf("createInternetHost({")).slice(0, 900);
  for (const [dep, name] of [["workspaceSubnets", "agentSubnets"], ["applyWorkspaces", "applyInternetAddress"], ["closeWorkspaces", "closeOpenWorkspaces"]] as const) {
    assert.match(wired, new RegExp(`${dep}: [^\\n]*terminalExport\\("${name}"\\)\\?\\.\\(\\)`), dep);
    assert.equal(typeof (terminal as Record<string, unknown>)[name], "function", name);
  }
});
