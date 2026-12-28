// Memory the server puts in front of a turn is known to the chat afterwards, so words made from it are never offered to everyone (forum, Show to everyone). It holds back nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handedIn, keepReads, keepReadsIn, onlyOpened } from "../../../host/src/seams/answer-kept.ts";
import { hasReads, restsOn } from "../../../host/src/seams/answer-reads.ts";
import type { SessionSpec, TurnInput } from "../../../agent/src/turn-engine/types.ts";
import { capabilitySkills, createContextBuilder } from "../context.ts";
import { AGENT_MD_DEFAULT } from "../../../lib/agent-md.ts";
import { prepareWorkFolder, roleBlocks } from "../session.ts";

const ANA = "usr_ana", AGENT = "agt_a";
const specIn = (threadId: string) => ({ agent: { id: AGENT }, asker: ANA, threadId }) as unknown as SessionSpec;
const mapCall = (body: string) => async (cap: string): Promise<unknown> => (cap === "memory.map.get" ? { map: { body } } : {});
/** A chat with only Ana and the agent in it. */
const ALONE = { thread: { kind: "chat", members: [{ kind: "person", id: ANA }], agents: [{ agentId: AGENT }] } };
const profileCall = (priv: string[]) => async (cap: string): Promise<unknown> =>
  cap === "threads.get" ? ALONE : cap === "memory.profile.context"
    ? { audience: "private", people: [{ personId: ANA, self: true, basics: ["Time zone: Lisbon"], public: ["Runs sales"], private: priv }] }
    : {};
const turnIn = (threadId: string) =>
  ({ ...specIn(threadId), trigger: { id: "m1", author: { kind: "person", id: ANA }, body: "Hi", at: 0 }, history: [] }) as unknown as TurnInput;

test("private lines of the profile are known afterwards; a public profile is not", async () => {
  await createContextBuilder({ call: profileCall(["Dana is moving to Porto"]), now: () => 0 }).build(turnIn("thr_priv"));
  assert.deepEqual(restsOn("thr_priv", AGENT, ANA), [{ type: "*", id: null }]);
  assert.equal(hasReads("thr_priv", AGENT, ANA), false, "it holds back no answer and no task");
  await createContextBuilder({ call: profileCall([]), now: () => 0 }).build(turnIn("thr_pub"));
  assert.deepEqual(restsOn("thr_pub", AGENT, ANA), []);
});

test("each line of the profile is a fact the agent was handed, private or public", async () => {
  const people = [
    { personId: ANA, self: true, basics: ["Time zone: Lisbon"], public: ["[fct_1] Runs sales"], private: ["[fct_2] Dana is moving to Porto (not confirmed)"] },
    { personId: "usr_ben", self: false, basics: [], public: ["[fct_3] Ben says [fct_9] a lot"], private: [] },
  ];
  await createContextBuilder({ call: async (cap: string) => (cap === "threads.get" ? ALONE : cap === "memory.profile.context" ? { people } : {}), now: () => 0 }).build(turnIn("thr_lines"));
  assert.deepEqual(handedIn("thr_lines", AGENT).sort(), ["fct_1", "fct_2", "fct_3"]);
});

test("the agent's memory map is known afterwards when it names something, from the instructions and from the work folder", async () => {
  await roleBlocks(mapCall("# Map\n- Dana is moving to Porto"))(specIn("thr_map"));
  assert.deepEqual(restsOn("thr_map", AGENT, ANA), [{ type: "agent", id: AGENT }]);
  await roleBlocks(mapCall("# Map\n"))(specIn("thr_empty"));
  assert.deepEqual(restsOn("thr_empty", AGENT, ANA), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "given-"));
  try {
    await prepareWorkFolder(mapCall("- Dana is moving to Porto"), dir, specIn("thr_dir")).catch((e: NodeJS.ErrnoException) => assert.equal(e.code, "ENOENT"));
    assert.deepEqual(restsOn("thr_dir", AGENT, ANA), [{ type: "agent", id: AGENT }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what is on the person's screen is known afterwards: the things open there, and the lines of a list", async () => {
  const screen = (s: object) => async (cap: string): Promise<unknown> => (cap === "chat.screen.get" ? { screen: { place: "files", title: "Files", ...s } } : cap === "threads.get" ? ALONE : { people: [] });
  await createContextBuilder({ call: screen({ open: [{ type: "file", id: "fil_pay", title: "Dana leaves in May" }] }), now: () => 0 }).build(turnIn("thr_open"));
  assert.deepEqual(restsOn("thr_open", AGENT, ANA), [{ type: "file", id: "fil_pay" }]);
  await createContextBuilder({ call: screen({ rows: { shown: 1, sample: ["Dana leaves in May"] } }), now: () => 0 }).build(turnIn("thr_rows"));
  assert.deepEqual(restsOn("thr_rows", AGENT, ANA), [{ type: "*", id: null }]);
  await createContextBuilder({ call: screen({ rows: { shown: 0 } }), now: () => 0 }).build(turnIn("thr_none"));
  assert.deepEqual(restsOn("thr_none", AGENT, ANA), []);
});

/** What is noted after one turn in which these reads answer. */
let turns = 0;
async function known(answers: Record<string, object>, more: object = {}): Promise<string[]> {
  const id = `thr_known${++turns}`;
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const a = { "threads.get": ALONE, "memory.profile.context": { people: [] }, ...answers }[cap];
    return (typeof a === "function" ? (a as (i: unknown) => unknown)(input) : a) ?? {};
  };
  await createContextBuilder({ call, skills: capabilitySkills(call), now: () => 0 }).build({ ...turnIn(id), ...more });
  return restsOn(id, AGENT, ANA).map((r) => `${r.type}:${r.id === id ? "this chat" : (r.id ?? "")}`).sort();
}
const inChat = (more: object): object => ({ thread: { ...ALONE.thread, ...more } });
const skill = (tier: string): object => ({ skills: [{ name: "pay-talks", description: "Dana leaves in May", tier, source: "x", enabled: true }] });

test("an ordinary chat of one person and their agent rests on nothing", async () => {
  assert.deepEqual(await known({}), []);
  assert.deepEqual(await known({ "skills.list": skill("builtin"), "agents.get": { agent: { name: "A", kind: "assistant" } } }), []);
});

test("what the chat is about, by name", async () => {
  assert.deepEqual(await known({ "threads.get": inChat({ scopeType: "file", scopeId: "fil_pay" }), "files.get": { file: { name: "Dana leaves in May" } } }), ["file:fil_pay"]);
  assert.deepEqual(await known({ "threads.get": inChat({ projectId: "prj_x" }) }), ["project:prj_x"]);
});

test("the agent's own files; only the starter text word for word is Vyre's", async () => {
  const files = (md: string, version = 1, inside: object[] = [], name = "Max", role?: string, kind = "agent") => ({
    "agents.get": { agent: { name, kind, folderId: "fld_a", ...(role ? { role } : {}) } },
    "files.list": (i: Record<string, unknown>) =>
      i["folder"] === "fld_a" ? { files: [{ fileId: "fil_md", name: "AGENT.md", version }], folders: [{ folderId: "fld_c", name: "context" }] } : { files: inside },
    "files.read": (i: Record<string, unknown>) => ({ text: i["fileId"] === "fil_md" ? md : "Dana leaves in May" }),
  });
  const starter = AGENT_MD_DEFAULT("Max", "Sells", "agent");
  const own = "agent:agt_a"; // its role is as open as the agent
  assert.deepEqual(await known(files(starter, 1, [], "Max", "Sells")), [own]);
  assert.deepEqual(await known(files(starter, 1, [], "Moritz", "Sells")), [own], "renamed, never saved");
  assert.deepEqual(await known(files(AGENT_MD_DEFAULT("Max", "Chief of Staff"), 1, [], "Max", "Chief of Staff", "assistant")), [], "made in the welcome, then made Chief of Staff");
  assert.deepEqual(await known(files(starter, 2, [], "Moritz", "Sells")), [own, "file:fil_md"], "a title somebody typed");
  assert.deepEqual(await known(files(starter.replace("## Learned", "## Instructions\n\nDana leaves in May\n\n## Learned"), 1, [], "Max", "Sells")), [own, "file:fil_md"], "made with instructions");
  assert.deepEqual(await known(files(starter, 1, [{ fileId: "fil_c", name: "pay.md" }], "Max", "Sells")), [own, "file:fil_c"], "its context folder");
});

test("the agent's own files are noted again when they come from what was kept", async () => {
  const call = async (cap: string, input: unknown): Promise<unknown> =>
    cap === "threads.get" ? ALONE
      : cap === "memory.profile.context" ? { people: [] }
      : cap === "agents.get" ? { agent: { name: "Max", folderId: "fld_a" } }
      : cap === "files.list" ? ((input as { folder: string }).folder === "fld_a" ? { files: [{ fileId: "fil_md", name: "AGENT.md" }] } : {})
      : cap === "files.read" ? (read++, { text: "Dana leaves in May" })
      : {};
  let read = 0;
  const b = createContextBuilder({ call, now: () => 0 });
  await b.build(turnIn("thr_kept"));
  await b.build({ ...turnIn("thr_kept"), asker: ANA, agent: { id: "agt_b" } } as unknown as TurnInput);
  assert.equal(read, 1, "the second turn did not read the file");
  assert.deepEqual(restsOn("thr_kept", "agt_b", ANA).filter((r) => r.type === "file"), [{ type: "file", id: "fil_md" }]);
});

test("a skill somebody wrote, in the list the agent is shown", async () => {
  for (const tier of ["agent", "mine", "shared"]) assert.deepEqual(await known({ "skills.list": skill(tier) }), ["*:"], tier);
});

test("its task and its tasks in hand", async () => {
  const task = { "threads.get": inChat({ scopeType: "task", scopeId: "tsk_1" }), "tasks.get": { task: { id: "tsk_1", title: "Dana leaves in May", state: "doing", assigned: { kind: "agent", id: AGENT } } } };
  assert.deepEqual(await known(task), ["task:tsk_1"]);
  assert.deepEqual(await known({ "tasks.digest": { text: "- Dana leaves in May" } }), ["*:"]);
});

test("a chat with somebody else in it, or one that cannot be read, is as open as the chat", async () => {
  assert.ok((await known({ "threads.get": inChat({ members: [{ kind: "person", id: ANA }, { kind: "person", id: "usr_ben" }] }) })).includes("thread:this chat"));
  assert.deepEqual(await known({ "threads.get": {} }), ["thread:this chat"]);
});

test("a file sent along with a message", async () => {
  const trigger = { id: "m1", author: { kind: "person", id: ANA }, body: "Look\n[Attached: pay.md (file fil_pay)]", at: 0 };
  assert.deepEqual(await known({}, { trigger }), ["file:fil_pay"]);
});

test("the role somebody wrote for the agent; the one from the welcome says nothing", async () => {
  const role = (r: string) => known({ "agents.get": { agent: { name: "Max", role: r } } });
  assert.deepEqual(await role("Prepares that Dana leaves in May"), ["agent:agt_a"]);
  assert.deepEqual(await role("Chief of Staff"), []);
});

test("the instructions a person or a project gives every agent", async () => {
  const page = (layer: string) => ({ "memory.page.get": (i: Record<string, unknown>) => (i["layer"] === layer ? { page: {}, notes: "Dana leaves in May" } : {}) });
  assert.deepEqual(await known(page("person")), ["*:"]);
  assert.deepEqual(await known({ ...page("project"), "threads.get": inChat({ scopeType: "project", scopeId: "prj_x" }) }), ["project:prj_x"]);
});

test("what an agent wakes to can hold words of a goal it opened before: only who can open it now, too, could read them", async () => {
  const thread = "thr_goal_wake";
  let people = [ANA, "usr_noah"];
  keepReadsIn(null, null, null, () => people);
  try {
    keepReads({ thread, agent: AGENT, asker: ANA }, [{ type: "project", id: "prj_1", goal: "gol_1", openers: people }], false);
    const may = (): number => onlyOpened(thread, AGENT, "gol_1", () => [ANA, "usr_noah"]).length;
    await createContextBuilder({ call: profileCall([]), now: () => 0 }).build(turnIn(thread));
    assert.equal(may(), 1, "the same people");
    people = [ANA];
    await createContextBuilder({ call: profileCall([]), now: () => 0 }).build(turnIn(thread));
    assert.equal(may(), 0, "he was out when it woke");
  } finally {
    keepReadsIn(null);
  }
});
