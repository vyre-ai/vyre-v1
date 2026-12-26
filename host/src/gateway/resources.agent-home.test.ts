// A new agent's home folder is closed from its first moment (26 Dec 2026), and only that one: a folder somebody makes in Agents themselves stays where everybody finds it.
import test from "node:test";
import assert from "node:assert/strict";
import { createResourceRegistrar } from "./resources.ts";

const born = (by: { module?: string; personal?: boolean; kind?: string; subject?: unknown }) => {
  const registrar = createResourceRegistrar({
    events: [{ name: "folder.created", subject: { type: "folder", id: "/folderId" } }],
    exists: (id: string) => id === "fld_agents",
    personal: by.personal ?? false,
  } as never);
  const [row] = registrar.register({
    cap: { name: "files.folder.create", resource: { type: "folder", id: "/parentId", parent: "/parentId" } },
    input: { parentId: "fld_agents", name: "Scout", ...("subject" in by ? { subject: by.subject } : { subject: { kind: "agent", id: "agt_1" } }) },
    space: "spc_1",
    owner: "usr_noah",
    principal: { kind: by.kind ?? "person", id: by.kind === "agent" ? "agt_9" : "usr_noah" },
    callerModule: by.module,
    events: [{ type: "folder.created", payload: { folderId: "fld_new", parentId: "fld_agents" } }],
  } as never);
  return { parent: row?.parent_id, owner: row?.owner_id, outside: row?.outside === true };
};

test("the folder of an agent that is being made is its maker's alone, and no other agent gets in", () => {
  assert.deepEqual(born({ module: "agents" }), { parent: null, owner: "usr_noah", outside: true });
  assert.equal(born({ module: "agents", kind: "agent" }).parent, null, "made by an agent for its person: closed too");
});

test("a folder that only says it is an agent's, an ordinary one, and one in a Personal Space lie where they were made", () => {
  for (const by of [{}, { module: "projects" }, { module: "agents", subject: undefined }, { module: "agents", personal: true }])
    assert.equal(born(by).parent, "fld_agents", JSON.stringify(by));
});
