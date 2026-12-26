// An admin removes somebody who made or shared in a closed project. What they had in it stays among its own people: the first of them leads it and has its folder and files. The admin and the company's
// owner get nothing of it, also when the server stops halfway and the removal is done again.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";

type Row = Record<string, string>;
interface Case {
  name: string;
  /** who is in it beside Noah, who made it */
  beside: Array<"lea" | "tess">;
  leaves: "noah" | "lea";
  /** whom the admin picks for the projects and the files */
  picks?: "tess";
  /** the admin leaves the projects and the files where they are */
  retain?: boolean;
  kill?: string;
  /** the server stopped here while the channel became a project, and the removal is the first thing after */
  half?: string;
  /** the server's look for what is half made went by before the removal, and only that everybody has their access was not written down */
  late?: boolean;
  /** leads it beside Noah */
  leads?: "tess";
  /** made a project of their own whose folder lies in this one; its own page is open to the company */
  inner?: "noah" | "lea";
  /** in the closed chat of that project too, and not in the closed one around it */
  innerChat?: "ada";
  /** who leads it after */
  lead: "noah" | "lea" | "tess" | "owner";
  /** who has what the one who left had in it */
  has: "noah" | "lea" | "tess" | "owner";
}
const CASES: Case[] = [
  { name: "the maker of one that was a channel", beside: ["lea", "tess"], leaves: "noah", lead: "lea", has: "lea" },
  { name: "the maker, and the admin picks somebody who is in it", beside: ["lea", "tess"], leaves: "noah", picks: "tess", lead: "tess", has: "tess" },
  { name: "the maker, and the admin moves nothing", beside: ["lea", "tess"], leaves: "noah", retain: true, lead: "lea", has: "lea" },
  { name: "somebody who does not lead it", beside: ["lea", "tess"], leaves: "lea", lead: "noah", has: "noah" },
  { name: "the last one in it", beside: [], leaves: "noah", lead: "owner", has: "owner" },
  { name: "the maker, and somebody else leads it too", beside: ["lea", "tess"], leaves: "noah", leads: "tess", lead: "tess", has: "tess" },
  { name: "whoever began it, with only the folder there", beside: ["lea", "tess"], leaves: "noah", half: "move-record", lead: "lea", has: "lea" },
  { name: "whoever began it, before anybody has their access", beside: ["lea", "tess"], leaves: "noah", half: "move-told", lead: "lea", has: "lea" },
  { name: "whoever began it, after the server looked for what is half made", beside: ["lea", "tess"], leaves: "noah", half: "move-told", late: true, lead: "lea", has: "lea" },
  { name: "the maker, with a second project of theirs in it", beside: ["lea", "tess"], leaves: "noah", inner: "noah", lead: "lea", has: "lea" },
  { name: "the maker, with a project of somebody else in it", beside: ["lea", "tess"], leaves: "noah", inner: "lea", lead: "lea", has: "lea" },
  { name: "the maker, with a second project in it that somebody else talks in", beside: ["lea", "tess"], leaves: "noah", inner: "noah", innerChat: "ada", lead: "lea", has: "lea" },
  { name: "the maker, with a second project in it, stopped halfway", beside: ["lea", "tess"], leaves: "noah", inner: "noah", kill: "heir-files", lead: "lea", has: "lea" },
  { name: "stopped before the files have their new owner", beside: ["lea", "tess"], leaves: "noah", kill: "heir-files", lead: "lea", has: "lea" },
  { name: "stopped before the project has its new maker", beside: ["lea", "tess"], leaves: "noah", kill: "move-heir", lead: "lea", has: "lea" },
];

test("somebody of a closed project is removed", { concurrency: 8, timeout: 600_000 }, async (t) => {
  await Promise.all(
    CASES.map((c) =>
      t.test(c.name, async (t) => {
        const dir = seededDir();
        let up: Held = await hold(dir);
        t.after(() => {
          up.child.kill("SIGKILL");
          fs.rmSync(dir, { recursive: true, force: true });
        });
        const rows = (sql: string, ...args: string[]): Row[] => {
          const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
          db.exec("PRAGMA busy_timeout = 5000");
          try {
            return db.prepare(sql).all(...args) as Row[];
          } finally {
            db.close();
          }
        };
        const owner = as(up.d, up.d.token);
        const people = {
          ada: await join(up.d, owner, "Admin", "ada", "ada"),
          noah: await join(up.d, owner, "Member", "noah", "noah"),
          lea: await join(up.d, owner, "Member", "lea", "lea"),
          tess: await join(up.d, owner, "Member", "tess", "tess"),
          owner: { id: (await owner("spaces.get")).data.space.owner as string, token: up.d.token },
        };
        const by = (who: keyof typeof people): Caller => as(up.d, people[who].token);
        const ok = async (out: ReturnType<Caller>, what: string): Promise<Awaited<ReturnType<Caller>>["data"]> => {
          const r = await out;
          assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data)}`);
          return r.data;
        };

        const memberIds = c.beside.map((n) => people[n].id);
        const { channelId } = (await ok(by("noah")("channels.create", { name: "margins", visibility: "invite", memberIds }), "channel")).channel;
        const kill = async (at: string, during: () => ReturnType<Caller>): Promise<void> => {
          fs.writeFileSync(path.join(dir, "kill-at"), at);
          const answered = during().then((r) => `it answered ${r.status}`, () => up.gone);
          assert.equal(await Promise.race([up.gone, answered]), "SIGKILL", "the server was killed at that moment");
          fs.rmSync(path.join(dir, "kill-at"));
          up = await hold(dir);
        };
        const begin = (): ReturnType<Caller> => by("noah")("projects.from_channel", { channelId });
        if (c.half) {
          await kill(c.half, begin);
          if (c.late) {
            const finished = (what: string): Promise<true> => waitFor(async () => (rows("SELECT 1 AS y FROM projects_from_channel WHERE done = 1").length ? true : null), 100_000, () => `${what} ${hostLog(up.d)}`);
            const undone = (): void => {
              const db = new DatabaseSync(path.join(dir, "modules.db"));
              db.exec("PRAGMA busy_timeout = 5000");
              assert.equal(db.prepare("UPDATE projects_from_channel SET done = 0").run().changes, 1);
              db.close();
            };
            await finished("finished at the start");
            undone();
            await finished("finished again, for whoever began it");
            undone();
          }
          await ok(by("ada")("members.remove", { personId: people.noah.id, plan: [] }), "the removal");
        } else await ok(begin(), "it becomes a project");
        await waitFor(async () => (rows("SELECT 1 AS y FROM projects_from_channel WHERE done = 1").length ? true : null), 100_000, () => `the project is finished: ${JSON.stringify(rows("SELECT * FROM projects_from_channel"))} ${hostLog(up.d)}`);
        const p = rows("SELECT projectId, recordId, folderId, channelId FROM projects_project")[0]!;
        if (c.half) {
          const sees = async (who: keyof typeof people): Promise<number[]> =>
            Promise.all([by(who)("projects.get", { projectId: p.projectId }), by(who)("files.folder.get", { folderId: p.folderId })].map(async (r) => (await r).status));
          for (const n of c.beside) await waitFor(async () => ((await sees(n)).join() === "200,200" ? true : null), 40_000, () => `${n} is in it`);
          for (const n of ["ada", "owner", "noah"] as const) assert.equal((await sees(n)).includes(200), false, `${n} is not in it`);
          assert.deepEqual(rows("SELECT principal FROM projects_member WHERE role = 'lead'").map((r) => r.principal), [people[c.lead].id], "one leads it");
          assert.equal(rows("SELECT createdBy FROM projects_project")[0]!.createdBy, people[c.lead].id);
          return;
        }
        if (c.leads) await ok(by("noah")("projects.members.set", { projectId: p.projectId, principal: people[c.leads].id, role: "lead" }), "a second lead");
        const put = async (who: "noah" | "lea", folderId: string): Promise<string> =>
          (await ok(by(who)("files.create", { name: `${who}.md`, folderId, content: { text: `wage of ${who}` } }), `a file of ${who}`)).file.fileId as string;
        await waitFor(async () => ((await by("ada")("files.folder.get", { folderId: p.folderId })).status !== 200 ? true : null), 20_000, () => "its folder is closed too");
        const sub = (await ok(by(c.leaves)("files.folder.create", { parentId: p.folderId, name: "older" }), "a folder in it")).folder.folderId as string;
        const files = [await put(c.leaves, p.folderId!), await put(c.leaves, sub)];

        const innerProject = async (maker: Caller): Promise<{ projectId: string; folderId: string; files: string[] }> => {
          const { projectId } = await ok(maker("projects.create", { type: "project", title: "second" }), "a second project");
          // a project folder can not be moved any more, so one that lies there from before is written as it was left
          const folderId = (await ok(maker("files.folder.create", { parentId: p.folderId, name: "second" }), "a folder in the closed one")).folder.folderId as string;
          const db = new DatabaseSync(path.join(dir, "modules.db"));
          db.exec("PRAGMA busy_timeout = 5000");
          assert.equal(db.prepare("UPDATE projects_project SET folderId = ? WHERE projectId = ?").run(folderId, projectId).changes, 1);
          db.close();
          await waitFor(async () => ((await by("ada")("files.folder.get", { folderId })).status !== 200 ? true : null), 20_000, () => "that folder is closed too");
          return { projectId, folderId, files: [await put("noah", folderId), await put("lea", folderId)] };
        };
        const opens = async (who: keyof typeof people): Promise<string> => {
          const all = [
            await by(who)("projects.get", { projectId: p.projectId }),
            await by(who)("records.get", { type: "project", recordId: p.recordId }),
            await by(who)("files.folder.get", { folderId: p.folderId }),
            await by(who)("files.folder.get", { folderId: sub }),
            await by(who)("files.read", { fileId: files[0] }),
            await by(who)("files.read", { fileId: files[1] }),
          ];
          return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
        };
        assert.equal(await opens("ada"), "nnnnnn", "the admin is not in it");
        assert.equal(await opens("owner"), "nnnnnn", "nor is the owner");

        const inner = c.inner ? await innerProject(by(c.inner)) : null;
        /** the folder of the project in it, Noah's file there, Lea's file there */
        const opensInner = async (who: keyof typeof people): Promise<string> => {
          if (!inner) return "";
          const all = [await by(who)("files.folder.get", { folderId: inner.folderId }), ...(await Promise.all(inner.files.map((fileId) => by(who)("files.read", { fileId }))))];
          return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
        };
        const innerChat = inner ? rows("SELECT channelId FROM projects_project WHERE projectId = ?", inner.projectId)[0]!.channelId! : "";
        if (c.innerChat) await ok(by(c.inner!)("channels.members.add", { channelId: innerChat, personIds: [people[c.innerChat].id] }), "somebody else in its chat");
        const none = inner ? "nnn" : "";
        for (const n of ["ada", "owner"] as const) assert.equal(await opensInner(n), none, `${n} is not in the project in it`);

        const to = c.picks ? { action: "reassign", to: people[c.picks].id } : c.retain ? { action: "retain" } : null;
        const plan = to ? ["projects", "files"].map((kind) => ({ kind, ...to })) : [];
        const remove = (): ReturnType<Caller> => by("ada")("members.remove", { personId: people[c.leaves].id, plan });
        if (c.kill) {
          await kill(c.kill, remove);
          assert.equal(await opens("ada"), "nnnnnn", "halfway the admin has nothing either");
          assert.equal(await opensInner("ada"), none, "nor of the project in it");
        }
        await ok(remove(), "the removal");

        const inside = (["noah", ...c.beside] as const).filter((n) => n !== c.leaves);
        for (const n of inside) assert.equal(await opens(n), "yyyyyy", `${n} is in it`);
        assert.equal(await opens("ada"), "nnnnnn", "the admin is still not in it");
        assert.equal(await opens("owner"), c.lead === "owner" ? "yyyyyy" : "nnnnnn", "the owner has it only when nobody is left");
        assert.equal(await opens(c.leaves), "nnnnnn", "who is removed is out");

        const heir = people[c.has].id;
        if (inner) {
          for (const n of ["ada", "owner", c.leaves] as const) assert.equal(await opensInner(n), none, `${n} has nothing of the project in it`);
          assert.equal(await opensInner("lea"), "yyy", "lea has all of the project in it");
          assert.deepEqual(rows("SELECT principal FROM projects_member WHERE projectId = ? AND role = 'lead'", inner.projectId).map((r) => r.principal), [people.lea.id], "and leads it");
          // its closed chat stays among its own people; with nobody left there it is the new Lead's
          const chat = rows("SELECT createdBy, mainThread FROM chat_channel WHERE id = ?", innerChat)[0]!;
          assert.equal(chat.createdBy, people[c.innerChat ?? "lea"].id, "who looks after its chat");
          const reads = async (n: keyof typeof people): Promise<boolean> => (await by(n)("chat.messages.list", { threadId: chat.mainThread })).status === 200;
          assert.deepEqual([await reads("lea"), await reads("ada"), await reads("owner")], [!c.innerChat, !!c.innerChat, false], "who reads its chat");
          assert.equal(rows("SELECT owner FROM files_file WHERE id = ?", inner.files[0]!)[0]!.owner, people.lea.id, "and has the file of who left");
        }
        assert.deepEqual(rows("SELECT principal FROM projects_member WHERE projectId = ? AND role = 'lead'", p.projectId!).map((r) => r.principal), [people[c.lead].id], "one leads it");
        assert.deepEqual(rows("SELECT principal FROM projects_member WHERE principal = ?", people.ada.id), []);
        assert.equal(rows("SELECT createdBy FROM projects_project WHERE projectId = ?", p.projectId!)[0]!.createdBy, people[c.lead].id);
        assert.deepEqual([...new Set(rows(`SELECT owner FROM files_file WHERE id IN (?, ?)`, files[0]!, files[1]!).map((r) => r.owner))], [heir], "the files have their new owner");
        assert.equal(rows("SELECT owner FROM files_folder WHERE id = ?", sub)[0]!.owner, heir, "and so has the folder in it");
        assert.equal((await by("ada")("access.share", { resource: { type: "folder", id: p.folderId }, subject: { kind: "person", id: people.ada.id }, level: "manage" })).status === 200, false, "the admin can not let themselves in");
        if (c.has !== "owner")
          await ok(by(c.has)("access.share", { resource: { type: "file", id: files[0] }, subject: { kind: "person", id: people.tess.id }, level: "edit" }), "the new owner decides about the file");
      }),
    ),
  );
});
