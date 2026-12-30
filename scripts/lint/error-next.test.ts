// @nocache  (it reads the whole tree)
// Ticket 729: every error names the next step. An error written with an empty list of next steps fails the join.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ERROR_CODES, NEXT_LABEL } from "../../packages/contracts/src/errors.ts";
import { makeError } from "../../host/src/routes/errors.ts";
import { emptyNext } from "./error-next.ts";
import { stepsFor } from "../../modules/engine/handlers/extra/turn-steps.ts";
import { KNOWN_CODES, wordsFor } from "../../apps/app/src/places/chats/conversation/status.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("it finds an error written with no next step, and leaves other lists called next alone", () => {
  assert.deepEqual(emptyNext(`throw new VyreErr({ code: "a.b", message: "x {", next: [], traceId: t });`), [1]);
  assert.deepEqual(emptyNext(`const e = {\n  code,\n  cause: { source: "internal" },\n  next: [] as NextStep[],\n};`), [4]);
  assert.deepEqual(emptyNext(`return { traceId, details: { a: 1 }, next: [] };`), [1]);
  assert.deepEqual(emptyNext(`const e = { code, message: "use } here", next: [] };`), [1]);
  assert.deepEqual(emptyNext(`const e = { code, next: [ /* none yet */ ] };`), [1]);
  assert.deepEqual(emptyNext(`const e = { ...failed.error, next: [] };`), [1]);
  assert.deepEqual(emptyNext(`const out: Sections = { now: [], next: [], waiting: [] };`), []);
  assert.deepEqual(emptyNext(`const page = { rows: [], next: [] };\nconst e = { code: "a.b" };`), []);
});

test("no error in the product is written with an empty list of next steps", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.ts", "*.tsx"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\n")
    .filter((f) => f !== "" && !/(^|\/)(tests?|fixtures|testkit)\/|\.test\.|(^|\/)sample\.ts$|^scripts\//.test(f));
  const found = files.flatMap((f) => {
    let text: string;
    try {
      text = readFileSync(resolve(ROOT, f), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    return emptyNext(text).map((line) => `${f}:${line}`);
  });
  assert.deepEqual(found, [], "give each of these a next step a person can take");
});

test("every code in the catalogue has a next step with words on it", () => {
  for (const def of ERROR_CODES) {
    assert.ok(def.next.length > 0, def.code);
    for (const kind of def.next) assert.ok(NEXT_LABEL[kind], `${def.code} ${kind}`);
  }
});

test("an error handed an empty list still names the next steps of its code", () => {
  const err = makeError("permission.no_grant", "t", { next: [] });
  assert.deepEqual(err.next.map((n) => n.kind), ["ask_access", "contact_admin"]);
});

test("a failed answer never says just to ask again when asking again fails the same way", () => {
  const cannot = ["agent_paused", "engine.folder_off", "engine.link_insecure", "engine.goal_budget", "engine.budget", "engine.step_limit", "no_account", "engine.cli_missing", "engine.no_model", "engine.signin_missing", "engine.folder_missing"];
  const screen = KNOWN_CODES.filter((code) => !wordsFor(code).retryable || (wordsFor(code).next ?? []).length > 0);
  for (const code of new Set([...cannot, ...screen])) {
    assert.ok(stepsFor(code).length > 0, code);
    for (const step of stepsFor(code)) assert.ok(!["Ask it again", "Try again"].includes(step.label), `${code}: ${step.label}`);
  }
  assert.deepEqual(stepsFor("engine.weird"), [{ kind: "retry", label: "Ask it again" }]);
});
