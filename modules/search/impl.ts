import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// search module entry (lane L1). The host loads the generated stubs while host/modules.json says `status: 'stub'` and this file once it says `live` (ruling 25).
// All ten capabilities of manifests/search.ts have a handler here. Also here: what the module reads from the event log. `consumers` lists, by name, the events each one reads and
// what it does with one; the host runs them after commit, at least once, so each is safe to repeat. `search.fts` keeps the full text index current, `search.vectors` computes
// the vectors of what changed. Seams the host fills: the embedding model (`setEmbedder`), a source for an entity the module cannot read itself (`setSource`), and a lister for a rebuild (`setLister`).
import type { Handler } from "../../host/src/invoke.ts";
import {
  embedRun,
  handlers as table,
  indexApply,
  indexDropFolder,
  noteFieldChange,
  noteTitleChange,
  notePrivate,
  reindexAll,
  retitleRun,
  setLister,
  DEFAULT_SOURCES,
} from "./handlers/index.ts";
import { scrubStep, refreshStep } from "./handlers/scrub.ts";
import { ensure, forgetVectors, loadVectors, removeDoc, rowsOf, saveFtsSeq, setEmbedder, setSource } from "./projections.ts";
import type { Embedder, Source, SearchCtx } from "./projections.ts";

export const handlers: Record<string, Handler> = table as unknown as Record<string, Handler>;
export { mergeHits } from "./handlers/query.ts";
export { setEmbedder, setLister, setSource, forgetVectors, DEFAULT_SOURCES };
export type { Embedder, Source };
export { ensure };

import { WATCHED, indexEventOf, targetsOf } from "./watched.ts";
import type { HostEvent, IndexEvent, IndexTarget } from "./watched.ts";
export { WATCHED, indexEventOf, targetsOf };
export type { HostEvent, IndexEvent, IndexTarget };

/** A file's first version is announced right after its creation, and the creation already reads the file whole: the first version is read a second time only when the file is not in the index yet (a flow that adds its first version later is still indexed). */
export function alreadyIndexed(ctx: SearchCtx, e: IndexEvent, t: IndexTarget): boolean {
  if (e.type !== "file.version_added" || e.payload["n"] !== 1) return false;
  return (
    rowsOf(ctx.db, "SELECT 1 AS x FROM search_docs WHERE entity = ? AND id = ? LIMIT 1", t.entity, t.id).length > 0
  );
}

/** The single row an event is about (the last of its targets): what a one-row event means. */
export function targetOf(e: IndexEvent): IndexTarget | null {
  return targetsOf(e).at(-1) ?? null;
}

export const consumers = {
  /** A changed row is read again and put in the full text index (or taken out when it was removed, hidden or turned out to be private). */
  "search.fts": {
    on: Object.keys(WATCHED),
    run: async (ctx: SearchCtx, event: IndexEvent | HostEvent): Promise<void> => {
      const e = indexEventOf(event);
      notePrivate(ctx.space, e);
      if (e.type === "folder.deleted") {
        const folderId = typeof e.payload["folderId"] === "string" ? e.payload["folderId"] : e.entityId;
        if (folderId) indexDropFolder(ctx, folderId, e.seq);
        saveFtsSeq(ctx.db, e.seq);
        return;
      }
      for (const t of targetsOf(e)) if (!alreadyIndexed(ctx, e, t)) await indexApply(ctx, t);
      saveFtsSeq(ctx.db, e.seq);
    },
  },
  /**
   * A type's schema changed: if its title field did, its documents are marked to be titled again (see search.retitle). A field dropped, retyped or restored, or a type dropped, rewrites rows that announce
   * nothing to the Space log (schema.apply writes the records store directly), so the documents of the type are read again here, a page at a time (reindexAll), or leave with the type.
   */
  "search.titles": {
    on: ["schema.changed", "schema.field_restored", "schema.type_dropped"],
    run: async (ctx: SearchCtx, event: IndexEvent | HostEvent): Promise<void> => {
      const e = indexEventOf(event);
      const types = Array.isArray(e.payload["types"])
        ? (e.payload["types"] as unknown[]).filter((x): x is string => typeof x === "string")
        : typeof e.payload["type"] === "string"
          ? [e.payload["type"]]
          : [];
      if (e.type === "schema.changed" && types.length > 0) await noteTitleChange(ctx, types, e.seq);
      if (noteFieldChange(ctx, e) > 0) await reindexAll(ctx);
    },
  },
  /** What changed gets its vector within seconds: the newest documents without one are embedded in a small batch. */
  "search.vectors": {
    on: Object.keys(WATCHED),
    run: async (ctx: SearchCtx, event: IndexEvent | HostEvent): Promise<void> => {
      const e = indexEventOf(event);
      if (targetsOf(e).some((t) => !alreadyIndexed(ctx, e, t))) await embedRun(ctx, { limit: 50 });
    },
  },
};

/** Documents whose type got a new title field are titled again, a page of a hundred every few seconds, so a rename never holds the loop or the other consumers. */
export const periodic = {
  /** At start, and hourly in case it was dropped: the vector index is loaded from its table a page at a time, so the first search after a start does not wait for it and nothing else does either. */
  "search.vectors_warm": {
    everyMs: 60 * 60_000,
    immediate: true,
    run: async (ctx: SearchCtx): Promise<number> => (await loadVectors(ctx.db, ctx.space)).size,
  },
  "search.retitle": {
    everyMs: 3_000,
    run: async (ctx: SearchCtx): Promise<number> => retitleRun(ctx),
  },
};

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
export const hostCalls = {
  /** The one-time scrub of text of removed fields: one slice of work, answers where the job stands (handlers/scrub.ts). The host calls it until it is done, on the first start of the build that has it. */
  "search.scrub_removed_fields": (ctx: EraseCtx): Promise<unknown> => scrubStep(ctx as unknown as SearchCtx),
  /** One slice of reading the documents of a record type again (a purge of a field of it asks, until it is read to its end): handlers/scrub.ts refreshStep. */
  "search.refresh_type": (ctx: EraseCtx, i: { type: string; pos: string }): Promise<unknown> =>
    refreshStep(ctx as unknown as SearchCtx, i.type, i.pos),
  /** Records deleted for good leave the index at once: the events that would tell it lose their payloads in the same erase. */
  "search.forget_records": (ctx: EraseCtx, i: { records: { type: string; id: string }[] }): void => {
    const own = ctx as unknown as SearchCtx;
    ensure(own.db);
    for (const r of i.records) removeDoc(own.db, own.space, `record:${r.type}`, r.id);
    // a removed document's words stay in the index file until its parts are merged, this one's and those trashed earlier
    own.db.run("INSERT INTO search_fts (search_fts) VALUES ('optimize')");
  },
  /** The end of a fresh start: the chats that went leave the index, also one whose event was lost when the server stopped, and their words stay in the index file until its parts are merged. */
  "search.fresh_start_clear": (ctx: EraseCtx, i: { ids: string[] }): { done: boolean } => {
    const own = ctx as unknown as SearchCtx;
    ensure(own.db);
    for (const id of i.ids) for (const entity of ["thread", "channel"]) removeDoc(own.db, own.space, entity, id);
    own.db.run("INSERT INTO search_fts (search_fts) VALUES ('optimize')");
    return { done: true };
  },
  "search.erase_agent": (ctx: EraseCtx, i: EraseIn): Footprint => {
    if (i.dry === true) return {};
    // the agent's own entry, and what the index kept of anything under its folder
    const docs = tryAll(
      ctx.db,
      `SELECT n FROM search_docs WHERE (entity = 'agent' AND id = ?) OR (res_type = 'agent' AND res_id = ?) OR folder_id = ?`,
      i.agentId,
      i.agentId,
      i.folderId ?? "",
    );
    for (const d of docs) {
      const n = Number(d["n"]);
      tryRun(ctx.db, `DELETE FROM search_fts WHERE rowid = ?`, n);
      tryRun(ctx.db, `DELETE FROM search_vectors WHERE n = ?`, n);
      tryRun(ctx.db, `DELETE FROM search_agent_docs WHERE n = ?`, n);
      tryRun(ctx.db, `DELETE FROM search_docs WHERE n = ?`, n);
    }
    return {};
  },
};
