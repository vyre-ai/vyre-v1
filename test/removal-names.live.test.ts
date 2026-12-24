// The list an admin reads before removing somebody names only what that admin could open. Everything else is a number, so nobody learns about a private chat, file or automation from its title.
import test from "node:test";
import assert from "node:assert/strict";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("before removing somebody, an admin sees how many private things there are and never what they are called", async () => {
  const { d, stop } = await world();
  try {
    const mia = (cap: string, input: Record<string, unknown>) => okAs(d, "usr_mia", cap, input);
    await mia("threads.start", { kind: "chat", title: "Asking for a divorce", agentIds: ["agt_helper"] });
    await mia("automations.create", {
      name: "Job hunt reminder",
      definition: { triggers: [{ key: "manual" }], nodes: [] },
    });
    await mia("channels.create", { name: "quiet-room", visibility: "invite", memberIds: ["usr_noah"] });
    await mia("channels.create", { name: "open-room", visibility: "public", memberIds: ["usr_noah"] });

    const moved = await mia("projects.create", { type: "project", title: "Harbour move" });

    const items = (await ok(d, "members.remove_preview", { personId: "usr_mia" })).items as {
      kind: string;
      count: number;
      sample: { id: string; title: string }[];
    }[];
    const of = (kind: string) => items.find((i) => i.kind === kind)!;
    assert.equal(of("private_chats").count, 1);
    assert.deepEqual(of("private_chats").sample, [], "neither the title nor the id of a private chat");
    assert.equal(of("automations").count, 1);
    assert.deepEqual(of("automations").sample, [], "a personal automation");
    assert.equal(of("channels").count, 3, "the two above and the one the project made");
    const channels = of("channels").sample.map((s) => s.title);
    assert.ok(channels.includes("open-room"), "the open channel is named");
    assert.ok(!channels.includes("quiet-room"), "the invite-only one is not");
    assert.deepEqual(
      of("projects").sample.map((s) => [s.id, s.title]),
      [[moved.projectId, "Harbour move"]],
      "a project the admin may open is shown by its name",
    );
  } finally {
    await stop();
  }
});
