// A new project made from another one takes its stages and tasks along. Whoever may not open the other project gets the answer of a project that is not there, and nothing is left behind.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, said, type Reach } from "./support/reach-kit.ts";

interface Made {
  projectId: string;
  recordId: string;
}
const STAGE = "Buy out Hargrove 41250";
const TASK = "Tell Ana about 41250";
let r: Reach;
let n = 0;
before(async () => {
  r = await bootReach();
});
after(async () => {
  await r?.stop();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await r.d.hooks?.pump?.();
};
/** A project of the owner with one stage and one task. */
const project = async (more: Record<string, unknown> = {}): Promise<Made> => {
  const p: Made = await r.must("owner", "projects.create", { type: "project", title: `Source ${++n}`, ...more });
  await r.must("owner", "projects.stages.set", { projectId: p.projectId, stages: [{ title: STAGE }] });
  await r.must("owner", "tasks.create", { title: TASK, assigned: { kind: "person", id: PEOPLE.owner }, recordId: p.recordId });
  await settle();
  return p;
};
const close = (p: Made): Promise<unknown> => r.must("owner", "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
/** Everything the owner and the member can find under this title: pages, projects, chats and folders. */
const left = async (title: string): Promise<string[]> => {
  await settle();
  const out: string[] = [];
  for (const who of ["owner", "member"] as const) {
    const has = (kind: string, rows: unknown): void => {
      assert.ok(Array.isArray(rows), `${kind} answers with a list`);
      for (const x of rows) if (JSON.stringify(x).includes(title)) out.push(`${who}: ${kind}`);
    };
    const records = await r.must(who, "records.query", { type: "project" });
    has("page", records.rows ?? records.records);
    has("project", (await r.must(who, "projects.list", {})).projects);
    has("chat", (await r.must(who, "channels.list", {})).channels);
    has("folder", (await r.must(who, "files.folder.search", { q: title, scope: "folders", limit: 50 })).folders);
  }
  return out;
};
const refusal = async (who: "owner" | "member", template: string, title: string): Promise<string> => {
  const a = await r.as(who, "projects.create", { type: "project", title, template });
  assert.notEqual(a.status, 200, "the copy is refused");
  return `${a.status} ${String(a.data?.error?.message)}`.replaceAll(template, "<id>");
};

test("a copy somebody may make is found in all four places, with the stages, and its tasks are theirs", async () => {
  const p = await project();
  const c: Made = await r.must("member", "projects.create", { type: "project", title: "Open copy", template: p.projectId });
  const places = await left("Open copy");
  for (const kind of ["page", "project", "chat", "folder"]) assert.ok(places.includes(`member: ${kind}`), `${kind} is where this test looks: ${places.join(", ")}`);
  const plan = await r.must("member", "projects.plan", { projectId: c.projectId });
  assert.deepEqual(plan.stages.map((s: { title: string }) => s.title), [STAGE]);
  const tasks = (await r.must("member", "tasks.list", { scope: "record", recordId: c.recordId })).tasks as Array<{ title: string; assigned: unknown }>;
  assert.deepEqual(tasks.map((t) => t.title), [TASK]);
  assert.ok(JSON.stringify(tasks[0]!.assigned).includes(PEOPLE.member), "the task belongs to whoever made the copy");
});

test("a project closed to the person: the same answer as an id that does not exist, and nothing is left", async () => {
  const p = await project();
  await close(p);
  assert.equal(await refusal("member", p.projectId, "Closed copy"), await refusal("member", "prj_nothinghere", "Made up copy"));
  assert.deepEqual(await left("Closed copy"), []);
  assert.deepEqual(await left("Made up copy"), []);
});

test("a person taken out of a closed project cannot copy it any more", async () => {
  const p = await project({ members: [{ principal: PEOPLE.member, role: "member" }] });
  await close(p);
  await r.must("owner", "projects.members.remove", { projectId: p.projectId, principal: PEOPLE.member });
  await settle();
  assert.equal(await refusal("member", p.projectId, "Left copy"), await refusal("member", "prj_nothinghere", "x"));
  assert.deepEqual(await left("Left copy"), []);
});

test("a person in the project who may not open its page is told so, and nothing is left", async () => {
  const p = await project({ members: [{ principal: PEOPLE.member, role: "member" }] });
  await close(p);
  assert.equal((await r.as("member", "projects.get", { projectId: p.projectId })).status, 200, "they are in the project");
  assert.match(await refusal("member", p.projectId, "Inside copy"), /page of this project/);
  assert.deepEqual(await left("Inside copy"), []);
});

test("a project in the Trash cannot be copied, and nothing is left", async () => {
  const p = await project();
  await r.must("owner", "records.delete", { type: "project", recordId: p.recordId });
  await settle();
  assert.equal(await refusal("owner", p.projectId, "Trash copy"), await refusal("owner", "prj_nothinghere", "x"));
  assert.deepEqual(await left("Trash copy"), []);
});

test("an Assistant gets no further than the person it works for", async () => {
  const [open, shut] = [await project(), await project()];
  await close(shut);
  const copy = (template: string, title: string) => r.act("member", "projects_create", { type: "project", title, template });
  const a = await copy(shut.projectId, "Agent copy");
  assert.equal(a.ok, false);
  assert.match(said(a), /no project template/);
  assert.ok(!said(a).includes("41250"));
  assert.deepEqual(await left("Agent copy"), []);
  const b = await copy(open.projectId, "Agent open copy");
  assert.equal(b.ok, true, said(b));
});
