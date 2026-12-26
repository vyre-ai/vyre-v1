// On a running Vyre: a person asks their own agent for a project. Where a question is needed (Ask first, or Auto in a chat that read outside words) it comes once, before anything is made, and the yes makes the project with
// its chat and its folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, clock, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

interface Row {
  projectId: string;
  title: string;
  channelId?: string;
}

test("ask: one yes makes the project with its chat, and nothing is asked a second time", async (t) => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const lead = await newAgent(d, "Lead");
    const other = await newAgent(d, "Writer");
    // time moves on between chats: what is made in the same moment as outside words counts as made from them
    const later = (mode: string): Promise<string> => {
      clock.t += 1000;
      return chat(d, lead.id, mode);
    };
    const projects = async (): Promise<Row[]> => (await ok<{ projects: Row[] }>(d, "projects.list", {})).projects;
    const cases: [string, string, Record<string, unknown>, string?][] = [
      ["a plain project", "Office move", {}],
      ["a project with another agent in it", "Roof repair", { members: [{ principal: other.id, role: "member" }] }],
      ["Auto, in a chat that read outside words", "Van rental", {}, "auto"],
      ["Auto, outside words, with stages and another agent", "Shop floor", { stages: [{ title: "Plan" }, { title: "Done" }], members: [{ principal: other.id, role: "member" }] }, "auto"],
    ];
    const pages = async (title: string): Promise<number> =>
      (await ok<{ rows: { fields: { title?: string } }[] }>(d, "records.query", { type: "project", limit: 100 })).rows.filter((r) => r.fields.title === title).length;
    const chats = async (title: string): Promise<number> =>
      (await ok<{ channels: { name: string }[] }>(d, "channels.list", {})).channels.filter((c) => c.name.toLowerCase().replaceAll("-", " ") === title.toLowerCase()).length;
    for (const [name, title, more, mode = "ask"] of cases)
      await t.test(name, async () => {
        const c = await later(mode);
        if (mode !== "ask") await turn(d, c, lead.id, "terminal_run", { command: "date -u +%s" });
        const said = (await turn(d, c, lead.id, "projects_create", {
          type: "project",
          title,
          idempotencyKey: `one-yes-${title}`,
          ...more,
        })) as string | Hold;
        // in Auto the agent is told that it waits, and the question stands beside that
        const asked = typeof said === "string" ? (await holds(d))[0]! : said;
        assert.equal(asked?.capName, "projects.create", JSON.stringify([said, asked]));
        assert.equal((await projects()).some((p) => p.title === title), false, "nothing is made before the yes");
        assert.deepEqual([await pages(title), await chats(title)], [0, 0], "no page and no chat is left before the yes");
        const yes = await call(d, "tasks.act", { taskId: asked.taskId, action: "approve", idempotencyKey: `yes-${title}` });
        assert.equal(yes.status, 200, JSON.stringify(yes.data));
        const made = await waitFor(async () => {
          await d.hooks?.pump?.();
          const again = await holds(d);
          assert.deepEqual(again.map((h) => h.capName), [], "no second question");
          return (await projects()).find((p) => p.title === title) ?? null;
        });
        assert.ok(made.channelId, "its chat is there");
        assert.deepEqual([await pages(title), await chats(title)], [1, 1], "one page and one chat");
      });
    await t.test("Never ask, in a chat that read outside words: refused, and nothing is left behind", async () => {
      const c = await later("never");
      await turn(d, c, lead.id, "terminal_run", { command: "date -u +%s" });
      const said = await turn(d, c, lead.id, "projects_create", { type: "project", title: "Stock count", idempotencyKey: "one-yes-stock" });
      assert.match(String(said), /TOOL RESULT failed/);
      assert.deepEqual([await pages("Stock count"), await chats("Stock count"), (await holds(d)).length], [0, 0, 0]);
    });
    await t.test("Auto, with no outside words, asks nothing", async () => {
      const c = await later("auto");
      const said = await turn(d, c, lead.id, "projects_create", { type: "project", title: "Tea round", idempotencyKey: "one-yes-tea" });
      assert.equal(typeof said, "string", JSON.stringify(said));
      assert.ok((await projects()).find((p) => p.title === "Tea round")?.channelId, `the project and its chat are there: ${said}`);
    });
    const roles = async (projectId: string): Promise<string[]> =>
      (await ok<{ members: { principal: string; role: string }[] }>(d, "projects.members.list", { projectId })).members.map((m) => `${m.principal.slice(0, 4)}${m.role}`).sort();
    const asLead: [string, string, Record<string, unknown>][] = [
      ["lead", "Night shift", { lead: lead.id }],
      ["a member with the role lead", "Day shift", { members: [{ principal: lead.id, role: "lead" }] }],
    ];
    for (const [name, title, more] of asLead)
      for (const mode of ["auto", "ask"])
        await t.test(`${mode}: the agent names itself as ${name}: it is in as a member, the person leads, and the answer says so`, async () => {
          const c = await later(mode);
          const name2 = `${title} ${mode}`;
          const said = (await turn(d, c, lead.id, "projects_create", { type: "project", title: name2, idempotencyKey: `one-yes-${name2}`, ...more })) as string | Hold;
          if (mode === "ask") {
            assert.equal((said as Hold).capName, "projects.create", JSON.stringify(said));
            const yes = await call(d, "tasks.act", { taskId: (said as Hold).taskId, action: "approve", idempotencyKey: `yes-${name2}` });
            assert.equal(yes.status, 200, JSON.stringify(yes.data));
          } else assert.match(String(said), /Lead is in it as a member, and .+ leads it\./);
          const made = await waitFor(async () => {
            await d.hooks?.pump?.();
            return (await projects()).find((p) => p.title === name2) ?? null;
          });
          assert.deepEqual(await roles(made.projectId), ["agt_member", "usr_lead"]);
          assert.deepEqual([await pages(name2), await chats(name2)], [1, 1], "one page and one chat");
        });
    // last: the rule stays for the rest of this server
    await t.test("a rule that the owner answers for access: Auto asks before anything is made, and one yes makes it whole; Never ask leaves nothing", async () => {
      await ok(d, "gate.rules.set", { act: "authority", scope: "space", mode: "hold", approvers: "owner" });
      const never = await later("never");
      const refused = await turn(d, never, lead.id, "projects_create", { type: "project", title: "Quiet rule", idempotencyKey: "one-yes-quiet" });
      assert.match(String(refused), /TOOL RESULT failed/);
      assert.deepEqual([await pages("Quiet rule"), await chats("Quiet rule")], [0, 0]);
      const c = await later("auto");
      const said = (await turn(d, c, lead.id, "projects_create", { type: "project", title: "Ruled", idempotencyKey: "one-yes-ruled" })) as string | Hold;
      const asked = typeof said === "string" ? (await holds(d))[0]! : said;
      assert.equal(asked?.capName, "projects.create", JSON.stringify([said, asked]));
      assert.deepEqual([await pages("Ruled"), await chats("Ruled")], [0, 0], "nothing is made before the yes");
      const yes = await call(d, "tasks.act", { taskId: asked.taskId, action: "approve", idempotencyKey: "yes-ruled" });
      assert.equal(yes.status, 200, JSON.stringify(yes.data));
      const made = await waitFor(async () => {
        await d.hooks?.pump?.();
        assert.deepEqual((await holds(d)).map((h) => h.capName), [], "no second question");
        return (await projects()).find((p) => p.title === "Ruled") ?? null;
      });
      assert.ok(made.channelId, "its chat is there");
      assert.deepEqual([await pages("Ruled"), await chats("Ruled")], [1, 1]);
    });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
