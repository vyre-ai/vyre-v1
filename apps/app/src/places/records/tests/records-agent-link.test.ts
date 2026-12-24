// Records > Agents: an Agents row finds the real agent behind it by name, a New agent is made through agents.create, a New project through projects.create, and a row with no agent says so.
import test from "node:test";
import assert from "node:assert/strict";
import { NOT_SET_UP, SET_UP, agentFor, agentsRows, nameKey } from "../recordpage/agentlink.ts";
import { StillOpen, closeProject, madeKind, makeRecord } from "../table/make.ts";

const AGENTS = [
  { agentId: "agt_1", name: "Intake" },
  { agentId: "agt_2", name: "Docs Writer" },
];

test("an Agents row finds its agent by name: case, spacing and edges do not matter", () => {
  assert.equal(agentFor("  intake ", AGENTS)?.agentId, "agt_1");
  assert.equal(agentFor("docs   writer", AGENTS)?.agentId, "agt_2");
  assert.equal(nameKey("  A  B "), "a b");
});

test("a row with no agent behind it finds none (Test), and an empty name finds none", () => {
  assert.equal(agentFor("Test", AGENTS), null);
  assert.equal(agentFor("   ", AGENTS), null);
  assert.ok(NOT_SET_UP.length > 0 && SET_UP === "Set it up" && !NOT_SET_UP.includes(String.fromCharCode(0x2014)));
});

const recorder = () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push([cap, input as Record<string, unknown>]);
    if (cap === "projects.create") return { projectId: "prj_1", recordId: "rec_p" };
    if (cap === "records.create") return { record: { id: "rec_1" } };
    return { agent: { agentId: "agt_9" } };
  };
  return { calls, call };
};

test("New agent makes a real agent and no second row beside it", async () => {
  const r = recorder();
  assert.equal(madeKind({ key: "agent" }), "agent");
  const id = await makeRecord(r.call, { key: "agent", titleField: "name" }, "Scout", "k1");
  assert.deepEqual(
    r.calls.map((c) => c[0]),
    ["agents.create"],
  );
  assert.equal(r.calls[0]![1]["name"], "Scout");
  assert.equal(id, undefined);
});

test("the Agents view lists the agents themselves, and only the rows with no agent behind them after", () => {
  const rows = [
    { id: "rec_1", fields: { name: "  intake " } },
    { id: "rec_2", fields: { name: "Test" } },
    { id: "rec_3", fields: { name: "" } },
  ];
  assert.deepEqual(agentsRows(AGENTS, rows, "name"), [
    { kind: "agent", agent: AGENTS[0] },
    { kind: "agent", agent: AGENTS[1] },
    { kind: "old", recordId: "rec_2", name: "Test" },
  ]);
  assert.deepEqual(agentsRows([], [], "name"), []);
});

test("a refused agents.create makes no row", async () => {
  const calls: string[] = [];
  const call = async (cap: string): Promise<unknown> => {
    calls.push(cap);
    throw { error: { code: "validation.duplicate", message: "An agent with that name already exists." } };
  };
  await assert.rejects(makeRecord(call, { key: "agent", titleField: "name" }, "Scout", "k2"));
  assert.deepEqual(calls, ["agents.create"]);
});

test("New project makes a real project (projects.create) and opens its record; New contact is a plain record", async () => {
  const p = recorder();
  assert.equal(madeKind({ key: "projects", template: "project" }), "project");
  assert.equal(
    await makeRecord(p.call, { key: "projects", titleField: "title", template: "project" }, "Launch", "k3"),
    "rec_p",
  );
  assert.deepEqual(
    p.calls.map((c) => c[0]),
    ["projects.create"],
  );
  assert.deepEqual([p.calls[0]![1]["type"], p.calls[0]![1]["title"]], ["projects", "Launch"]);
  const c = recorder();
  assert.equal(madeKind({ key: "contact" }), "record");
  assert.equal(await makeRecord(c.call, { key: "contact", titleField: "name" }, "Ann", "k4"), "rec_1");
  assert.deepEqual(
    c.calls.map((x) => x[0]),
    ["records.create"],
  );
});

const PROJECT = { key: "project", template: "project", titleField: "name" };
const CLOSE = ["access.audience_set", { resource: { type: "record", id: "rec_p" }, audience: "added" }];

test("a project made for the people added is closed on its record; left alone it is not touched", async () => {
  const open = recorder();
  await makeRecord(open.call, PROJECT, "Move", "k2");
  assert.deepEqual(open.calls.map((c) => c[0]), ["projects.create"]);
  const shut = recorder();
  assert.equal(await makeRecord(shut.call, PROJECT, "Dispute", "k3", "added"), "rec_p");
  assert.deepEqual(shut.calls.slice(1), [CLOSE]);
});

test("a project that could not be closed says it is still open, and trying again only closes it", async () => {
  const r = recorder();
  const refusing = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "access.audience_set") throw new Error("no");
    return r.call(cap, input);
  };
  const failed = await makeRecord(refusing, PROJECT, "Dispute", "k4", "added").then(() => null, (e: unknown) => e);
  assert.ok(failed instanceof StillOpen);
  assert.equal(failed.id, "rec_p");
  assert.match(failed.message, /everybody in the company can still open it/);
  await closeProject(r.call, failed.id);
  assert.deepEqual(r.calls.map((c) => c[0]), ["projects.create", "access.audience_set"]);
});
