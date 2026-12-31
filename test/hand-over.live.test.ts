// A person hands a request that waits for them to a colleague, on a real server. The colleague they chose gets it; their stand-in only while they are away; and handing over never opens a request to somebody.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, scriptedModel, seededDir } from "./support/live.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Person } from "./support/people.ts";

const person = (p: Person) => ({ kind: "person", id: p.id });

test("a request goes to the colleague who was chosen, and opens itself to nobody", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), scriptedModel(async function* () { yield { type: "text", text: "Fine." }; }));
  try {
    const owner = as(d, d.token);
    const [ann, bea, cara, noah] = [await join(d, owner, "Admin", "ann", "Ann Archer"), await join(d, owner, "Admin", "bea", "Bea Baker"), await join(d, owner, "Admin", "cara", "Cara Cole"), await join(d, owner, "Member", "noah", "Noah North")];
    const [Ann, Bea, Noah] = [as(d, ann.token), as(d, bea.token), as(d, noah.token)];
    const ask = async (by: Caller, kind = "answer"): Promise<string> => {
      const r = await by("tasks.create", { title: "Which office do we take", kind, assigned: person(ann) });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.task.id;
    };
    const hand = (taskId: string, to: Person) => Ann("tasks.delegate", { taskId, to: person(to) });

    // Bea can open a request they asked for themselves, and has a stand-in of their own for when they are busy
    assert.equal((await Bea("notifications.delegate.set", { chain: [person(cara)] })).status, 200);
    for (const kind of ["answer", "approve"]) {
      const id = await ask(Bea, kind);
      const r = await hand(id, bea);
      assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.data)}`);
      assert.deepEqual(r.data.passedTo, person(bea), "chosen and there: it is theirs, not the stand-in's");
    }

    // somebody who may not open it does not get it, and still may not open it
    const closed = await ask(owner);
    assert.equal((await Noah("tasks.get", { taskId: closed })).status, 404, "the premise: Noah can not open it");
    const refused = await hand(closed, noah);
    assert.equal(refused.data.error?.details?.reason ?? refused.data.details?.reason, "nobody_can_act", JSON.stringify(refused.data));
    assert.equal((await Noah("tasks.get", { taskId: closed })).status, 404);

    // a member who can open it already may get it
    const open = await ask(Noah);
    const back = await hand(open, noah);
    assert.equal(back.status, 200, JSON.stringify(back.data));
    assert.deepEqual(back.data.passedTo, person(noah));

    // away: the stand-in, and the answer says who
    assert.equal((await Bea("notifications.away.set", { until: Date.now() + 86_400_000, delegate: person(cara) })).status, 200);
    const away = await hand(await ask(as(d, cara.token)), bea);
    assert.equal(away.status, 200, JSON.stringify(away.data));
    assert.deepEqual(away.data.passedTo, person(cara));
  } finally {
    await d.stop();
  }
});
