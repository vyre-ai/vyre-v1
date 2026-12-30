// What the Feedback sheet tells a plain member about where a report goes: it reads the Space's setting and the member's own switch, so a member must be allowed
// to read both. If they could not, the sheet would guess (ticket 739).
import test from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";

test("reports live: a member reads the two settings that say where their feedback goes", async () => {
  const h = await bootHour("reports-member");
  try {
    const email = "pia@firm.test";
    const member = h.person("member", "pia", email, "correct-horse-battery-9");
    await join(h, member, await invite(h, email), { device: "web" });
    const space = await member.call("settings.get", { key: "reports.vyre" });
    assert.equal(space.row.value, "on");
    const own = await member.call("settings.get", { key: "reports.send" });
    assert.equal(own.row.value, true);
    await h.owner.call("reports.policy_set", { policy: "ask" });
    assert.equal((await member.call("settings.get", { key: "reports.vyre" })).row.value, "ask", "a change by an admin reaches the member");
  } finally {
    await h.stop();
  }
});
