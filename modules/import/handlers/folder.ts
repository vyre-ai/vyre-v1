// What a person set up in a project folder on their computer comes along into its project: the instructions as the one page the project's agents read by themselves (lib/project-instructions.ts),
// and what Claude remembered as pages beside it. Written through memory.page.put, so the project's own access holds. A page somebody changed in Vyre since is never written over. What a person uses everywhere (no repo) goes into private pages of their own, read by their agents (modules/engine/project-page.ts).
import { call, codeOf, ensure, me, raise } from "../projections.ts";
import type { ImportCtx, In } from "../projections.ts";
import { cutSecrets } from "../../../lib/import-text.ts";
import { cutHidden } from "../../../lib/visible-text.ts";
import { INSTRUCTIONS_PAGE } from "../../../lib/project-instructions.ts";
import type { Repo } from "../session-project.ts";
import { destination, personal } from "./sessions.ts";

interface Item {
  kind: "instructions" | "memory";
  name: string;
  text: string;
}
interface Words {
  title: string;
  /** The file the page is from, kept so it finds its own page again. Empty for the instructions. */
  source: string;
  notes: string;
}
type State = "new" | "updated" | "same" | "kept";
interface Page {
  pageId: string;
  title: string;
  version: number;
  trashedAt?: number;
}

/** A file's name without hidden signs, which can make it read as another one, and without keys. */
const plain = (name: string): string => cutSecrets(name.toWellFormed().replace(/[\p{Cc}\p{Cf}\u115f\u1160\u2800\u3164\uffa0]/gu, ""));

/** One page for all instructions of the folder, each under the name of its file when there are more; one page for each memory file, with a name of its own: the one it got before (known: source to title), else one no other file has. */
function pagesOf(items: Item[], known: ReadonlyMap<string, string>): Words[] {
  // half a letter is written as the sign the database keeps for it, so the words compare the same next time
  const clean = items.map((i) => ({ ...i, text: cutSecrets(cutHidden(i.text.toWellFormed())).trim() })).filter((i) => i.text !== "");
  const rules = clean.filter((i) => i.kind === "instructions");
  const out: Words[] = [];
  if (rules.length > 0)
    out.push({
      title: INSTRUCTIONS_PAGE,
      source: "",
      notes: rules.length === 1 ? rules[0]!.text : rules.map((r) => `## ${plain(r.name)}\n\n${r.text}`).join("\n\n"),
    });
  const taken = new Set([INSTRUCTIONS_PAGE, ...known.values()].map((x) => x.toLowerCase()));
  const seen = new Map<string, number>();
  for (const m of clean.filter((i) => i.kind === "memory")) {
    // a page is found by its title without case, extra spaces or dots around it (memory/pages.ts subjectKey), so the name is cleaned the same way
    const file = plain(m.name).replace(/\.md$/i, "") || "Memory";
    const nth = (seen.get(file) ?? 0) + 1;
    seen.set(file, nth);
    const source = nth === 1 ? file : `${file}\n${nth}`;
    const name = file.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").slice(0, 100).replace(/[\ud800-\udbff]$/, "").replace(/^[ .]+|[ .]+$/g, "") || "Memory";
    let title = known.get(source) ?? name;
    if (!known.has(source)) for (let n = 2; taken.has(title.toLowerCase()); n++) title = `${name} (${n})`;
    taken.add(title.toLowerCase());
    out.push({ title, source, notes: m.text });
  }
  return out;
}

/** Where the pages go: a project, or the person's own private memory (kept here under an empty project id). */
type Where = { layer: "project"; projectId: string } | { layer: "person" };
const keyOf = (w: Where): string => (w.layer === "project" ? w.projectId : "");

async function pageNow(ctx: ImportCtx, where: Where, title: string): Promise<{ page: Page; notes: string } | undefined> {
  try {
    return await call(ctx, "memory.page.get", { title, ...where });
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return undefined;
    throw e;
  }
}

/** Which page each file of this place went into before. */
function knownOf(ctx: ImportCtx, where: Where): Map<string, string> {
  const rows = ctx.db.all(
    "SELECT source, title FROM import_folder_page WHERE spaceId = ? AND owner = ? AND projectId = ? AND source <> ''",
    ctx.space,
    me(ctx),
    keyOf(where),
  ) as Array<{ source: string; title: string }>;
  return new Map(rows.map((r) => [r.source, r.title]));
}

async function write(ctx: ImportCtx, where: Where, words: Words): Promise<State> {
  const at = [ctx.space, me(ctx), keyOf(where), words.title] as const;
  const now = await pageNow(ctx, where, words.title);
  if (now && now.notes.trim() === words.notes) return "same";
  const left = ctx.db.all(
    "SELECT pageId, version FROM import_folder_page WHERE spaceId = ? AND owner = ? AND projectId = ? AND title = ?",
    ...at,
  ) as Array<{ pageId: string; version: number }>;
  // changed, written or thrown away by a person: theirs stays. A page that is gone altogether was removed on purpose too
  if (now ? now.page.trashedAt !== undefined || now.page.pageId !== left[0]?.pageId || now.page.version !== left[0].version : left.length > 0) return "kept";
  let page: Page;
  try {
    ({ page } = await call<{ page: Page }>(ctx, "memory.page.put", {
      title: words.title,
      ...where,
      notes: words.notes,
      reason: "Brought in from your computer",
      baseVersion: now?.page.version ?? 0, // 0: only when there is still no such page
    }));
  } catch (e) {
    // a person saved it in this same moment. When the page is as it was, something else refused, an archived project for one: that is said
    if (codeOf(e) !== "validation.precondition_failed") throw e;
    const then = await pageNow(ctx, where, words.title);
    if (then?.page.pageId === now?.page.pageId && then?.page.version === now?.page.version && then?.page.trashedAt === now?.page.trashedAt) throw e;
    return "kept";
  }
  ctx.db.run(
    "INSERT INTO import_folder_page (spaceId, owner, projectId, title, source, pageId, version, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(spaceId, owner, projectId, title) DO UPDATE SET pageId = excluded.pageId, version = excluded.version, at = excluded.at",
    ...at,
    words.source,
    page.pageId,
    page.version,
    ctx.now(),
  );
  return now ? "updated" : "new";
}

async function whereFor(ctx: ImportCtx, repo: Repo | undefined): Promise<Where> {
  if (!repo) return { layer: "person" };
  const found = await destination(ctx, me(ctx), ctx.space, "personal", { repo });
  const to = found.destination;
  // no license code yet: said as that, so the app keeps them and sends them again once the project can be made
  if ("waitingName" in found)
    raise(ctx, "permission.license_required", "This folder's instructions come in once there is a license code.");
  if (to.kind !== "project")
    raise(ctx, "validation.precondition_failed", "This folder has no project here: it holds no one piece of work, or its project is in the trash.");
  return { layer: "project", projectId: to.projectId };
}

export async function sessionsImportFolder(ctx: ImportCtx, raw: In): Promise<unknown> {
  ensure(ctx.db);
  await personal(ctx);
  const input = raw as { consent: { previewedAt: number; confirmedAt: number }; repo?: Repo; items: Item[] };
  if (input.consent.confirmedAt < input.consent.previewedAt)
    raise(ctx, "validation.bad_input", "Look at what comes along first, then bring it in.");
  if (pagesOf(input.items, new Map()).length === 0) raise(ctx, "validation.bad_input", "There are no words in these files.");
  const where = await whereFor(ctx, input.repo);
  const words = pagesOf(input.items, knownOf(ctx, where));
  const pages: Array<{ title: string; state: State }> = [];
  for (const w of words) pages.push({ title: w.title, state: await write(ctx, where, w) });
  return { ...(where.layer === "project" ? { projectId: where.projectId } : {}), pages };
}
