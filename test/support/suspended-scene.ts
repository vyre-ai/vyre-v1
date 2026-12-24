// What the owner, the maker and others may do with a question only one person may answer, while that person is suspended (test/person-only-suspended*.live.test.ts).
import assert from "node:assert/strict";
import { api, ok } from "../member-key-kit.ts";
import type { boot } from "../memory-live-kit.ts";
import { until } from "./mail-world.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // the server writes a question only in a licensed Space; a development build takes this

export type Daemon = Awaited<ReturnType<typeof boot>>;
export type Item = { id: string; title: string; state: string; assigned: unknown };
export interface Scene {
  d: Daemon;
  owner: string;
  asked: { id: string; token: string };
  /** may put it away besides the owner: the person who made it, where a person did */
  maker?: string;
  /** may not */
  others: string[];
}
const PUT_AWAY = [["tasks.archive", "tasks.unarchive"], ["tasks.delete", "tasks.restore"]] as const;

export async function pressed(s: Scene, taskId: string): Promise<void> {
  const may = [s.owner, ...(s.maker === undefined ? [] : [s.maker])];
  const refused = async (token: string, cap: string, input: object, when: string): Promise<void> =>
    assert.notEqual((await api(s.d, token, cap, { taskId, ...input })).status, 200, `${cap} ${JSON.stringify(input)} ${when}`);
  for (const t of [...may, ...s.others]) for (const [cap] of PUT_AWAY) await refused(t, cap, {}, "while the person is here");
  await ok(s.d, s.owner, "members.suspend", { personId: s.asked.id, reason: "away" });
  for (const t of s.others) for (const [cap] of PUT_AWAY) await refused(t, cap, {}, "by somebody else");
  for (const t of may) {
    for (const to of ["done", "canceled"]) await refused(t, "tasks.transition", { to, note: "not needed" }, "while suspended");
    await refused(t, "tasks.assign", { slot: "assigned", to: { kind: "person", id: "usr_olivia" } }, "while suspended");
    for (const [cap, back] of PUT_AWAY) {
      await ok(s.d, t, cap, { taskId });
      await ok(s.d, t, back, { taskId });
    }
  }
  const now = (await ok(s.d, s.owner, "tasks.get", { taskId })).task as Item;
  assert.deepEqual([now.assigned, ["done", "canceled"].includes(now.state)], [{ kind: "person", id: s.asked.id }, false], "still open and still theirs");
  await ok(s.d, s.owner, "members.reactivate", { personId: s.asked.id });
  for (const t of may) for (const [cap] of PUT_AWAY) await refused(t, cap, {}, "once the person is back");
}
/** A question the owner cannot see: suspending the person opens it to nobody. */
export async function unseen(s: Scene, taskId: string): Promise<void> {
  await ok(s.d, s.owner, "members.suspend", { personId: s.asked.id, reason: "away" });
  for (const t of [s.owner, ...s.others]) {
    for (const cap of ["tasks.get", ...PUT_AWAY.flat()]) assert.notEqual((await api(s.d, t, cap, { taskId })).status, 200, cap);
    assert.ok(!JSON.stringify(await ok(s.d, t, "tasks.list", { scope: "all" })).includes(taskId), "it is in no list");
  }
}
export const mine = async (d: Daemon, token: string, title: RegExp): Promise<Item> =>
  until(async () => {
    await d.hooks?.pump?.();
    return ((await ok(d, token, "tasks.list", { scope: "mine" })).tasks as Item[]).find((t) => title.test(t.title)) ?? null;
  }, String(title));
