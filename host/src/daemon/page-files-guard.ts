// The files behind a page others can read (lead, 23 Dec 2026). Publishing such a page from a chat that read a stranger's words waits for a yes; changing its files in Files would go around that question.
// So the door turns that change down, whichever action makes it, and tells the agent to publish instead: one question for the whole change, and readers keep the old page until the yes.
// All that changes a file's words goes through the Files capabilities, also when another tool saves it, and the door asks here for calls inside calls too.
// Whatever puts content there is asked where that content comes from, not only what this chat has read: all it names counts as a source, unless it writes only words of its own (OWN_WORDS).
// A folder that waits in a publish question is held still as well, so what is approved is what readers get.
import { pageAudience } from "../../../lib/page-audience.ts";
import type { CtxSeed } from "../invoke.ts";
import { idsIn } from "../seams/text-source.ts";

/** Calls of Files that put no new words in a file: marks beside it, who may open it, taking it away. */
export const NO_NEW_WORDS: ReadonlySet<string> = new Set([
  "files.star",
  "files.upload_url",
  "files.upload_drop",
  "files.share",
  "files.revoke_external",
  "files.agent_access.set",
  "files.review",
  "files.versions_purge",
  "files.name_version",
  "files.delete",
  "files.purge",
  "files.trash.empty",
  "files.markup.save",
  "files.folder.create",
  "files.folder.settings",
  "files.folder.delete",
  "files.folder.purge",
  "changesets.discard",
  "changesets.request_changes",
  "changesets.review_externally",
]);
/** These take a file or a folder away from where it is. An agent in a chat may; a step of an agent's automation, which nobody watches, may not leave a page others use empty. */
const TAKES_AWAY: ReadonlySet<string> = new Set(["files.move", "files.folder.move", "files.delete", "files.purge", "files.folder.delete", "files.folder.purge"]);
const BESIDE = /^(files|changesets)\.(comments|marks|redact)\./;
/** These take something from one place to another: only where it goes is changed. */
const GOES_TO: Readonly<Record<string, string>> = {
  "files.copy": "toFolderId",
  "files.move": "toFolderId",
  "files.folder.move": "toParentId",
  "files.restore": "toFolderId",
};
/** The new words are in the call itself, so the file or folder it names is only where they go. A stored content it names is still a source. */
const OWN_WORDS = /^(files\.(write|save|create|create_many|folder\.rename)$|sheets\.)/;
/** These bring in what is kept outside Vyre, where nobody noted who wrote it. */
const FROM_ELSEWHERE: ReadonlySet<string> = new Set(["git.pull", "git.sync", "git.branch", "mounts.add", "mounts.restore", "mounts.resolve"]);
export const PLACES = ["fileId", "folderId", "toFolderId", "parentId", "toParentId", "into", "changesetId"] as const;
/** These rewrite all that is in the folder they name, so the pages on folders inside it change as well. */
const WHOLE_FOLDER: ReadonlySet<string> = new Set([...FROM_ELSEWHERE, "files.folder.restore"]);
const MAX_DEPTH = 64;

export const changesWords = (cap: string): boolean =>
  FROM_ELSEWHERE.has(cap) || (/^(files|sheets|changesets)\./.test(cap) && !NO_NEW_WORDS.has(cap) && !BESIDE.test(cap));

export interface PageFilesDeps {
  db: { all(sql: string, ...args: unknown[]): unknown[] };
  /** Did this chat, or one above it, read words from outside? */
  readOutside(thread: string): boolean;
  /** Were these made from words from outside? */
  madeOutside(ids: string[]): boolean;
  /** a read as the person the agent works for */
  read(person: string, cap: string, input: unknown): Promise<unknown>;
}
export interface PageFilesGuard {
  /** the words for the agent when the change is turned down, or null */
  check(a: { cap: string; input: unknown; seed: CtxSeed }): Promise<string | null>;
}

export function createPageFilesGuard(d: PageFilesDeps): PageFilesGuard {
  const rows = (sql: string, ...args: unknown[]): Record<string, unknown>[] => {
    try {
      return d.db.all(sql, ...args) as Record<string, unknown>[];
    } catch (e) {
      // a server without that part has no such pages; any other failure stops the call
      if (e instanceof Error && e.message.includes("no such table")) return [];
      throw e;
    }
  };
  const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const chain = (folderId: string): string[] => {
    const out: string[] = [];
    for (let at: string | undefined = folderId; at && out.length < MAX_DEPTH && !out.includes(at); ) {
      out.push(at);
      at = text(rows("SELECT parent_id FROM files_folder WHERE id = ?", at)[0]?.["parent_id"]);
    }
    return out;
  };
  const folderOf = (field: string, id: string): string | undefined =>
    field === "fileId"
      ? text(rows("SELECT folder_id FROM files_file WHERE id = ?", id)[0]?.["folder_id"])
      : field === "changesetId"
        ? text(rows("SELECT folder_id FROM files_changeset WHERE id = ?", id)[0]?.["folder_id"])
        : id;

  /** Another part saves a file here, as a filled document or a recording is, and does not say what it made it from. */
  const unsaid = (seed: CtxSeed): boolean =>
    seed.callerModule !== undefined && seed.callerModule !== "files" && seed.madeFrom === undefined;

  /** The folders a change reaches besides the one it names: where each file of a set of changes sits, and all below a folder that is rewritten whole. */
  const alsoIn = (whole: boolean, field: string, id: string, folder: string): string[] =>
    (field === "changesetId"
      ? rows("SELECT DISTINCT folder_id AS id FROM files_changeset_file WHERE changeset_id = ?", id)
      : whole && field !== "fileId"
        ? rows("WITH RECURSIVE t (id) AS (SELECT ? UNION SELECT c.id FROM files_folder c JOIN t ON c.parent_id = t.id) SELECT id FROM t", folder)
        : []
    ).flatMap((r) => text(r["id"]) ?? []);

  /** What the content of this change is made from. */
  const sources = (cap: string, i: Record<string, unknown>): string[] => {
    const goes = OWN_WORDS.test(cap) ? PLACES : ["toFolderId", "toParentId", "parentId"];
    const from = [...idsIn(Object.fromEntries(Object.entries(i).filter(([k]) => !goes.some((p) => p === k))))];
    const chat = text(i["changesetId"]);
    const wrote = chat === undefined ? undefined : text(rows("SELECT thread_id FROM files_changeset WHERE id = ?", chat)[0]?.["thread_id"]);
    return wrote === undefined ? from : [...from, wrote];
  };

  return {
    async check({ cap, input, seed }) {
      // a step runs in its person's name; it is a person's change only when a person wrote the automation and no agent started it
      const agentStep = seed.step !== undefined && seed.step.byPerson !== true;
      const away = agentStep && TAKES_AWAY.has(cap);
      if ((seed.principal.kind !== "agent" && !agentStep) || !(changesWords(cap) || away)) return null;
      const i = (input !== null && typeof input === "object" ? input : {}) as Record<string, unknown>;
      const to = GOES_TO[cap];
      const marked =
        agentStep || // what its run has read cannot be known
        FROM_ELSEWHERE.has(cap) ||
        seed.outside !== undefined || // it is saving what a stranger sent
        (seed.thread === undefined
          ? seed.setupGrant !== true // no chat: what it has read cannot be known
          : d.readOutside(seed.thread)) ||
        unsaid(seed) ||
        d.madeOutside([...sources(cap, i), ...(seed.madeFrom ?? [])]);
      if (!marked) return null;

      const folders = new Set<string>();
      // a copy that names no place stays beside the file it was made from
      const fields = !away && to !== undefined && text(i[to]) !== undefined ? [to] : PLACES;
      for (const field of fields) {
        const id = text(i[field]);
        const folder = id === undefined ? undefined : folderOf(field, id);
        if (id === undefined || folder === undefined) continue;
        const whole = WHOLE_FOLDER.has(cap) || (away && field === "folderId");
        for (const at of [folder, ...alsoIn(whole, field, id, folder)]) if (!folders.has(at)) for (const f of chain(at)) folders.add(f);
      }
      if (folders.size === 0) return null;
      const all = [...folders];

      for (const f of all)
        if (
          rows(
            "SELECT 1 AS x FROM gate_holds WHERE state = 'held' AND cap_name IN ('sites.artifact_publish', 'sites.update') AND instr(input, ?) > 0 LIMIT 1",
            JSON.stringify(f),
          ).length > 0
        )
          return "This folder waits for a person's yes to be published, so it can not change now. Wait for the answer, or make the change in a copy of the folder.";

      const person = seed.actingFor ?? seed.principal.id;
      const pages = rows(
        `SELECT id, name, kind, owner FROM sites_site WHERE deleted_at IS NULL AND target_folder IN (${all.map(() => "?").join(", ")})`,
        ...all,
      );
      for (const p of pages) {
        const siteId = String(p["id"]);
        // somebody else's page is read by somebody else; its name is not told
        const mine = p["owner"] === person;
        const seen =
          !mine ||
          (await pageAudience((c, x) => d.read(person, c, x), { siteId, html: "x" }, person, seed.principal.id)).seenBy
            .length > 0;
        if (!seen) continue;
        const behind = `This file is behind ${mine ? `the page “${String(p["name"])}”` : "a page"}, which others can see`;
        if (agentStep && seed.step?.unkept === true)
          return `${behind}. This automation is from before Vyre kept who wrote its steps, so they can not change the file yet. Open the automation, read its steps and press “These steps are mine”, then run it again.`;
        if (agentStep)
          return `${behind}, and an agent wrote part of this automation or started it, so its steps can not change the file. A person can make the change in Files.`;
        const how =
          p["kind"] === "artifact"
            ? `Call artifact_publish with artifactId ${siteId} and the whole new page as html.`
            : `Make the change in a copy of the folder, then call sites_update with siteId ${siteId} and that folderId.`;
        return `${behind}, and it may carry words from outside. ${how} That asks the person once for the whole change, and readers keep the old page until then.${FROM_ELSEWHERE.has(cap) ? " Or the person does this step in Files themselves." : ""}`;
      }
      return null;
    },
  };
}
