// An agent's page adds it to a project, against a real server: who is offered which project, what a press really does, and what a colleague outside a closed project can learn.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps } from "../ui/src/v2/team/live.ts";
import { readFree } from "../ui/src/v2/team/projects.ts";

type W = Awaited<ReturnType<typeof world>>;
const as = (w: W, token: string) =>
  createLiveProvider(
    {
      call: async (cap: string, input: unknown): Promise<unknown> => {
        const r = await api(w.d, token, cap, input as Record<string, unknown>);
        if (r.status !== 200) throw new Error(`${cap}: ${JSON.stringify(r)}`);
        return r.data;
      },
    },
    maps,
    createTestClock(),
  );

test("the page offers only projects whose people I may change, one press puts the agent in, and a closed project is not named to others", async () => {
  const w = await world();
  try {
    const make = async (title: string): Promise<{ projectId: string; recordId: string }> => (await w.o("projects.create", { type: "project", title, idempotencyKey: title })) as { projectId: string; recordId: string };
    const { projectId: shop } = await make("Print shop");
    const { projectId: closed, recordId } = await make("Closed deal");
    await w.o("access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
    await w.d.hooks?.pump?.();
    assert.notEqual((await api(w.d, w.maya.token, "projects.get", { projectId: closed })).status, 200, "it is closed to Maya");
    await w.o("projects.members.set", { projectId: shop, principal: w.maya.personId, role: "member", idempotencyKey: "maya" });
    const { agentId: id } = (await w.o("agents.create", { name: "Tally", role: "You keep books." })).agent as { agentId: string };
    await w.o("access.share", { resource: { type: "agent", id }, subject: { kind: "person", id: w.maya.personId }, level: "use" });
    const [mine, hers] = [as(w, w.d.token), as(w, w.maya.token)];
    const names = async (d: typeof mine): Promise<string[]> => ((await d.get("team.in_projects", { id })) as { projects: { name: string }[] }).projects.map((p) => p.name).sort();
    const free = async (d: typeof mine): Promise<string[]> => ((await readFree(d, id)) as { name: string }[]).map((p) => p.name);

    assert.deepEqual(await names(mine), []);
    assert.ok((await free(mine)).includes("Print shop") && (await free(mine)).includes("Closed deal"));
    assert.ok(!(await free(hers)).includes("Print shop"), "Maya works in it but may not change its people");
    await assert.rejects(hers.act("team.project_add", { id, project: shop }), "the server refuses the press too");
    assert.deepEqual(await names(mine), [], "nothing was added");

    for (const project of [shop, closed]) await mine.act("team.project_add", { id, project });
    assert.deepEqual(await names(mine), ["Closed deal", "Print shop"]);
    assert.ok(!(await free(mine)).some((x) => x === "Print shop" || x === "Closed deal"), "a project it is in is not offered again");
    assert.deepEqual(await names(hers), ["Print shop"], "a project Maya can not open is not named to her");
    for (const projectId of [shop, closed]) {
      const { channelId } = (await w.o("projects.get", { projectId })).project;
      const { channel } = await w.o("channels.get", { channelId });
      assert.ok(JSON.stringify(channel).includes(id), "it sits in the project's chat");
    }
  } finally {
    await w.stop();
  }
});
