import { freshStartFiles } from "./handlers/fresh-start.ts";
import { freshStartClose, freshStartMove, freshStartPlan } from "./handlers/fresh-start-move.ts";
import { tryAll, tryRun } from "../../lib/erase-agent.ts";
import { eraseFolderTree, folderTreeBytes } from "./handlers/tree.ts";
import { heldAmong, refuseHeld } from "../../packages/contracts/src/legal-hold.ts";
import { fileHoldItem, folderHoldItems } from "./handlers/holds.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
// files (lane L4). The host loads generated stub handlers while status is stub, and this module once the manifest is live.

export { handlers } from "./handlers/index.ts";
export { inline } from "./projections.ts";
import { consumers as projectionConsumers } from "./projections.ts";
import { agentGate, wholeForAgents, redactConsumers } from "./handlers/redact.ts";
import { ensurePersonalOf, inTrash } from "./handlers/tree.ts";
/** The module's consumers: Redaction for AI's (a Review task for a request to read with no chat, closed on Done). */
export const consumers = {
  ...projectionConsumers,
  ...redactConsumers,
  /** A person's account exists (claim or join): their Personal folder is made now (#871: an invited member had none, and the profile photo had nowhere to be kept). Safe to repeat. */
  "files.personal_on_join": {
    on: ["principal.created"],
    run: (
      ctx: Parameters<typeof ensurePersonalOf>[0],
      event: { payload: { principalId?: string; kind?: string } },
    ): Promise<string[]> => {
      const id = event.payload.principalId;
      if (event.payload.kind !== "person" || typeof id !== "string" || !id.startsWith("usr_"))
        return Promise.resolve([]);
      ensurePersonalOf(ctx, id);
      return Promise.resolve([`${id} personal folder`]);
    },
  },
};
export { putUploadedBytes, MAX_INLINE, MAX_UPLOAD, TRASH_MS } from "./handlers/tree.ts";
export { configureSheets, configureFilesHost } from "./handlers/index.ts";
export type { SheetsDrivers } from "./handlers/index.ts";

import { configureFilesHost } from "./handlers/index.ts";
import { putUploadedBytes } from "./handlers/tree.ts";
import type { SeamSetters } from "../../host/src/seams/index.ts";

/** Where the host registers its half at boot (ruling 31): setFilesHost gives the module the way to register its root folders as access resources (ruling 65). */
export const hostSeams: SeamSetters = { setFilesHost: configureFilesHost };

/**
 * Host calls for the removal wizard (members.owned, host/src/seams/people.ts): what a person owns here and what happens to it (P-L7_21). The host runs them with this module's ctx, so no other module
 * reads these tables. `owned_by` answers { <kind>: { count, sample, ids } }; `reassign_owned` applies one wizard action to one kind and answers how many things it touched.
 */
type OwnedRow = Record<string, unknown>;
const ownedRows = (
  ctx: { db: { all(sql: string, ...a: unknown[]): unknown[] } },
  sql: string,
  ...a: unknown[]
): OwnedRow[] => tryAll(ctx.db, sql, ...a);
const holdRowOf = (ctx: Ctx, table: "files_file" | "files_folder", id: string): OwnedRow | undefined =>
  ownedRows(ctx, `SELECT * FROM ${table} WHERE id = ?`, id)[0];
const ownedKept = (r: OwnedRow[], type: string, title: string) => ({
  count: r.length,
  sample: r.slice(0, 5).map((x) => ({ type, id: String(x["id"]), title: String(x[title] ?? x["id"]) })),
  ids: r.slice(0, 500).map((x) => String(x["id"])),
});
export const hostCalls = {
  /** The printout of a fresh start: see handlers/fresh-start.ts. */
  "files.fresh_start": (ctx: Ctx, i: Parameters<typeof freshStartFiles>[1]) => freshStartFiles(ctx, i),
  "files.fresh_start_plan": (ctx: Ctx, i: Parameters<typeof freshStartPlan>[1]) => freshStartPlan(ctx, i),
  "files.fresh_start_close": (ctx: Ctx, i: Parameters<typeof freshStartClose>[1]) => freshStartClose(ctx, i),
  "files.fresh_start_move": (ctx: Ctx, i: Parameters<typeof freshStartMove>[1]) => freshStartMove(ctx, i),
  /** Delete for good (F77): the agent's folder, its versions and Trash copy, and what Files keeps for it. The access tree and the search index follow the file.purged events and the access step. */
  "files.erase_agent": async (ctx: Ctx, i: { agentId: string; folderId?: string; dry?: boolean }) => {
    const folder = i.folderId ? holdRowOf(ctx, "files_folder", i.folderId) : undefined;
    const items = folder ? folderHoldItems(ctx, folder) : [];
    if (i.dry === true)
      return {
        bytes: i.folderId ? folderTreeBytes(ctx as never, i.folderId) : 0,
        held: (await heldAmong(ctx, items)).held.size > 0,
      };
    if (!i.folderId) return {};
    await refuseHeld(ctx, items, "agent");
    eraseFolderTree(ctx as never, i.folderId, i.agentId);
    return {};
  },
  /** Is this file on legal hold, itself or by its owner or a folder above it? Asked by a module that must know before it deletes something else (a call's recording at the phone company). */
  "files.held": async (ctx: Ctx, i: { fileId: string }): Promise<{ held: boolean }> => {
    const file = holdRowOf(ctx, "files_file", i.fileId);
    return { held: (await heldAmong(ctx, [file ? fileHoldItem(ctx, file) : { id: i.fileId }])).held.size > 0 };
  },
  /** The read gate's files half (Redaction for AI): the host asks before and after every call an agent is behind (host/src/seams/agent-read.ts). Never throws a refusal: it answers one, so the request it
   * makes ("Redact before I can read") is committed with its event. */
  "files.agent_gate": (ctx: unknown, i: unknown) => agentGate(ctx as never, i),
  /** Whether AI may have all of these files: what a Run read out of them is shown to an agent only then (runs step-records.ts). */
  "files.whole_for_agents": (ctx: unknown, i: { fileIds: string[] }) => wholeForAgents(ctx as never, i.fileIds),
  /** Whether a file is in the Trash: the blob route asks before it hands a picture of one to somebody who can not edit it. */
  "files.in_trash": (ctx: unknown, i: { fileId: string }) => ({ trashed: inTrash(ctx as never, i.fileId) }),
  /** Every file and folder that lies in a folder, also those the host may not open (a closed project): only the job that puts double project folders right asks (host/src/daemon/consumers.ts). `above` is every folder it lies in. A read that fails is an error, never an empty folder. */
  "files.lies_in": (ctx: HostCallCtx, i: { folderId: string }) => ({
    files: ctx.db.all(`SELECT "id", "name" FROM files_file WHERE "folder_id" = ? AND "deleted_at" IS NULL ORDER BY "id"`, i.folderId),
    folders: ctx.db.all(`SELECT "id", "name" FROM files_folder WHERE "parent_id" = ? AND "deleted_at" IS NULL ORDER BY "id"`, i.folderId),
    above: (
      ctx.db.all(
        `WITH RECURSIVE up(id) AS (SELECT "parent_id" FROM files_folder WHERE "id" = ? UNION SELECT f."parent_id" FROM files_folder f JOIN up ON f."id" = up.id) SELECT id FROM up WHERE id IS NOT NULL`,
        i.folderId,
      ) as { id: string }[]
    ).map((x) => x.id),
  }),
  /** The bytes for an upload slot from files.upload_url (the blob route's PUT): sealed into the blob store like any upload. */
  "files.put_upload": (ctx: unknown, i: { blobId: string; token: string; base64: string; part?: number; person?: string }) =>
    putUploadedBytes(ctx as never, i.blobId, i.token, Buffer.from(i.base64, "base64"), i.part, i.person),
  "files.owned_by": (ctx: HostCallCtx, i: { person: string }) => ({
    files: ownedKept(
      [
        ...ownedRows(ctx, `SELECT "id", "name" FROM files_file WHERE "owner" = ? AND "deleted_at" IS NULL`, i.person),
        ...ownedRows(
          ctx,
          `SELECT "id", "name" FROM files_folder WHERE "owner" = ? AND "deleted_at" IS NULL AND "system_key" IS NULL AND "root_key" IS NULL`,
          i.person,
        ),
      ],
      "file",
      "name",
    ),
  }),
  /** Everything files.reassign_owned is about to rename, all of it: the host hands each one over in access first (host/src/seams/people.ts). Folders first. */
  "files.owned_things": (ctx: HostCallCtx, i: { person: string; under?: string[] }): Array<{ type: "folder" | "file"; id: string; under?: string }> => i.under ? thingsUnder(ctx, i.person, i.under) : [
    ...ownedRows(
      ctx,
      `SELECT "id" FROM files_folder WHERE "owner" = ? AND "deleted_at" IS NULL AND "system_key" IS NULL AND "root_key" IS NULL`,
      i.person,
    ).map((x) => ({ type: "folder" as const, id: String(x["id"]) })),
    ...ownedRows(ctx, `SELECT "id" FROM files_file WHERE "owner" = ? AND "deleted_at" IS NULL`, i.person).map((x) => ({
      type: "file" as const,
      id: String(x["id"]),
    })),
  ],
  "files.reassign_owned": (
    ctx: HostCallCtx,
    i: { person: string; kind: string; action: string; to?: string; /** only these */ ids?: string[] },
  ): number => {
    if (i.kind !== "files" || i.action !== "reassign" || !i.to) return 0; // retain: they stay with the person's name on them
    const now = ctx.now();
    const only = i.ids ? ` AND "id" IN (SELECT value FROM json_each(?))` : "";
    const ids = i.ids ? [JSON.stringify(i.ids)] : [];
    const a = tryRun(
      ctx.db,
      `UPDATE files_file SET "owner" = ?, "updated_at" = ? WHERE "owner" = ? AND "deleted_at" IS NULL${only}`,
      i.to,
      now,
      i.person,
      ...ids,
    );
    const b = tryRun(
      ctx.db,
      `UPDATE files_folder SET "owner" = ?, "updated_at" = ? WHERE "owner" = ? AND "deleted_at" IS NULL AND "system_key" IS NULL AND "root_key" IS NULL${only}`,
      i.to,
      now,
      i.person,
      ...ids,
    );
    return a + b;
  },
};
/** What the person owns in these folders, however deep, each with the nearest of the folders. */
function thingsUnder(ctx: HostCallCtx, person: string, under: readonly string[]): Array<{ type: "folder" | "file"; id: string; under: string }> {
  return ctx.db.all(
    `WITH RECURSIVE near("type", "id", "at", "found") AS (
       SELECT 'folder', "id", "parent_id", CASE WHEN "id" IN (SELECT value FROM json_each(?1)) THEN "id" END
         FROM files_folder WHERE "owner" = ?2 AND "deleted_at" IS NULL AND "system_key" IS NULL AND "root_key" IS NULL
       UNION ALL
       SELECT 'file', "id", "folder_id", NULL FROM files_file WHERE "owner" = ?2 AND "deleted_at" IS NULL
       UNION ALL
       SELECT n."type", n."id", f."parent_id", CASE WHEN f."id" IN (SELECT value FROM json_each(?1)) THEN f."id" END
         FROM near n JOIN files_folder f ON f."id" = n."at" WHERE n."found" IS NULL
     ) SELECT "type", "id", "found" AS "under" FROM near WHERE "found" IS NOT NULL`,
    JSON.stringify(under),
    person,
  ) as Array<{ type: "folder" | "file"; id: string; under: string }>;
}
/** The part of the module ctx these calls use. */
interface HostCallCtx {
  now(): number;
  db: { all(sql: string, ...a: unknown[]): unknown[]; run(sql: string, ...a: unknown[]): { changes: number } };
}

// A share through Files is an access share: what would refuse that one is said before anybody is asked for a yes (host askable.ts)
export const askChecks = {
  "files.share": (_ctx: unknown, input: { fileId: string; subject: unknown; level: string }) => ({ also: "access.share", input: { resource: { type: "file", id: input.fileId }, subject: input.subject, level: input.level } }),
};
