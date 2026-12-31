// Reads what the list checks printed: which counts can be rewritten, and what a person still has to decide.

export interface CountFix {
  file: string;
  line: number;
  from: number;
  to: number;
}

/** One line for each list that only a person can answer. */
const STEPS: Record<string, string> = {
  "kernel/conformance/k6-gate.law.test.ts": "Who may use it: add its decision to kernel/conformance/authority-decisions.json. The lead signs this list.",
  "kernel/conformance/k7-source.law.test.ts": "Does it copy what was said in a chat or saved from a page? CHAT_COPIES or ARRIVALS in lib/outside.ts, else kernel/conformance/source-sorted.json.",
  "kernel/conformance/k8-repeat.law.test.ts": "What happens when it is sent twice? Give it a repeat key, or name it in kernel/conformance/idempotency-none.json.",
  "test/words-answered.test.ts": "Can it carry words to others? CHECKED in host/src/gateway/words-answered.ts, else test/support/words-let-through.ts.",
  "test/plan-mode-decided.test.ts": "May an agent use it in Plan mode? Add it to NOT_IN_PLAN in lib/chat-mode.ts, or to the housekeeping list in test/plan-mode-decided.test.ts.",
  "modules/mcp/tests/server.coverage.test.ts": "Do agents get it? Say so in packages/contracts/src/mcp-coverage.ts.",
  "lib/words/audit.test.ts": "What does the history say when it is used? Add the sentence in lib/words/audit.ts.",
  "scripts/tool-tokens.test.ts": "What agents are shown of their tools grew. Shorten the descriptions. The limit in scripts/tool-tokens-baseline.json is raised only by hand, with the reason.",
  "host/tests/loader.stub.test.ts": "It has no handler yet: add it to the handlers of its module.",
  "host/tests/make-emits.registers.test.ts": "The product does not start with it. Usually a missing handler.",
  "testkit/tests/createTestSpace.test.ts": "The product does not start with it. Usually a missing handler.",
};

const blocks = (out: string): { file: string; text: string }[] =>
  out
    .split(/^FAIL +/m)
    .slice(1)
    .map((text) => ({ file: text.split(" ")[0]!.trim(), text }));

export function nextSteps(out: string): string[] {
  const steps = blocks(out).map(({ file }) => STEPS[file] ?? `${file} is red: read it with node scripts/test-run.mjs --files ${file}`);
  return [...new Set(steps)];
}

/** A test that counts the actions of a module says both numbers and its own line, so the number can be rewritten. */
export function countFixes(out: string, root: string): CountFix[] {
  const fixes: CountFix[] = [];
  for (const { file, text } of blocks(out)) {
    if (!/^modules\/[^/]+\/tests\/.+\.test\.ts$/.test(file)) continue;
    const numbers = /actual: (\d+),\s+expected: (\d+),/.exec(text);
    const at = new RegExp(`${(root + file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+):`).exec(text);
    if (numbers && at) fixes.push({ file, line: Number(at[1]), from: Number(numbers[2]), to: Number(numbers[1]) });
  }
  return fixes;
}

/** The checks that turn red when an action is new or changed. */
export const LISTS = [
  "agent/tests/tools.naive.test.ts",
  "contracts/tests/frozen-events.test.ts",
  "packages/contracts/tests/frozen-capabilities.test.ts",
  "kernel/conformance/k6-gate.law.test.ts",
  "kernel/conformance/k7-source.law.test.ts",
  "kernel/conformance/k8-repeat.law.test.ts",
  "test/words-answered.test.ts",
  "test/plan-mode-decided.test.ts",
  "modules/mcp/tests/server.coverage.test.ts",
  "lib/words/audit.test.ts",
  "scripts/tool-tokens.test.ts",
  "host/tests/loader.stub.test.ts",
  "host/tests/make-emits.registers.test.ts",
  "testkit/tests/createTestSpace.test.ts",
];
