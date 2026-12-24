// An agent somebody keeps to themselves, gave to one colleague, or made in a private chat does not exist for anybody else on a real server: not for an admin, not for the owner of the Space.
// They read the same answer as for an agent nobody ever made, and no list has it. What an admin keeps: how many there are per person, and stopping them all.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

test("a private agent is not there for an admin, the owner of the Space or a colleague", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-private-"));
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
    await ok("identity.claim_owner", { code, spaceId: SPACE, username: "olivia", displayName: "Olivia", password: PASSWORD, ...device, keys: KEYS });
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session.token as string;
    const join = async (username: string, role: string): Promise<{ token: string; id: string }> => {
      const invite = await ok("members.invites.create", { role, idempotencyKey: key() }, olivia);
      const inviteCode = decodeURIComponent(new URL(invite.link as string).pathname.split("/").pop() ?? "");
      const j = await ok("members.accept", { code: inviteCode, username, password: PASSWORD, ...device, keys: KEYS });
      return { token: j.token as string, id: j.personId as string };
    };
    const ruby = await join("ruby", "rol_member");
    const sam = await join("sam", "rol_member");
    const kim = await join("kim", "rol_member");
    const adam = await join("adam", "rol_admin");

    const make = async (name: string, token: string, x: Record<string, unknown> = {}): Promise<string> =>
      (await ok("agents.create", { name, idempotencyKey: key(), ...x }, token)).agent.agentId as string;
    const diary = await make("Diary", ruby.token, { sharing: "me" });
    const lent = await make("Lent", ruby.token, { sharing: "me" });
    await ok("access.share", { resource: { type: "agent", id: lent }, subject: { kind: "person", id: sam.id }, level: "use", idempotencyKey: key() }, ruby.token);
    const team = await make("Scout", olivia);
    const chat = (await ok("threads.start", { kind: "chat", title: "Ruby and Sam", agentIds: [team], idempotencyKey: key() }, ruby.token)).thread.threadId as string;
    await ok("threads.members.add", { threadId: chat, personId: sam.id, idempotencyKey: key() }, ruby.token);
    const made = await ok("threads.agent.create", { threadId: chat, name: "Whisper", idempotencyKey: key() }, ruby.token);
    const whisper = (made.agentId ?? made.agent.agentId) as string;
    await d.hooks!.pump();

    const out: [string, string][] = [["the owner of the Space", olivia], ["an admin", adam.token], ["a colleague", kim.token]];
    const ways: [string, Record<string, unknown>][] = [
      ["agents.get", {}],
      ["agents.update", { patch: { name: "Taken" } }],
      ["agents.pause", {}],
      ["agents.resume", {}],
      ["agents.set_owner", { ownerId: adam.id }],
      ["agents.delete", {}],
    ];
    const none = "agt_7q3z9x4k000001";
    const wrong: string[] = [];
    for (const [label, id] of [["kept to oneself", diary], ["given to a colleague", lent], ["of a private chat", whisper]] as const) {
      for (const [who, token] of out) {
        for (const [cap, input] of ways) {
          const said = async (agentId: string): Promise<string> => {
            const r = await post(cap, { ...input, agentId, ...(cap === "agents.get" ? {} : { idempotencyKey: key() }) }, token);
            return JSON.stringify([r.status, r.error]).replaceAll(agentId, "ID").replace(/"traceId":"[^"]*"/, "");
          };
          const [real, fake] = [await said(id), await said(none)];
          if (real !== fake || !real.includes("not_found")) wrong.push(`${cap} as ${who}, agent ${label}: ${real}, made up: ${fake}`);
        }
        if (JSON.stringify(await ok("agents.list", {}, token)).includes(id)) wrong.push(`agents.list as ${who}, agent ${label}`);
      }
      // a chat with it and work for it answer alike too (the agent's own id is all that differs)
      for (const [who, token] of out) {
        for (const [cap, input] of [
          ["chat.start", (a: string) => ({ kind: "chat", agentIds: [a] })],
          ["tasks.create", (a: string) => ({ title: "Do it", assigned: { kind: "agent", id: a } })],
        ] as [string, (a: string) => Record<string, unknown>][]) {
          const said = async (a: string): Promise<string> => {
            const r = await post(cap, { ...input(a), idempotencyKey: key() }, token);
            return JSON.stringify([r.status, r.error]).replaceAll(a, "ID").replace(/"traceId":"[^"]*"/, "");
          };
          const [real, fake] = [await said(id), await said(none)];
          if (real !== fake || !real.includes("That agent does not exist.")) wrong.push(`${cap} as ${who}, agent ${label}: ${real}, made up: ${fake}`);
        }
      }
      const own = await post("agents.get", { agentId: id }, ruby.token);
      if (own.status !== 200) wrong.push(`agent ${label} is gone for its own person: ${JSON.stringify(own.error)}`);
    }
    assert.deepEqual(wrong, []);
    for (const id of [lent, whisper]) await ok("agents.get", { agentId: id }, sam.token);

    // the list of what somebody owns, shown before they are removed, does not name them either
    for (const [who, token] of [["the owner of the Space", olivia], ["an admin", adam.token]] as const) {
      const list = JSON.stringify(await ok("members.remove_preview", { personId: ruby.id }, token));
      for (const [name, id] of [["Diary", diary], ["Lent", lent], ["Whisper", whisper]] as const)
        assert.ok(!list.includes(name) && !list.includes(id), `${name} is named to ${who} before Ruby is removed: ${list}`);
    }

    // an admin still manages the agent everybody may use, and one that is opened to everybody later
    await ok("agents.update", { agentId: team, patch: { name: "Scout two" }, idempotencyKey: key() }, adam.token);
    // what an admin keeps without opening any of them
    const row = async (): Promise<Data> => ((await ok("agents.people_summary", {}, adam.token)).people as Data[]).find((p) => p.personId === ruby.id)!;
    assert.equal((await row()).privateAgents, 3);
    await ok("agents.pause_person", { personId: ruby.id, paused: true, idempotencyKey: key() }, adam.token);
    assert.equal((await row()).paused, true);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
