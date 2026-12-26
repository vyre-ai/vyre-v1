// A company Automation that is on stops posting while its channel is archived, and while its owner is suspended or a guest. It goes on when that is over, without anybody turning it on again.
import assert from "node:assert/strict";
import test from "node:test";
import { bootReach } from "./support/reach-kit.ts";

test("a company automation posts only while its channel is in use and its owner works here", { timeout: 200_000 }, async (t) => {
  const r = await bootReach();
  t.after(() => r.stop());
  type Any = any;
  const noah = { kind: "person", id: "usr_noah" };
  await r.must("owner", "access.roles.assign", { subject: noah, roleId: "rol_admin" });
  const { channel } = await r.must("owner", "channels.create", { name: "launch", visibility: "public", memberIds: ["usr_noah"], agentIds: [] });
  const threadId = channel.mainThreadId as string;
  const steps = (to: string) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: to, text: "Good morning" } }] });
  const company = async (to: string): Promise<string> => {
    const { id } = (await r.must("owner", "automations.create", { name: "hello", definition: steps(to) })).automation;
    await r.must("owner", "automations.promote", { automationId: id, confirm: true });
    // it changed hands: whoever it was made for is still here, and is not the one who answers for it now
    await r.must("owner", "automations.set_owner", { automationId: id, ownerId: "usr_noah" });
    return id;
  };
  const automationId = await company(threadId);
  await r.must("usr_noah", "automations.set_enabled", { automationId, enabled: true });
  const { automation } = await r.must("owner", "automations.get", { automationId });
  assert.deepEqual([automation.kind, automation.ownerId, automation.status], ["space", "usr_noah", "on"]);

  const times = async (): Promise<number> => (await r.must("owner", "chat.messages.list", { threadId })).messages.filter((m: Any) => m.body === "Good morning").length;
  /** One run to its end, and how many messages there are after it. */
  const run = async (): Promise<[string, number]> => {
    const { runId } = await r.must("owner", "automations.run", { automationId });
    for (let i = 0; i < 300; i++) {
      await r.d.hooks?.pump?.();
      const { status } = (await r.must("owner", "runs.get", { runId })).run;
      if (status === "succeeded" || status === "failed") return [status, await times()];
      await new Promise((x) => setTimeout(x, 60));
    }
    return assert.fail("the run never ended");
  };
  assert.deepEqual(await run(), ["succeeded", 1]);

  const channelId = channel.channelId as string;
  const roles = ((await r.must("owner", "access.principals.get", { principal: noah })).principal.roles as string[]).filter((x) => x !== "rol_guest");
  assert.ok(roles.length > 0);
  const pauses: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["archived channel", () => r.must("owner", "channels.archive", { channelId }), () => r.must("owner", "channels.unarchive", { channelId })],
    ["suspended owner", () => r.must("owner", "members.suspend", { personId: noah.id }), () => r.must("owner", "members.reactivate", { personId: noah.id })],
    [
      "owner made a guest",
      async () => {
        await r.must("owner", "access.roles.assign", { subject: noah, roleId: "rol_guest" });
        for (const roleId of roles) await r.must("owner", "access.roles.unassign", { subject: noah, roleId });
      },
      async () => {
        for (const roleId of roles) await r.must("owner", "access.roles.assign", { subject: noah, roleId });
      },
    ],
  ];
  const got: Record<string, unknown> = {};
  const want: Record<string, unknown> = {};
  let sent = 1;
  for (const [what, begin, end] of pauses) {
    const before = await times();
    await begin();
    const [during, after] = await run();
    got[what] = [during, after - before];
    want[what] = ["failed", 0];
    await end();
    got[`${what}, over`] = (await run())[0];
    want[`${what}, over`] = "succeeded";
    sent++;
  }
  assert.deepEqual(got, want);
  assert.equal(await times(), sent);
});
