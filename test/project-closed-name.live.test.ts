// On a booted server: a project closed to the company keeps its name for the people in it, on its page and in their list, and follows a new name. Nobody outside it reads the name.
import test from "node:test";
import assert from "node:assert/strict";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("the people in a closed project see its name, a person outside it does not", { timeout: 120_000 }, async () => {
  const w = await world();
  try {
    const made = await ok(w.d, "projects.create", { type: "project", title: "Fire Carl" });
    const projectId = String(made.projectId);
    const recordId = String(made.recordId);
    await ok(w.d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    await ok(w.d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
    await w.d.hooks?.pump?.();
    const page = async () => String((await okAs(w.d, "usr_mia", "projects.get", { projectId })).project.title);
    const listed = async (who: string) =>
      ((await okAs(w.d, who, "projects.list", {})).projects as Array<{ projectId: string; title: string }>).find((p) => p.projectId === projectId)?.title;
    assert.equal(await page(), "Fire Carl");
    assert.equal(await listed("usr_mia"), "Fire Carl");
    assert.equal(await listed("usr_noah"), undefined);
    // the page of the record itself stays closed to them, as it was
    await assert.rejects(okAs(w.d, "usr_mia", "records.get", { type: "project", recordId }));
    await assert.rejects(okAs(w.d, "usr_noah", "projects.get", { projectId }));

    await ok(w.d, "records.update", { type: "project", recordId, patch: { title: "Thank Carl" } });
    await w.d.hooks?.pump?.();
    assert.equal(await page(), "Thank Carl");
  } finally {
    await w.stop();
  }
});
