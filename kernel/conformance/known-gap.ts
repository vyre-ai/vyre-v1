// A known gap: a law (K1 to K10) or a hard case that today's code does not keep. It is a node:test `todo`, the way golden/steps mark a flow with gaps
// (see golden/steps/04-offline-conflict.test.ts): the body runs on every run and prints its failure without failing the run, so the gap stays in view.
// `slice` names the slice of DESIGN-engine-2 part 14 that closes it. When the body passes, a diagnostic says so, and the slice's author removes the mark
// (changes `gap(` to `test(`): from then on the law is a real test and a regression fails the build.
import { test } from "node:test";
import type { TestContext } from "node:test";

export function gap(name: string, slice: string, why: string, fn: (t: TestContext) => unknown | Promise<unknown>): void {
  test(`${name} [known gap, ${slice}]`, { todo: `${slice}: ${why}` }, async (t) => {
    await fn(t);
    t.diagnostic(`GAP CLOSED: "${name}" passes now; remove the gap mark (${slice})`);
  });
}
