// @reads /modules/files/handlers/tree.ts
// A folder added from a computer with no copy here (a live only local mount) takes nothing added in Vyre: it would look added and never reach the computer. A synced copy takes files.
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { handlers } from "../impl.ts";
import { open } from "../fixtures/lists-world.ts";

type Out = { roots: { key: string; folderId: string }[]; folder: { folderId: string }; file: { fileId: string; name: string }; files: unknown[] };
type H = (ctx: Ctx, input: unknown) => Promise<Out>;
const call = (ctx: Ctx, cap: string, input: unknown = {}) => (handlers as unknown as Record<string, H>)[cap]!(ctx, input);
const STAYS = /This folder stays on your computer\. Add files there\./;

test("nothing is added to a folder that stays on a computer", async () => {
  let mode = "live_only";
  const w = open((cap) => {
    if (cap === "mounts.get") return { mount: { kind: "local", mode } };
    throw new Error(`unscripted call ${cap}`);
  });
  const ctx = w.ctx;
  const root = (await call(ctx, "files.tree")).roots.find((r) => r.key === "personal")!.folderId;
  const folder = async (parentId: string, name: string) =>
    (await call(ctx, "files.folder.create", { parentId, name, idempotencyKey: name })).folder.folderId as string;
  const mine = await folder(root, "Contracts");
  const other = await folder(root, "Other");
  const inner = await folder(other, "Inner");
  const text = (s: string) => ({ text: s });
  const file = (await call(ctx, "files.create", { folderId: other, name: "a.txt", content: text("a") })).file.fileId as string;
  await call(ctx, "files.folder.settings", { folderId: mine, source: { mountId: "mnt_1", provider: "Local folder" } });

  await assert.rejects(call(ctx, "files.create", { folderId: mine, name: "up.txt", content: text("x") }), STAYS);
  await assert.rejects(call(ctx, "files.create_many", { folderId: mine, files: [{ name: "b.txt", content: text("b") }] }), STAYS);
  await assert.rejects(call(ctx, "files.move", { fileId: file, toFolderId: mine }), STAYS);
  await assert.rejects(call(ctx, "files.copy", { fileId: file, toFolderId: mine }), STAYS);
  await assert.rejects(call(ctx, "files.folder.create", { parentId: mine, name: "Sub", idempotencyKey: "s" }), STAYS);
  await assert.rejects(call(ctx, "files.folder.move", { folderId: inner, toParentId: mine }), STAYS);
  assert.equal((await call(ctx, "files.list", { folderId: mine })).files?.length, 0);

  mode = "server_copy";
  const ok = await call(ctx, "files.create", { folderId: mine, name: "up.txt", content: text("x") });
  assert.equal(ok.file.name, "up.txt");
});
