// A server claimed without a name is called after its owner at the next start, so no screen says "your Space". A name someone chose is never changed.
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_TOKEN, bootFreshSpace, claimFreshSpace, startDaemon, stopper } from "../apps/app/tests/support/fresh-space.ts";

test("an unnamed server is named after its owner when it next starts, and keeps a name someone then gives it", async () => {
  const first = await bootFreshSpace(undefined, false, true);
  let stop = first.stop;
  const boot = async (): Promise<(cap: string, input?: unknown) => Promise<{ space: { name: string } }>> => {
    await stop();
    const d = await startDaemon(first.dir, ["--space", first.space]);
    stop = stopper(d.child);
    return async (cap, input = {}) => {
      const r = await fetch(`${d.url}/v1/${cap.replace(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify(input),
      });
      const body = (await r.json()) as { data: { space: { name: string } } };
      assert.equal(r.status, 200, JSON.stringify(body));
      return body.data;
    };
  };
  try {
    await claimFreshSpace(first, "correct horse battery staple 9");
    let call = await boot();
    assert.equal((await call("spaces.get")).space.name, "Ilian's Space");
    await call("spaces.update", { name: "Harbor Lane" });
    call = await boot();
    assert.equal((await call("spaces.get")).space.name, "Harbor Lane");
  } finally {
    await stop();
  }
});
