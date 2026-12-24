// A detail the action does not have changes nothing about it, so it may not change whether a person is asked either. The real capabilities, with the real conditions.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { authorityWhens } from "../src/daemon/authority-whens.ts";
import { createGateHook, type GateHookDeps } from "../src/daemon/gate-hook.ts";
import type { CapabilityDef, JsonSchema } from "../../packages/contracts/src/types.ts";

const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as {
  capabilities: CapabilityDef[] | Record<string, CapabilityDef>;
  $defs: Record<string, JsonSchema>;
};
const cap = (name: string): CapabilityDef => {
  const c = Object.values(registry.capabilities).find((x) => x.name === name);
  assert.ok(c, name);
  return c;
};
const AGENT = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_1" } as never;

// fld_open is shared with a group; fld_private and fld_plain with nobody
const parents: Record<string, string> = { fld_private: "fld_root", fld_open: "fld_root", fld_plain: "fld_root" };
const answers = async (name: string, input: unknown): Promise<unknown> => {
  const i = input as { taskId?: string; fileId?: string; folderId?: string; resource?: { id: string } };
  if (name === "gate.text.outside") return { outside: [] };
  if (name === "tasks.get") return { task: { id: i.taskId, kind: "unblock", state: "todo", createdBy: "usr_dana", assigned: { kind: "person", id: "usr_sam" } } };
  if (name === "files.get") return { file: { name: "h.txt", folderId: i.fileId === "fil_private" ? "fld_private" : "fld_open" } };
  if (name === "files.folder.get") return { folder: { folderId: i.folderId, parentId: parents[i.folderId ?? ""] } };
  if (name === "files.list") return { files: [], folders: [] };
  if (name === "access.grants.list") return { grants: i.resource?.id === "fld_open" ? [{ subject: { kind: "group", id: "grp_all" } }] : [] };
  return {};
};
const hook = (more: Partial<GateHookDeps> = {}) =>
  createGateHook({
    shapes: registry.$defs,
    evaluators: authorityWhens(answers, () => true),
    call: async () => ({ hold: true }),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    ...more,
  });
const asks = async (name: string, input: object, h = hook()): Promise<boolean> => (await h.applies(cap(name), input, AGENT)) !== null;

test("putting back is not something a delete can do: an agent that says so is asked about like any other", async () => {
  assert.equal(await asks("tasks.delete", { taskId: "tsk_1" }), true);
  assert.equal(await asks("tasks.delete", { taskId: "tsk_1", back: true }), true);
  assert.equal(await asks("tasks.archive", { taskId: "tsk_1" }), true);
  assert.equal(await asks("tasks.archive", { taskId: "tsk_1", back: true }), false, "an archive can put back, and that takes nothing away");
});

test("moving a private folder into a shared one asks, whatever file is named beside it", async () => {
  const move = { folderId: "fld_private", toParentId: "fld_open" };
  assert.equal(await asks("files.folder.move", move), true);
  assert.equal(await asks("files.folder.move", { ...move, fileId: "fil_harmless" }), true);
  assert.equal(await asks("files.folder.move", { folderId: "fld_private", toParentId: "fld_plain" }), false, "a folder nobody else sees");
  assert.equal(await asks("files.folder.move", { folderId: "fld_private", toParentId: "fld_plain", idempotencyKey: "k1" }), false);
});

test("in a chat that holds a stranger's words the same detail does not open the folder either", async () => {
  const h = hook({ holdsOutside: () => true });
  const move = { folderId: "fld_private", toParentId: "fld_open", fileId: "fil_harmless" };
  assert.equal(await h.fromAutomationContent!(cap("files.folder.move"), AGENT, move), true);
});

test("a standing yes for wording does not cover a task edit that also opens the task", async () => {
  const seen: unknown[] = [];
  const conditions = {
    "tasks.update_asks": async () => true,
    "tasks.files_private": async (i: unknown) => (i as { calm?: unknown }).calm !== true,
    "tasks.rewords": async () => true,
  };
  const h = hook({
    evaluators: conditions as never,
    call: async (name, input) => {
      if (name === "gate.grants.take") seen.push((input as { always?: { scope?: string } }).always?.scope);
      return { granted: false };
    },
  });
  const c = structuredClone(cap("tasks.update"));
  await h.allowed!(c, { taskId: "tsk_1" }, AGENT);
  await h.allowed!(c, { taskId: "tsk_1", calm: true }, AGENT);
  assert.equal(seen.length, 2);
  assert.equal(seen[1], seen[0], "the detail changes nothing about what the yes must cover");
});

test("an action whose fields cannot be read asks", async () => {
  const lost = { ...cap("files.folder.move"), input: { $ref: "#/$defs/gone" } };
  assert.notEqual(await hook().applies(lost, { folderId: "fld_private", toParentId: "fld_plain" }, AGENT), null);
});

test("in a chat that holds a stranger's words, putting a file back into a folder more people see asks", async () => {
  const h = hook({ holdsOutside: () => true });
  assert.equal(await h.fromAutomationContent!(cap("files.restore"), AGENT, { fileId: "fil_private", toFolderId: "fld_open" }), true);
  assert.equal(await h.fromAutomationContent!(cap("files.restore"), AGENT, { fileId: "fil_private", toFolderId: "fld_plain" }), false, "a folder nobody else sees");
});
