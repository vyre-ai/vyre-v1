// What a person's Assistant makes at their request is theirs, exactly as if they had made it themselves (lead, 24 Dec 2026): they add a colleague, rename it and put it away. Each thing is made twice on a
// booted server, once by the Assistant and once by its person, and the person then does the same with both.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, find, type Reach, type Who } from "./support/reach-kit.ts";

const BEN = "usr_sana";
type Obj = Record<string, unknown>;
/** The id of the thing a call made: `made.record.id`. */
const idIn = (made: Obj, thing: string, key = "id"): string => String((made[thing] as Obj)[key]);
type Call = [cap: string, input: Obj];
interface Thing {
  what: string;
  cap: string;
  input: (who: Who, by: string) => Obj;
  then: (made: Obj) => Call[];
}

let r: Reach;
const personal: Record<string, string> = {};
before(async () => {
  r = await bootReach();
  for (const who of ["owner", "member"] as const)
    personal[who] = String(find(await r.must(who, "files.tree", {}), (x) => x["key"] === "personal")?.["folderId"]);
});
after(async () => {
  await r?.stop();
});

const give = (type: string, id: string): Call => [
  "access.share",
  { resource: { type, id }, subject: { kind: "person", id: BEN }, level: "edit" },
];
const THINGS: Thing[] = [
  {
    what: "project",
    cap: "projects.create",
    input: (_who, by) => ({ type: "project", title: `Clinic move ${by}` }),
    then: (m) => [
      ["projects.members.set", { projectId: m.projectId, principal: BEN, role: "member" }],
      ["projects.members.set", { projectId: m.projectId, principal: BEN, role: "lead" }],
      ["projects.members.remove", { projectId: m.projectId, principal: BEN }],
      ["records.update", { type: "project", recordId: m.recordId, patch: { title: "New name" } }],
      ["projects.archive", { projectId: m.projectId }],
    ],
  },
  {
    what: "channel",
    cap: "channels.create",
    input: (_who, by) => ({ name: `clinic-${by}`, visibility: "invite" }),
    then: (m) => [
      ["channels.members.add", { channelId: m.channel.channelId, personIds: [BEN] }],
      ["channels.members.remove", { channelId: m.channel.channelId, personId: BEN }],
      ["channels.update", { channelId: m.channel.channelId, name: `new-${String(m.channel.channelId).slice(-5)}` }],
      ["channels.archive", { channelId: m.channel.channelId }],
    ],
  },
  {
    what: "goal",
    cap: "goals.create",
    input: (who, by) => ({
      title: `Goal ${by}`,
      deadline: Date.now() + 7 * 86_400_000,
      finish: { kind: "owner", line: "I say it is done" },
      leadAgentId: r.assistant(who),
    }),
    // a goal is shared through its project. One an agent made waits for its person to start it, so both are ended, which either state allows
    then: (m) => [
      ["goals.update", { goalId: idIn(m, "goal"), title: "New name" }],
      ["goals.stop", { goalId: idIn(m, "goal") }],
    ],
  },
  {
    what: "record",
    cap: "records.create",
    input: (_who, by) => ({ type: "contact", fields: { name: `Ada ${by}` } }),
    then: (m) => [
      give("record", idIn(m, "record")),
      ["records.update", { type: "contact", recordId: idIn(m, "record"), patch: { name: "Ada L" } }],
    ],
  },
  {
    what: "automation",
    cap: "automations.create",
    input: (_who, by) => ({ name: `Auto ${by}`, description: "a test" }),
    then: (m) => [
      give("automation", idIn(m, "automation")),
      ["automations.update", { automationId: idIn(m, "automation"), name: "New name" }],
      ["automations.delete", { automationId: idIn(m, "automation") }],
    ],
  },
  {
    what: "file",
    cap: "files.create",
    input: (who, by) => ({ folderId: personal[who], name: `${by}.md`, content: { text: "hello" } }),
    then: (m) => [
      give("file", idIn(m, "file", "fileId")),
      ["files.rename", { fileId: idIn(m, "file", "fileId"), name: `new-${idIn(m, "file", "fileId").slice(-5)}.md` }],
      ["files.delete", { fileId: idIn(m, "file", "fileId") }],
    ],
  },
];

/** What Ben can reach of a project: the project itself, its files and its chat. */
async function reaches(m: Obj): Promise<string[]> {
  const doors: [string, string, Obj][] = [
    ["project", "projects.get", { projectId: m.projectId }],
    ["files", "files.list", { folder: m.folderId }],
    ["chat", "channels.get", { channelId: m.channelId }],
  ];
  const open: string[] = [];
  for (const [what, cap, input] of doors) if ((await r.as(BEN, cap, input)).status === 200) open.push(what);
  return open;
}

for (const who of ["owner", "member"] as const)
  test(`${who}: a colleague added to a project the Assistant made gets the project, its files and its chat, and loses them again`, async () => {
    const out = await r.act(who, "projects_create", { type: "project", title: `Asked for ${who}` });
    assert.ok(out.ok, out.text.slice(0, 300));
    await r.d.hooks?.pump?.();
    const before = await reaches(out.json);
    await r.must(who, "projects.members.set", { projectId: out.json.projectId, principal: BEN, role: "member" });
    assert.deepEqual(await reaches(out.json), ["project", "files", "chat"]);
    await r.must(who, "projects.members.remove", { projectId: out.json.projectId, principal: BEN });
    assert.deepEqual(await reaches(out.json), before, "as before they were added");
  });

for (const by of ["hand", "Assistant"] as const)
  test(`the Assistant may not let a colleague into a project by itself, and a refusal leaves nothing behind (made by ${by})`, async () => {
    const input = { type: "project", title: `Refused ${by}` };
    const made = by === "hand" ? await r.must("owner", "projects.create", input) : (await r.act("owner", "projects_create", input)).json;
    await r.d.hooks?.pump?.();
    const before = await reaches(made);
    const out = await r.act("owner", "projects_members_set", { projectId: made.projectId, principal: BEN, role: "member" });
    assert.equal(out.ok, false, "the Assistant gains nothing by its person's right");
    assert.deepEqual(await reaches(made), before, "Ben reaches what he did before");
    assert.ok(!before.includes("chat"));
    const now = await r.must("owner", "projects.get", { projectId: made.projectId });
    assert.ok(!JSON.stringify(now.members ?? now.project?.members ?? []).includes(BEN), "and is not listed");
  });

test("an admin changes a role in a project the Assistant made, as in one made by hand, and the person keeps the project, its files and its chat", async () => {
  const made = (await r.act("member", "projects_create", { type: "project", title: "Changed from outside" })).json;
  await r.d.hooks?.pump?.();
  await r.must("member", "projects.members.set", { projectId: made.projectId, principal: BEN, role: "guest" });
  const levels = async (): Promise<string[]> => {
    const got: string[] = [];
    for (const [type, id] of [["project", made.projectId], ["folder", made.folderId], ["channel", made.channelId]]) {
      const all = (await r.must("member", "access.shares_of", { resource: { type, id } })).shares as { grant: { subject: { id: string }; level: string } }[];
      got.push(...all.filter((x) => x.grant.subject.id === BEN).map((x) => `${type} ${x.grant.level}`));
    }
    return got;
  };
  assert.deepEqual(await levels(), ["project view", "folder view", "channel view"]);
  await r.must("usr_adam", "projects.members.set", { projectId: made.projectId, principal: BEN, role: "member" });
  assert.deepEqual(await levels(), ["project edit", "folder edit", "channel edit"]);
});

test("the Assistant asked for a project with a colleague in it makes the project, asks nothing, and says who is missing", async () => {
  const waiting = async (): Promise<unknown> => (await r.must("owner", "gate.holds.list", { states: ["held"] })).total;
  const was = await waiting();
  const out = await r.act("owner", "projects_create", {
    type: "project",
    title: "Clinic move",
    members: [{ principal: BEN, role: "member" }],
  });
  assert.ok(out.ok, out.text.slice(0, 300));
  assert.match(String(out.json.note), /^The project is ready\. .+ is not in it yet\. .+ can add them under Add people\.$/);
  assert.equal(await waiting(), was, "nothing waits for a yes");
  assert.ok(!(await reaches(out.json)).includes("chat"));
  await r.must("owner", "projects.members.set", { projectId: out.json.projectId, principal: BEN, role: "member" });
  assert.deepEqual(await reaches(out.json), ["project", "files", "chat"]);
});

for (const who of ["owner", "member"] as const)
  for (const t of THINGS)
    test(`${who}: a ${t.what} their Assistant made is theirs like one they made`, async () => {
      const hand = await r.must(who, t.cap, t.input(who, `hand-${who}`));
      const out = await r.act(who, t.cap.replaceAll(".", "_"), t.input(who, `asked-${who}`));
      assert.ok(out.ok, `the Assistant makes it: ${out.text.slice(0, 300)}`);
      const said: string[][] = [];
      for (const made of [hand, out.json]) {
        await r.d.hooks?.pump?.();
        const lines: string[] = [];
        for (const [cap, input] of t.then(made)) {
          const got = await r.as(who, cap, input);
          const e = (got.data?.error ?? got.data) as Obj;
          lines.push(`${cap} ${got.status === 200 ? "ok" : `${got.status} ${String(e["code"])} ${String(e["message"])}`}`);
          await r.d.hooks?.pump?.();
        }
        said.push(lines);
      }
      assert.deepEqual(said[1], said[0], "the same as with one made by hand");
      assert.ok(said[1]!.every((l) => l.endsWith(" ok")), said[1]!.join("\n"));
    });

// last: a page put in the Trash asks for a yes to delete its folder, which would count in the test above
for (const by of ["hand", "Assistant"] as const)
  test(`somebody who can not be made Lead, because the project's page is in the Trash, gets nothing (made by ${by})`, async () => {
    const input = { type: "project", title: `Page gone ${by}` };
    const made = by === "hand" ? await r.must("owner", "projects.create", input) : (await r.act("owner", "projects_create", input)).json;
    await r.d.hooks?.pump?.();
    await r.must("owner", "records.delete", { type: "project", recordId: made.recordId });
    // its folder follows the page a moment later
    await r.d.hooks?.pump?.();
    const before = await reaches(made);
    const out = await r.as("owner", "projects.members.set", { projectId: made.projectId, principal: BEN, role: "lead" });
    assert.notEqual(out.status, 200);
    assert.deepEqual(await reaches(made), before);
    const { members } = await r.must("owner", "projects.members.list", { projectId: made.projectId });
    assert.ok(!JSON.stringify(members).includes(BEN), "and is not listed");
  });
