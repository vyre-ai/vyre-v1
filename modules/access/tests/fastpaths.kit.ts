// The helpers of the access fast-path tests (fastpaths.stale.test.ts and fastpaths.catchup.test.ts): a real access module on a fresh modules.db, the sync and the writers called as the host calls them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import type { HostDb } from "../../../host/src/daemon/sqlite.ts";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { hostCalls } from "../consumers.ts";
import type { LogEvent } from "../consumers.ts";
import { handlers } from "../handlers/index.ts";
import type { AccessCtx } from "../projections.ts";
import { peekWarm, storeLoads } from "../projections.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const NOW = 1_800_000_000_000;
export const SPACE = "spc_fp";
export const TRACE = "0123456789abcdef0123456789abcdef";
export const sync = hostCalls["access.sync"] as unknown as (ctx: unknown, input: { events: LogEvent[] }) => unknown;

type Ctx = AccessCtx & {
  origin: string;
  depth: number;
  call(cap: string, input: unknown): Promise<unknown>;
  log: { warn(): void };
};
export function ctxOf(raw: HostDb, principal = "usr_owner", kind = "person"): Ctx {
  return {
    space: SPACE,
    principal: { kind, id: principal },
    trace: { traceId: TRACE },
    now: () => NOW,
    db: scopedDb("access", raw, TRACE),
    emit: () => undefined,
    origin: "gateway",
    depth: 0,
    call: async () => null,
    log: { warn: () => undefined },
  } as Ctx;
}
export function fresh(tag: string): HostDb {
  const dir = fs.mkdtempSync(path.join(process.env["TMPDIR"] ?? os.tmpdir(), `access-fp-${tag}-`));
  const raw = openDb(path.join(dir, "modules.db"));
  migrate(raw, ROOT, () => NOW);
  return raw;
}
let seq = 0;
export const ev = (type: string, payload: unknown): LogEvent => ({ seq: ++seq, type, payload });
export const res = (id: string, type: string, parent: string | null, label = 0, owner = "usr_owner"): LogEvent =>
  ev("resource.created", { id, type, parent_id: parent, label, owner_id: owner, holds: 0 });
export function seed(raw: HostDb): void {
  sync(ctxOf(raw), {
    events: [
      res(SPACE, "space", null),
      ...["usr_owner", "usr_mia", "usr_noor"].map((id) =>
        ev("principal.created", { id, kind: "person", name: id.slice(4), status: "active" }),
      ),
      ev("principal.role_set", { holder: "usr_owner", role: "rol_owner" }),
      ev("principal.role_set", { holder: "usr_mia", role: "rol_member" }),
      ev("principal.role_set", { holder: "usr_noor", role: "rol_member" }),
      ev("group.member_added", { group: "grp_everyone", member: "usr_mia" }),
      res("contact", "record_type", SPACE),
      res("rec_1", "record", "contact", 0, "usr_owner"),
      res("fld_1", "folder", SPACE),
      res("fld_a", "folder", SPACE),
      res("fld_b", "folder", SPACE),
      res("fld_c", "folder", SPACE),
      ev("grant.created", {
        id: "gr_grp",
        subject_kind: "group",
        subject_id: "grp_everyone",
        resource_type: "folder",
        resource_id: "fld_1",
        level: "edit",
        by: "usr_owner",
      }),
    ],
  });
}
export const follows = (raw: HostDb, folder: string) =>
  (handlers["access.audience_set"] as unknown as (c: unknown, i: unknown) => Promise<unknown>)(
    ctxOf(raw, "svc_host", "service"),
    {
      resource: { type: "folder", id: folder },
      follows: "rec_1",
    },
  );
export const listed = (raw: HostDb, who: string) =>
  (handlers["access.lists"] as unknown as (c: unknown, i: unknown) => Promise<{ rows: { id: string }[] }>)(
    ctxOf(raw, who),
    { type: "folder" },
  ).then((r) => r.rows.map((x) => x.id).sort());
export const mine = (raw: HostDb, person: string, id?: string): number =>
  Number(
    (
      raw.all(
        `SELECT COUNT(*) AS n FROM access_my_access WHERE person = ?${id ? " AND resourceId = ?" : ""}`,
        ...(id ? [person, id] : [person]),
      )[0] as { n: number }
    ).n,
  );
export const grantsOf = (raw: HostDb, folder: string, who: string): number =>
  Number(
    (
      raw.all('SELECT COUNT(*) AS n FROM access_grants WHERE "resourceId" = ? AND "subjectId" = ?', folder, who)[0] as {
        n: number;
      }
    ).n,
  );
/** Does the warm writer store hold a grant of this person on this folder? */
export const holds = (raw: HostDb, folder: string, who: string): boolean =>
  [...peekWarm(ctxOf(raw, "svc_host", "service"))!.grants.values()].some(
    (g) => g.resource.id === folder && g.subject.id === who,
  );
export const grants = (raw: HostDb, id: string): number =>
  Number((raw.all("SELECT COUNT(*) AS n FROM access_grants WHERE id = ?", id)[0] as { n: number }).n);

export const shareTo = (raw: HostDb, folder: string, who: string, level = "view") =>
  (handlers["access.share"] as unknown as (c: unknown, i: unknown) => Promise<unknown>)(ctxOf(raw, "usr_owner"), {
    resource: { type: "folder", id: folder },
    subject: { kind: "person", id: who },
    level,
  });
export const unshareFrom = (raw: HostDb, folder: string, who: string) =>
  (handlers["access.unshare"] as unknown as (c: unknown, i: unknown) => Promise<unknown>)(ctxOf(raw, "usr_owner"), {
    resource: { type: "folder", id: folder },
    subject: { kind: "person", id: who },
  });

export const reads = (): number => storeLoads.sliced + storeLoads.whole;
