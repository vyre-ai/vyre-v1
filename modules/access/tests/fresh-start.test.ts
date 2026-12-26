// A fresh start moves an agent's folder to its person. If that would let one person in, or shut one out, the folder stays where it is and nothing is saved.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { hostCalls } from "../consumers.ts";
import { freshStartAccess } from "../handlers/fresh-start.ts";
import { storeOf } from "../projections.ts";
import type { AccessCtx } from "../projections.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const NOW = 1_800_000_000_000;
const TRACE = "0123456789abcdef0123456789abcdef";

/** Bea's agent has a folder. Every member may edit in both places by their role. Where it moves to, `keeper` may do everything, or nobody more than before. */
function world(keeper?: string) {
  const raw = openDb(path.join(fs.mkdtempSync(path.join(process.env["TMPDIR"] ?? os.tmpdir(), "access-fresh-")), "modules.db"));
  migrate(raw, ROOT, () => NOW);
  const said: string[] = [];
  const ctx = {
    space: "spc_f",
    principal: { kind: "service", id: "svc_host" },
    trace: { traceId: TRACE },
    now: () => NOW,
    db: scopedDb("access", raw, TRACE),
    emit: (name: string) => void said.push(name),
    origin: "gateway",
    depth: 0,
    call: async () => null,
    log: { warn: () => undefined },
  } as unknown as AccessCtx;
  let seq = 0;
  const ev = (type: string, payload: unknown) => ({ seq: ++seq, type, payload });
  const res = (id: string, type: string, parent: string | null, owner: string) =>
    ev("resource.created", { id, type, parent_id: parent, label: 1, owner_id: owner, holds: 0 });
  (hostCalls["access.sync"] as unknown as (c: unknown, i: unknown) => unknown)(ctx, {
    events: [
      res("spc_f", "space", null, "usr_owner"),
      ...["usr_owner", "usr_bea", "usr_cal"].map((id) => ev("principal.created", { id, kind: "person", name: id, status: "active" })),
      ev("principal.role_set", { holder: "usr_owner", role: "rol_owner" }),
      ...["usr_bea", "usr_cal"].map((holder) => ev("principal.role_set", { holder, role: "rol_member" })),
      res("fld_agents", "folder", "spc_f", "usr_owner"),
      res("fld_desk", "folder", "fld_agents", "usr_bea"),
      res("fld_into", "folder", "spc_f", "usr_bea"),
      ...(keeper
        ? [ev("grant.created", { id: "gr_1", subject_kind: "actor", subject_id: keeper, resource_type: "folder", resource_id: "fld_into", level: "manage", by: "usr_owner" })]
        : []),
    ],
  });
  said.length = 0;
  return { ctx, said, parent: () => storeOf(ctx).resources.get("fld_desk")!.parentId };
}
const move = { agentId: "agt_desk", folderId: "fld_desk", into: "fld_into" };

test("the folder moves when the same people can open it there", () => {
  const w = world();
  freshStartAccess(w.ctx as never, move);
  assert.equal(w.parent(), "fld_into");
  assert.deepEqual(w.said, ["access.changed"]);
});

test("it stays where it is when one person could do more with it there", () => {
  const w = world("usr_cal");
  assert.throws(
    () => freshStartAccess(w.ctx as never, move),
    (e) => /would change who can open/.test(JSON.stringify((e as { error?: unknown }).error)),
  );
  assert.equal(w.parent(), "fld_agents");
  assert.deepEqual(w.said, []);
});
