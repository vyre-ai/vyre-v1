// An agent shared only with people by name stays among them when its person goes, on a real server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

for (const how of ["leaves", "is removed"] as const)
  test(`somebody ${how}: an agent shared by name goes to who could change it, else it pauses, and never to the admin`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-named-"));
    const d = await bootOn(dir);
    let n = 0;
    const post = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Reply> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(input),
      });
      const b = (await r.json()) as { data?: unknown; error?: Reply["error"] };
      return { status: r.status, data: b.data as Data, ...(b.error ? { error: b.error } : {}) };
    };
    const ok = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Data> => {
      const r = await post(cap, input, token);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.error)}`);
      return r.data!;
    };
    const key = () => `ap-${++n}`;
    try {
      const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
      const device = { deviceName: "Mac", deviceClass: "desktop" };
      await ok("identity.claim_owner", {
        code,
        spaceId: SPACE,
        username: "olivia",
        displayName: "Olivia",
        password: PASSWORD,
        ...device,
        keys: KEYS,
      });
      const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session
        .token;
      const join = async (username: string, role: string): Promise<{ token: string; id: string }> => {
        const invite = await ok("members.invites.create", { role, idempotencyKey: key() }, olivia);
        const inviteCode = decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? "");
        const j = await ok("members.accept", { code: inviteCode, username, password: PASSWORD, ...device, keys: KEYS });
        return { token: j.token, id: j.personId };
      };
      const ruby = await join("ruby", "rol_member");
      const sam = await join("sam", "rol_member");
      const tess = await join("tess", "rol_member");
      const noah = await join("noah", "rol_member");
      const kim = await join("kim", "rol_member");
      const gus = await join("gus", "rol_guest");
      const adam = await join("adam", "rol_admin");
      const make = async (name: string) =>
        (await ok("agents.create", { name, sharing: "me", idempotencyKey: key() }, ruby.token)).agent;
      type Made = Awaited<ReturnType<typeof make>>;
      const give = (a: Made, personId: string, level: string, conditions?: Record<string, unknown>) =>
        ok(
          "access.share",
          {
            resource: { type: "agent", id: a.agentId },
            subject: { kind: "person", id: personId },
            level,
            ...(conditions ? { conditions } : {}),
            idempotencyKey: key(),
          },
          ruby.token,
        );
      const put = async (a: Made) =>
        (
          await ok(
            "files.create",
            { folderId: a.folderId, name: "hush.txt", content: { text: "RUBY SECRET" }, idempotencyKey: key() },
            ruby.token,
          )
        ).file.fileId;
      const settle = async () => {
        for (let i = 0; i < 4; i++) await d.hooks!.pump();
      };

      const changed = await make("SecretPlans"); // tess may use it, sam and noah may change it, sam first
      const used = await make("SecretDiary"); // sam may only use it
      const guests = await make("SecretGuest"); // only a guest and somebody suspended may change it
      const short = await make("SecretWeek"); // sam may change it for one week
      const withAdmin = await make("SecretBoss"); // ruby chose the admin
      const alone = await make("SecretAlone"); // nobody else knows it
      const resting = await make("SecretRest"); // paused already, so leaving does not pause it
      await ok("agents.pause", { agentId: resting.agentId }, ruby.token);
      await settle();
      await give(changed, tess.id, "use");
      await give(changed, sam.id, "edit");
      await give(changed, noah.id, "edit");
      await give(used, sam.id, "use");
      await give(guests, gus.id, "edit");
      await give(guests, kim.id, "edit");
      await give(short, sam.id, "edit", { expiresAt: Date.now() + 7 * 86_400_000 });
      await give(withAdmin, adam.id, "edit");
      // ruby's routines: only her own eyes have seen what they say
      // only an admin shares an agent with everyone, so a member has a team agent from the time they were one
      const teamAgent = async (who: { token: string; id: string }, name: string): Promise<Made> => {
        const role = { subject: { kind: "person", id: who.id }, roleId: "rol_admin" };
        await ok("access.roles.assign", { ...role, idempotencyKey: key() }, olivia);
        const { agent } = await ok("agents.create", { name, sharing: "everyone", idempotencyKey: key() }, who.token);
        await ok("access.roles.unassign", { ...role, idempotencyKey: key() }, olivia);
        const again = await post("agents.create", { name: `${name} two`, sharing: "everyone", idempotencyKey: key() }, who.token);
        assert.equal(again.status, 403, "a member again before anybody goes");
        return agent;
      };
      const team = await teamAgent(ruby, "Reception");
      const samsTeam = await teamAgent(sam, "Intake");
      const samsOwn = (
        await ok("agents.create", { name: "SecretSam", sharing: "me", idempotencyKey: key() }, sam.token)
      ).agent;
      const samsGroup = (
        await ok("agents.create", { name: "SecretGroup", sharing: "me", idempotencyKey: key() }, sam.token)
      ).agent;
      const members = [ruby.id, sam.id].map((id) => ({ kind: "person", id }));
      const group = (await ok("access.groups.create", { name: "Trial team", members, idempotencyKey: key() }, olivia))
        .group;
      await settle();
      await ok(
        "access.share",
        {
          resource: { type: "agent", id: samsGroup.agentId },
          subject: { kind: "group", id: group.id },
          level: "edit",
          idempotencyKey: key(),
        },
        sam.token,
      );
      for (const [a, token] of [
        [team, ruby.token],
        [samsTeam, sam.token],
      ] as const)
        await ok(
          "access.share",
          {
            resource: { type: "agent", id: a.agentId },
            subject: { kind: "role", id: "rol_member" },
            level: "use",
            idempotencyKey: key(),
          },
          token,
        );
      for (const a of [samsTeam, samsOwn])
        await ok(
          "access.share",
          {
            resource: { type: "agent", id: a.agentId },
            subject: { kind: "person", id: ruby.id },
            level: "edit",
            idempotencyKey: key(),
          },
          sam.token,
        );
      await settle();
      const routine = async (a: Made): Promise<string> =>
        (
          await ok(
            "agents.routine.save",
            {
              agentId: a.agentId,
              title: "SecretRoutine",
              cron: "0 9 * * 1-5",
              prompt: "RUBY SECRET PROMPT",
              idempotencyKey: key(),
            },
            ruby.token,
          )
        ).routine.routineId;
      const stay = new Map<string, string>();
      for (const [what, a] of [
        ["an agent only she knows", alone],
        ["an agent that goes to a colleague", changed],
        ["an agent that goes to the admin she chose", withAdmin],
        ["an agent that pauses", used],
        ["a colleague's agent shared by name", samsOwn],
        ["a colleague's agent for a group the new owner is not in", samsGroup],
      ] as const)
        stay.set(what, await routine(a));
      const move = new Map([
        ["her team agent", await routine(team)],
        ["a colleague's team agent", await routine(samsTeam)],
      ]);
      await ok("members.suspend", { personId: kim.id }, olivia);
      await settle();
      const files = new Map<Made, string>();
      for (const a of [changed, used, guests, short, withAdmin]) files.set(a, await put(a));
      const reads = async (a: Made, token: string) =>
        (await post("files.read", { fileId: files.get(a)!, as: "text" }, token)).status === 200;
      assert.equal(await reads(changed, sam.token), true, "who may change it reads its files already");

      if (how === "leaves") await ok("spaces.leave", { confirm: true }, ruby.token);
      else {
        const plan = await ok("members.remove_preview", { personId: ruby.id }, adam.token);
        assert.equal(plan.pausesPrivateAgents, 4, "the admin is told how many private agents pause");
        const seen = JSON.stringify(plan);
        assert.ok(!seen.includes("Secret"), "the plan names none of them");
        const listed = plan.items.find((x) => x.kind === "routines");
        assert.equal(
          listed?.count,
          move.size,
          "the plan counts the team's; one given only to a group is not there for an admin",
        );
        await ok(
          "members.remove",
          { personId: ruby.id, plan: [{ kind: "routines", action: "reassign", to: tess.id }] },
          adam.token,
        );
      }
      await settle();

      const row = (a: Made) => ({
        ...(d.db!.all("SELECT ownerId, paused FROM agents_agent WHERE id = ?", a.agentId)[0] as object),
      });
      assert.deepEqual(
        row(changed),
        { ownerId: sam.id, paused: 0 },
        "the first who could change it has it, and it works on",
      );
      const holder = (id: string) =>
        (d.db!.all("SELECT owner_id FROM access_resources WHERE id = ?", id)[0] as { owner_id: string }).owner_id;
      assert.deepEqual([holder(changed.agentId), holder(changed.folderId)], [sam.id, sam.id], "its folder goes along");
      assert.equal(holder(used.folderId), ruby.id, "the folder of one that pauses stays behind");
      assert.deepEqual(row(used), { ownerId: ruby.id, paused: 1 }, "use alone is no reason to get its files");
      assert.deepEqual(row(guests), { ownerId: ruby.id, paused: 1 }, "not a guest, not somebody suspended");
      assert.deepEqual(row(short), { ownerId: ruby.id, paused: 1 }, "one week is not for good");
      assert.deepEqual(row(withAdmin), { ownerId: adam.id, paused: 0 }, "an admin ruby chose is one of her people");
      const rt = (id: string) => ({
        ...(d.db!.all("SELECT ownerId, enabled FROM agents_routine WHERE id = ?", id)[0] as object),
      });
      for (const [what, id] of stay)
        assert.deepEqual(rt(id), { ownerId: ruby.id, enabled: 0 }, `the routine on ${what} stops and goes to nobody`);
      for (const [what, id] of move)
        assert.deepEqual(
          rt(id),
          how === "leaves" ? { ownerId: ruby.id, enabled: 0 } : { ownerId: tess.id, enabled: 0 }, // off until tess has read it and switches it on
          `the routine on ${what}`,
        );
      // even with its number, and with the agent awake again, nobody else starts it or is told what it says
      const press = await post(
        "agents.routine.run_now",
        {
          agentId: withAdmin.agentId,
          routineId: stay.get("an agent that goes to the admin she chose")!,
          idempotencyKey: key(),
        },
        adam.token,
      );
      assert.notEqual(press.status, 200, "run now is for the person whose routine it is");
      assert.equal(await reads(changed, sam.token), true);
      for (const [who, token] of [
        ["the admin", adam.token],
        ["the owner of the Space", olivia],
      ] as const)
        for (const a of [changed, used, guests, short]) {
          assert.equal(await reads(a, token), false, `${who} reads nothing in it`);
          const take = await post("agents.set_owner", { agentId: a.agentId, ownerId: adam.id }, token);
          assert.notEqual(take.status, 200, `${who} does not take it afterwards`);
        }
      const told = async (token: string) => JSON.stringify(await ok("tasks.list", { scope: "all" }, token));
      assert.ok(!(await told(adam.token)).includes("Secret"), "the admin is told no name");
      const names = [...new Set((await told(olivia)).match(/Secret\w+/g))].sort();
      assert.deepEqual(names, ["SecretDiary", "SecretGuest", "SecretWeek"], "the owner is asked about those that paused, and hears of no other");
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
