// A check that must hold for every person asks the server who they all are. While the server could not take in the last change of access, that list can miss somebody: then the
// check is refused, for the owner too, and it answers again once the list is right. Fault: the table access.sync reads is renamed, then put back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { boot, post, seededDirFrom } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);

test("a list of people that is out of date is refused, never handed out", async () => {
  const dir = seededDir();
  const lists: (readonly string[])[] = [];
  const d = await boot(dir, {
    echo: (ctx: { everyone(): readonly string[] }) => {
      lists.push(ctx.everyone());
      return {};
    },
  });
  const ask = async (): Promise<{ status: number; body: { error?: { code?: string } } }> => {
    const r = await post(d, "/v1/example/echo", {});
    return { status: r.status, body: (await r.json()) as { error?: { code?: string } } };
  };
  try {
    const before = await ask();
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.ok(lists[0]!.length > 1, "the list names the people of the Space");

    d.db!.run("ALTER TABLE access_grants RENAME TO access_grants_held");
    try {
      const made = await post(d, "/v1/agents/create", { name: "Desk", role: "You help.", idempotencyKey: "es-1" });
      assert.equal(made.status, 200, await made.text());
      const during = await ask();
      assert.equal(during.body.error?.code, "internal.unavailable", JSON.stringify(during.body));
      assert.equal(lists.length, 1, "no list was handed out");
    } finally {
      d.db!.run("ALTER TABLE access_grants_held RENAME TO access_grants");
    }

    let after = await ask();
    for (let i = 0; i < 40 && after.status !== 200; i++) {
      await new Promise((r) => setTimeout(r, 250));
      after = await ask();
    }
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.deepEqual([...lists[1]!].sort(), [...lists[0]!].sort());
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
