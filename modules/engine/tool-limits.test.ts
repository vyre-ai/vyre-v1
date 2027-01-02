// 731: with the Space\x27s own internet address set, a turn on its server does not get the engine\x27s own shell or web reading; without one, nothing changes.
import test from "node:test";
import assert from "node:assert/strict";
import { underOutsideAddress } from "./tool-limits.ts";

test("the engine\x27s own shell and web reading go off only while an address is set, and it is read at each turn", async () => {
  const seen: unknown[] = [];
  let on = false;
  const open = underOutsideAddress((async (spec: { builtinsOff?: string[] }) => { seen.push(spec.builtinsOff); return {}; }) as never, () => on);
  await open({ builtinsOff: ["write"] } as never);
  on = true;
  await open({ builtinsOff: ["write", "shell"] } as never);
  await open({} as never);
  assert.deepEqual(seen, [["write"], ["write", "shell", "web_fetch"], ["shell", "web_fetch"]]);
});
