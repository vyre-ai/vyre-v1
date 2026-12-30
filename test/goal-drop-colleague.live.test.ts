// On a running Vyre, in a closed project: a file of a colleague who helps on a goal, dropped into the goal's chat, is kept in the goal's folder, though the goal's owner can not open the colleague's own copy. Who does not help can not write in that chat.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { PEOPLE, okAs } from "./vault-turn-asker-kit.ts";

const [olivia, noah, mia] = ["usr_olivia", "usr_noah", "usr_mia"] as const;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : olivia }, device: "mac" };
};

test("the own file of a colleague who helps on the goal reaches its folder, and a name that is taken is said", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { session, now: () => Date.now() } as never);
  try {
    await connect(d);
    const agent = await newAgent(d, "Writer");
    let n = 0;
    const as = (who: string, cap: string, input: Record<string, unknown>) =>
      okAs(d, who, cap, { ...input, idempotencyKey: `gc${++n}` });
    const { projectId, recordId } = await as(olivia, "projects.create", { type: "project", title: "Shared site" });
    await d.hooks?.pump?.();
    // closed to all but the people added: in an open project everybody in the Space may add files, whatever their role in it
    await as(olivia, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
    await as(olivia, "projects.members.set", { projectId, principal: noah, role: "member" });
    await as(olivia, "projects.members.set", { projectId, principal: mia, role: "guest" });
    const { goal } = await as(olivia, "goals.create", {
      title: "Win the lab",
      projectId,
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: agent.id,
      // Mia may only look at the project, and helps on the goal: the goal shares its folder with its helpers
      helpers: [{ kind: "person", id: noah }, { kind: "person", id: mia }],
      finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] },
    });
    const { folderId } = await okAs(d, olivia, "goals.folder", { goalId: goal.id });
    const names = async (): Promise<string[]> =>
      (await okAs(d, olivia, "files.list", { folder: folderId })).files.map((f: { name: string }) => f.name);
    const drop = async (who: string, name: string): Promise<void> => {
      const { roots } = await okAs(d, who, "files.tree", {});
      const mine = roots.find((r: { key: string }) => r.key === "personal").folderId;
      const { file } = await as(who, "files.create", { folderId: mine, name, content: { text: `from ${who}` } });
      await assert.rejects(okAs(d, olivia, "files.get", { fileId: file.fileId }), `${name} is closed to the goal's owner`);
      await as(who, "chat.post", { threadId: goal.threadId, body: "Here it is", attachments: [file.fileId] });
    };
    const until = (f: () => Promise<boolean>): Promise<unknown> =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        return (await f()) ? true : null;
      });
    const said = async (): Promise<string> => JSON.stringify(await okAs(d, olivia, "goals.get", { goalId: goal.id }));

    await drop(noah, "offer.txt");
    await until(async () => (await names()).includes("offer.txt"));

    await drop(mia, "idea.txt");
    await until(async () => (await names()).includes("idea.txt"));

    // a helper posts and adds files there, and changes nothing about the goal
    await assert.rejects(as(noah, "goals.pause", { goalId: goal.id }), /Only somebody who can change this project/);
    const own = (await okAs(d, noah, "files.tree", {})).roots.find((r: { key: string }) => r.key === "personal").folderId;
    const { file: byHand } = await as(noah, "files.create", { folderId: own, name: "by-hand.txt", content: { text: "x" } });
    await assert.rejects(as(noah, "files.copy", { fileId: byHand.fileId, toFolderId: folderId }), /Only somebody who can change this project/);
    // taken off the project, Mia can not write there from the next call on
    await as(olivia, "projects.members.remove", { projectId, principal: mia });
    await assert.rejects(as(mia, "chat.post", { threadId: goal.threadId, body: "Still me" }));

    // Sana is not in the project and does not help
    await assert.rejects(as("usr_sana", "chat.post", { threadId: goal.threadId, body: "Hello" }), /There is no thread by that name/);

    // Olivia's own file under a name the folder has already
    const { roots } = await okAs(d, olivia, "files.tree", {});
    const mine = roots.find((r: { key: string }) => r.key === "personal").folderId;
    const { file } = await as(olivia, "files.create", { folderId: mine, name: "offer.txt", content: { text: "another" } });
    await as(olivia, "chat.post", { threadId: goal.threadId, body: "Mine", attachments: [file.fileId] });
    await until(async () => /left out: the goal's folder already has a file with that name/.test(await said()));
  } finally {
    await d.stop();
  }
});
