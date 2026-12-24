// The pause guards measure time on a machine other work shares, so one pause over the bound can be the machine. A real stall is in the code and shows on every go; so a red go is run again, and the guard
// fails only when every go was over the bound. Each red go is printed as it happens. Only pauses are run again: anything `attempt` throws fails at once.
import assert from "node:assert/strict";

export const ATTEMPTS = 3;

/** `attempt` answers with the report of its pauses, or null when there were none. */
export async function quietOnce(name: string, attempt: (n: number) => Promise<string | null>): Promise<void> {
  const red: string[] = [];
  for (let n = 1; n <= ATTEMPTS; n++) {
    const report = await attempt(n);
    if (report === null) return;
    red.push(`${name}, go ${n} of ${ATTEMPTS}: over the bound\n${report}`);
    process.stderr.write(`[guard] ${red.at(-1)}\n`);
  }
  assert.fail(`${name}: over the bound in all ${ATTEMPTS} goes\n${red.map((r) => r.slice(0, 2000)).join("\n")}`);
}
