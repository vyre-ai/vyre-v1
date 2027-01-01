// Local history enters through this stable payload boundary. Native provider
// adapters discover and parse their own stores; they never write projections.
import { call, clean, codeOf, ensure, me, newId, raise } from "../projections.ts";
import type { ImportCtx, In } from "../projections.ts";
import { sanitizeImportedText } from "../../../lib/import-text.ts";
import { boundTo, identity, titleFor, type Identity } from "../session-project.ts";
import type { Repo } from "../session-project.ts";
import { oldChatText, startOf } from "../../../lib/old-chat.ts";

const PROVIDERS = ["codex", "claude_code", "cowork", "grok", "opencode", "pi", "hermes", "chatgpt", "claude_ai"] as const;
type Provider = (typeof PROVIDERS)[number];
type Role = "user" | "assistant";
interface SourceTool {
  id: string;
  name: string;
  summary: string;
  ok?: boolean;
  output?: string;
}
interface SourceMessage {
  sourceMessageId: string;
  role: Role;
  text: string;
  at: number;
  tools?: SourceTool[];
}

const MAX_TOOLS = 100;
const cap = (v: unknown, n: number): string => (typeof v === "string" ? sanitizeImportedText(v).slice(0, n) : "");
/** Tool calls as they are stored: a bounded list, every string cut and cleaned of credentials. A malformed entry is dropped. */
function cleanTools(raw: unknown): SourceTool[] {
  if (!Array.isArray(raw)) return [];
  const out: SourceTool[] = [];
  for (const t of raw.slice(0, MAX_TOOLS)) {
    const x = (t ?? {}) as Record<string, unknown>;
    const name = cap(x["name"], 80),
      summary = cap(x["summary"], 300);
    if (name === "" || typeof x["id"] !== "string") continue;
    const output = cap(x["output"], 2000);
    out.push({
      id: String(x["id"]).slice(0, 120),
      name,
      summary,
      ...(typeof x["ok"] === "boolean" ? { ok: x["ok"] } : {}),
      ...(output !== "" ? { output } : {}),
    });
  }
  return out;
}
interface SourceSession {
  sourceSessionId: string;
  title?: string;
  startedAt: number;
  repo?: Repo;
  messages: SourceMessage[];
}
type Scope = "personal" | "team";
type Destination = ({ kind: "project"; projectId: string } | { kind: "imported_sessions" }) & {
  scope: Scope;
  spaceId: string;
};

function checked(
  ctx: ImportCtx,
  input: In,
): { provider: Provider; sourceKey: string; sessions: SourceSession[]; scope: Scope } {
  if (
    input.consent?.previewedAt === undefined ||
    input.consent?.confirmedAt === undefined ||
    input.consent.confirmedAt < input.consent.previewedAt
  ) {
    raise(ctx, "validation.precondition_failed", "Open the preview and confirm before importing local history.");
  }
  if (!PROVIDERS.includes(input.provider as Provider))
    raise(ctx, "validation.bad_input", "That session provider is not supported.");
  if (typeof input.sourceKey !== "string" || input.sourceKey.trim() === "")
    raise(ctx, "validation.bad_input", "A source key is required.");
  if (!Array.isArray(input.sessions)) raise(ctx, "validation.bad_input", "Sessions must be an array.");
  if (input.destination?.kind === "team")
    raise(ctx, "validation.precondition_failed", "Team session imports require the v1.1 cross-Space router.");
  const scope: Scope = "personal";
  for (const s of input.sessions) {
    if (!s || typeof s.sourceSessionId !== "string" || !Array.isArray(s.messages))
      raise(ctx, "validation.bad_input", "A session payload is malformed.");
    for (const m of s.messages) {
      if (
        !m ||
        (m.role !== "user" && m.role !== "assistant") ||
        typeof m.text !== "string" ||
        typeof m.sourceMessageId !== "string"
      ) {
        raise(
          ctx,
          "validation.bad_input",
          "Only visible user and assistant text, and the tool calls of assistant messages, may be imported.",
        );
      }
      if (m.tools !== undefined && (m.role !== "assistant" || !Array.isArray(m.tools)))
        raise(ctx, "validation.bad_input", "Only an assistant message carries tool calls.");
    }
  }
  const sessions = (input.sessions as SourceSession[]).map((s) => ({
    ...s,
    ...(s.title !== undefined ? { title: sanitizeImportedText(s.title) } : {}),
    messages: s.messages
      .map((m) => {
        const tools = cleanTools(m.tools);
        return {
          sourceMessageId: m.sourceMessageId,
          role: m.role,
          at: m.at,
          text: sanitizeImportedText(m.text),
          ...(tools.length > 0 ? { tools } : {}),
        };
      })
      .filter((m) => m.text.length > 0 || (m.tools?.length ?? 0) > 0),
  }));
  return { provider: input.provider as Provider, sourceKey: input.sourceKey, sessions, scope };
}

export async function isPersonal(ctx: ImportCtx): Promise<boolean> {
  const matrix = (await ctx.call?.("spaces.matrix", {})) as { kind?: string } | undefined;
  return matrix?.kind === "personal";
}

export async function personal(ctx: ImportCtx): Promise<void> {
  if (!(await isPersonal(ctx)))
    raise(ctx, "validation.precondition_failed", "Open your Personal Space to import or read local history.");
}

async function isThere(ctx: ImportCtx, projectId: string): Promise<boolean> {
  try {
    await call(ctx, "projects.get", { projectId });
    return true;
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return false;
    throw e;
  }
}

export async function destination(
  ctx: ImportCtx,
  owner: string,
  targetSpaceId: string,
  scope: Scope,
  session: Pick<SourceSession, "repo">,
): Promise<{ destination: Destination; identityKey?: string; waitingName?: string }> {
  const repo = identity(session.repo);
  if (!repo) return { destination: { kind: "imported_sessions", scope, spaceId: targetSpaceId } };
  return projectFor(ctx, owner, targetSpaceId, scope, repo);
}

/** The project of a folder: the one this person's earlier chats made of it, else a new one. */
async function projectFor(
  ctx: ImportCtx,
  owner: string,
  targetSpaceId: string,
  scope: Scope,
  repo: Identity,
): Promise<{ destination: Destination; identityKey?: string; waitingName?: string }> {
  const bindings = ctx.db.all(
    "SELECT identityKey, projectId FROM import_project_binding WHERE spaceId = ? AND owner = ? AND destinationScope = ? ORDER BY createdAt, rowid",
    targetSpaceId,
    owner,
    scope,
  ) as Array<{ identityKey: string; projectId: string }>;
  const projectId = boundTo(repo, bindings);
  // a project in the trash takes nothing new: the chat comes in without one, and joins it at a later import if somebody brings the project back
  if (projectId)
    return (await isThere(ctx, projectId))
      ? { destination: { kind: "project", projectId, scope, spaceId: targetSpaceId }, identityKey: repo.key }
      : { destination: { kind: "imported_sessions", scope, spaceId: targetSpaceId } };
  const title = sanitizeImportedText(titleFor(repo, bindings)).slice(0, 120);
  let made: { projectId?: string } | undefined;
  try {
    made = (await call(
      ctx,
      "projects.create",
      { type: "project", title },
      { idempotencyKey: `sessions-project:${targetSpaceId}:${owner}:${scope}:${repo.key}` },
    )) as { projectId?: string } | undefined;
  } catch (e) {
    // no license code yet: projects wait for it, a person's own chats never do. A later import puts them in their project.
    if (codeOf(e) !== "permission.license_required") throw e;
    // the folder is kept with the chat (its key and the name its project will get), so it can be filed without reading the computer again
    return { destination: { kind: "imported_sessions", scope, spaceId: targetSpaceId }, identityKey: repo.key, waitingName: repo.title };
  }
  if (!made?.projectId) raise(ctx, "internal.unexpected", "The Project service did not create the imported project.");
  ctx.db.run(
    "INSERT OR IGNORE INTO import_project_binding (spaceId, owner, destinationScope, identityKey, projectId, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
    targetSpaceId,
    owner,
    scope,
    repo.key,
    made.projectId,
    ctx.now(),
  );
  return {
    destination: { kind: "project", projectId: made.projectId, scope, spaceId: targetSpaceId },
    identityKey: repo.key,
  };
}

/** An earlier import knew no project for this chat. Now that its folder says one, the chat joins it, and the live chat continued from it goes along unless its owner has put that somewhere. */
async function joinProject(
  ctx: ImportCtx,
  row: Record<string, unknown>,
  owner: string,
  scope: Scope,
  source: SourceSession,
): Promise<Record<string, unknown>> {
  if (row["destinationKind"] === "project") return row;
  const bound = await destination(ctx, owner, ctx.space, scope, source);
  if (bound.destination.kind !== "project") {
    if (bound.waitingName) ctx.db.run("UPDATE import_conversation SET identityKey = ?, waitingName = ? WHERE conversationId = ? AND destinationKind <> 'project'", bound.identityKey!, bound.waitingName, row["conversationId"]);
    return row;
  }
  return fileInto(ctx, row, bound.destination.projectId, bound.identityKey);
}

/** The chat joins the project, and the live chat continued from it goes along unless its owner has put that somewhere. */
export async function fileInto(ctx: ImportCtx, row: Record<string, unknown>, projectId: string, identityKey: string | undefined): Promise<Record<string, unknown>> {
  ctx.db.run(
    "UPDATE import_conversation SET projectId = ?, destinationKind = 'project', identityKey = ?, waitingName = NULL WHERE conversationId = ? AND destinationKind <> 'project' AND deletedAt IS NULL",
    projectId,
    identityKey ?? null,
    row["conversationId"],
  );
  if (row["continuedThreadId"]) {
    const threadId = String(row["continuedThreadId"]);
    try {
      const { thread } = await call<{ thread: { folderId?: string } }>(ctx, "threads.get", { threadId });
      if (!thread.folderId) await call(ctx, "projects.file_chat", { projectId, threadId });
    } catch (e) {
      // the live chat was deleted, or the project is archived and takes no live chat: only the old one joins
      if (!["validation.not_found", "validation.precondition_failed"].includes(codeOf(e))) throw e;
    }
  }
  return { ...row, projectId, destinationKind: "project" };
}

function putTools(ctx: ImportCtx, messageId: string, tools: SourceTool[] | undefined): void {
  (tools ?? []).forEach((t, ord) =>
    ctx.db.run(
      "INSERT OR IGNORE INTO import_message_tool (messageId, ord, toolId, name, summary, ok, output) VALUES (?, ?, ?, ?, ?, ?, ?)",
      messageId,
      ord,
      t.id,
      t.name,
      t.summary,
      t.ok === undefined ? null : t.ok ? 1 : 0,
      t.output ?? null,
    ),
  );
}

function appendMessages(
  ctx: ImportCtx,
  conversationId: string,
  sourceKey: string,
  provider: Provider,
  messages: SourceMessage[],
): number {
  let added = 0;
  for (const m of messages) {
    const prior = (
      ctx.db.all(
        "SELECT messageId, text FROM import_message WHERE conversationId = ? AND sourceMessageId = ?",
        conversationId,
        m.sourceMessageId,
      ) as Array<Record<string, unknown>>
    )[0];
    if (!prior) {
      const messageId = newId("ims", ctx.now());
      ctx.db.run(
        "INSERT OR IGNORE INTO import_message (messageId, conversationId, sourceKey, sourceMessageId, provider, role, text, at, immutable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
        messageId,
        conversationId,
        sourceKey,
        m.sourceMessageId,
        provider,
        m.role,
        m.text,
        m.at,
      );
      putTools(ctx, messageId, m.tools);
      added++;
    } else if (String(prior["text"]) === m.text) {
      // an earlier import took the words only: the tool calls of the same message are filled in once, never rewritten
      if (
        m.tools?.length &&
        ctx.db.all("SELECT 1 AS x FROM import_message_tool WHERE messageId = ?", prior["messageId"]).length === 0
      )
        putTools(ctx, String(prior["messageId"]), m.tools);
    } else if (String(prior["text"]) !== m.text) {
      ctx.db.run(
        "INSERT OR IGNORE INTO import_session_conflict (conflictId, conversationId, sourceMessageId, incomingText, detectedAt) VALUES (?, ?, ?, ?, ?)",
        newId("iscf", ctx.now()),
        conversationId,
        m.sourceMessageId,
        m.text,
        ctx.now(),
      );
    }
  }
  return added;
}

export async function sessionsImport(ctx: ImportCtx, raw: In): Promise<unknown> {
  ensure(ctx.db);
  // asked first: cleaning a large batch is work, and a Space that takes no chats does none of it
  await personal(ctx);
  const { provider, sourceKey, sessions, scope } = checked(ctx, raw);
  const owner = me(ctx);
  const target = { spaceId: ctx.space };
  ctx.db.run(
    "INSERT OR IGNORE INTO import_session_source (spaceId, owner, destinationScope, sourceKey, provider, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
    target.spaceId,
    owner,
    scope,
    sourceKey,
    provider,
    ctx.now(),
  );
  const out: Array<{ conversationId: string; provider: Provider; destination: Destination }> = [];
  let imported = 0,
    updated = 0;
  for (const source of sessions) {
    const existing = ctx.db.all(
      "SELECT conversationId, projectId, destinationKind, deletedAt, continuedThreadId FROM import_conversation WHERE spaceId = ? AND owner = ? AND destinationScope = ? AND sourceKey = ? AND sourceSessionId = ?",
      target.spaceId,
      owner,
      scope,
      sourceKey,
      source.sourceSessionId,
    ) as Array<Record<string, unknown>>;
    // the owner deleted this session in Vyre: a later import of the same source session leaves it gone
    if (existing[0]?.["deletedAt"] != null) continue;
    if (existing[0]) {
      const row = await joinProject(ctx, existing[0], owner, scope, source);
      const conversationId = String(row["conversationId"]);
      updated += appendMessages(ctx, conversationId, sourceKey, provider, source.messages);
      out.push({
        conversationId,
        provider,
        destination:
          row["destinationKind"] === "project"
            ? { kind: "project", projectId: String(row["projectId"]), scope, spaceId: target.spaceId }
            : { kind: "imported_sessions", scope, spaceId: target.spaceId },
      });
      continue;
    }
    const bound = await destination(ctx, owner, target.spaceId, scope, source);
    const conversationId = newId("isc", ctx.now());
    ctx.db.run(
      "INSERT OR IGNORE INTO import_conversation (conversationId, spaceId, sourceKey, sourceSessionId, provider, owner, destinationScope, projectId, destinationKind, identityKey, waitingName, title, startedAt, importedAt, immutable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      conversationId,
      target.spaceId,
      sourceKey,
      source.sourceSessionId,
      provider,
      owner,
      scope,
      bound.destination.kind === "project" ? bound.destination.projectId : null,
      bound.destination.kind,
      bound.identityKey ?? null,
      bound.waitingName ?? null,
      source.title ?? null,
      source.startedAt,
      ctx.now(),
    );
    // Project creation yields to another confirmed import. The unique source tuple
    // chooses one archive atomically; append to its winner instead of throwing.
    const winner = (
      ctx.db.all(
        "SELECT conversationId, projectId, destinationKind, deletedAt FROM import_conversation WHERE spaceId = ? AND owner = ? AND destinationScope = ? AND sourceKey = ? AND sourceSessionId = ?",
        target.spaceId,
        owner,
        scope,
        sourceKey,
        source.sourceSessionId,
      ) as Array<Record<string, unknown>>
    )[0]!;
    if (winner["deletedAt"] != null) continue;
    const winnerId = String(winner["conversationId"]);
    const added = appendMessages(ctx, winnerId, sourceKey, provider, source.messages);
    if (winnerId !== conversationId) {
      updated += added;
      out.push({
        conversationId: winnerId,
        provider,
        destination:
          winner["destinationKind"] === "project"
            ? { kind: "project", projectId: String(winner["projectId"]), scope, spaceId: target.spaceId }
            : { kind: "imported_sessions", scope, spaceId: target.spaceId },
      });
      continue;
    }
    ctx.emit(
      "sessions.imported",
      conversationId,
      clean({
        conversationId,
        provider,
        sourceKey,
        projectId: bound.destination.kind === "project" ? bound.destination.projectId : undefined,
        scope,
        spaceId: target.spaceId,
        messages: source.messages.length,
      }),
    );
    out.push({ conversationId, provider, destination: bound.destination });
    imported++;
  }
  return { imported, updated, sessions: out };
}

/** Puts the chats that came in while there was no license code into their projects, from what was kept of their folders. Safe to ask at any time: with still no code it changes nothing. */
export async function sessionsFileWaiting(ctx: ImportCtx): Promise<unknown> {
  ensure(ctx.db);
  if (!(await isPersonal(ctx))) return { filed: 0, waiting: 0 };
  const owner = me(ctx);
  const rows = ctx.db.all(
    "SELECT conversationId, destinationScope, identityKey, waitingName, destinationKind, continuedThreadId FROM import_conversation WHERE spaceId = ? AND owner = ? AND waitingName IS NOT NULL AND destinationKind <> 'project' AND deletedAt IS NULL ORDER BY startedAt, conversationId",
    ctx.space,
    owner,
  ) as Array<Record<string, unknown>>;
  let filed = 0;
  for (const row of rows) {
    const key = String(row["identityKey"]);
    const repo: Identity = { key, root: key.slice(key.indexOf("|") + 1), title: String(row["waitingName"]) };
    const bound = await projectFor(ctx, owner, ctx.space, row["destinationScope"] as Scope, repo);
    // still no code: the answer is the same for every one of them
    if (bound.waitingName) break;
    // its project is in the trash: it keeps waiting
    if (bound.destination.kind !== "project") continue;
    await fileInto(ctx, row, bound.destination.projectId, key);
    filed++;
  }
  return { filed, waiting: rows.length - filed };
}

export async function sessionsContinue(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  await personal(ctx);
  if (typeof input.destinationSpaceId !== "string" || input.destinationSpaceId === "")
    raise(ctx, "validation.bad_input", "Choose the destination Space that owns this imported conversation.");
  if (input.destinationScope !== "personal" || input.destinationSpaceId !== ctx.space)
    raise(ctx, "validation.not_found", "That imported conversation does not exist.");
  const row = (
    ctx.db.all(
      "SELECT conversationId, projectId, continuedThreadId, title, shownTitle FROM import_conversation WHERE conversationId = ? AND owner = ? AND spaceId = ? AND destinationScope = ? AND deletedAt IS NULL",
      input.conversationId,
      me(ctx),
      ctx.space,
      "personal",
    ) as Array<Record<string, unknown>>
  )[0];
  if (!row) raise(ctx, "validation.not_found", "That imported conversation does not exist.");
  const fileInProject = async (threadId: string): Promise<void> => {
    if (row["projectId"]) await call(ctx, "projects.file_chat", { projectId: String(row["projectId"]), threadId });
  };
  if (row["continuedThreadId"]) {
    const threadId = String(row["continuedThreadId"]);
    await fileInProject(threadId);
    return { threadId, linkedFrom: String(row["conversationId"]) };
  }
  if (typeof input.agentId !== "string" || !input.agentId.startsWith("agt_"))
    raise(ctx, "validation.bad_input", "Choose an agent to continue this session.");
  const history = ctx.db.all(
    "SELECT messageId, role, text FROM import_message WHERE conversationId = ? ORDER BY at, rowid",
    row["conversationId"],
  ) as Array<{ messageId: string; role: string; text: string }>;
  const toolLines = (id: string): string =>
    (
      ctx.db.all("SELECT name, summary, ok FROM import_message_tool WHERE messageId = ? ORDER BY ord", id) as Array<{
        name: string;
        summary: string;
        ok: number | null;
      }>
    )
      .map((t) => {
        const name = sanitizeImportedText(String(t.name ?? ""));
        const summary = sanitizeImportedText(String(t.summary ?? ""));
        return `[tool ${summary || name}${t.ok === 0 ? ", failed" : ""}]`;
      })
      .join("\n");
  const first = oldChatText(
    String(row["conversationId"]),
    history.map((m) => ({
      role: m.role,
      text: [sanitizeImportedText(m.text), m.role === "assistant" ? toolLines(m.messageId) : ""].filter((x) => x !== "").join("\n"),
    })),
    input.first ? String(input.first) : undefined,
  );
  const chat = (await call(
    ctx,
    "chat.start",
    clean({
      kind: "chat",
      agentIds: [input.agentId],
      title: startOf(titleOf(row), 200), // the longest name a chat can be given
      scopeType: "imported_session",
      scopeId: row["conversationId"],
      first,
    }),
    { idempotencyKey: `sessions-continue:${row["conversationId"]}` },
  )) as { thread?: { threadId?: string } } | undefined;
  const threadId = chat?.thread?.threadId;
  if (!threadId) raise(ctx, "internal.unexpected", "The Chat service did not start a live chat.");
  await fileInProject(threadId);
  ctx.db.run(
    "UPDATE import_conversation SET continuedThreadId = ? WHERE conversationId = ?",
    threadId,
    row["conversationId"],
  );
  ctx.emit("sessions.continued", String(row["conversationId"]), { conversationId: row["conversationId"], threadId });
  return { threadId, linkedFrom: String(row["conversationId"]) };
}

/** The name an old session goes by: the one its owner gave it in Vyre, else the one it came with; an older import may hold a key, so it is cleaned before it is shown. */
const titleOf = (row: Record<string, unknown>): string =>
  sanitizeImportedText(String(row["shownTitle"] ?? row["title"] ?? "Imported session"));

/** The sentence around the first word found in an old chat message, cut at a word edge. */
function oldSnippet(text: string, words: readonly string[]): string {
  // an older import may hold a key: clean the whole message before the sentence is cut from it, so no piece slips through at the edge
  const flat = sanitizeImportedText(text).replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  let at = -1;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = at <= 40 ? 0 : flat.indexOf(" ", at - 40) + 1 || at - 40;
  const cut = flat.slice(start, start + 180);
  return `${start > 0 ? "…" : ""}${cut}${start + 180 < flat.length ? "…" : ""}`;
}

/** The newest message of one old chat that holds the most of the words asked for. */
function matchOf(
  ctx: ImportCtx,
  conversationId: unknown,
  words: readonly string[],
): { snippet: string; messageId: string; messageAt: number } | undefined {
  if (words.length === 0) return undefined;
  const likes = words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
  const any = likes.map(() => "text LIKE ? ESCAPE '\\'").join(" OR ");
  const score = likes.map(() => "(CASE WHEN text LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)").join(" + ");
  const row = (
    ctx.db.all(
      `SELECT messageId, text, at FROM import_message WHERE conversationId = ? AND (${any}) ORDER BY (${score}) DESC, at DESC, rowid DESC LIMIT 1`,
      conversationId,
      ...likes,
      ...likes,
    ) as Array<Record<string, unknown>>
  )[0];
  if (!row) return undefined;
  return { snippet: oldSnippet(String(row["text"] ?? ""), words), messageId: String(row["messageId"]), messageAt: Number(row["at"]) };
}

/** One archive row as the owner sees it: the title they gave it in Vyre, else the source title; `archived` only when it is in their Archived list. */
function archiveRow(row: Record<string, unknown>, words: readonly string[] = [], ctx?: ImportCtx): Record<string, unknown> {
  const match = ctx ? matchOf(ctx, row["conversationId"], words) : undefined;
  return clean({
    conversationId: row.conversationId,
    provider: row.provider,
    sourceKey: row.sourceKey,
    sourceSessionId: row.sourceSessionId,
    title: titleOf(row),
    startedAt: row.startedAt,
    importedAt: row.importedAt,
    projectId: row.projectId ?? undefined,
    continuedThreadId: row.continuedThreadId ?? undefined,
    archived: row.archivedAt != null ? true : undefined,
    snippet: match?.snippet,
    messageId: match?.messageId,
    messageAt: match?.messageAt,
  });
}

const SAID =
  " AND (coalesce(c.shownTitle, c.title, '') LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM import_message m WHERE m.conversationId = c.conversationId AND m.text LIKE ? ESCAPE '\\'))";

export async function sessionsList(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  // local history lives in the Personal Space; anywhere else the archive is simply empty, said as such, so a screen that asks on open gets an answer and not a refusal
  if (!(await isPersonal(ctx))) return { sessions: [], personalOnly: true };
  const limit = Math.min(100, Math.max(1, Number(input.limit) || 50));
  const offset = Number(input.cursor ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) raise(ctx, "validation.bad_input", "That page cursor is not valid.");
  // with `q`, only the chats where every word stands in the name or in something said
  const words = String(input.q ?? "").split(/\s+/).filter(Boolean).slice(0, 8);
  const likes = words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
  const project = input.projectId ? [String(input.projectId)] : [];
  const rows = ctx.db.all(
    `SELECT * FROM import_conversation AS c WHERE spaceId = ? AND owner = ? AND destinationScope = ? AND deletedAt IS NULL${project.length ? " AND projectId = ?" : ""}${SAID.repeat(likes.length)} ORDER BY importedAt DESC, conversationId LIMIT ? OFFSET ?`,
    ctx.space,
    me(ctx),
    "personal",
    ...project,
    ...likes.flatMap((l) => [l, l]),
    limit + 1,
    offset,
  ) as Array<Record<string, unknown>>;
  const lower = words.map((w) => w.toLowerCase());
  return clean({
    sessions: rows.slice(0, limit).map((row) => archiveRow(row, lower, ctx)),
    next: rows.length > limit ? String(offset + limit) : undefined,
  });
}

/** How much of an old chat one page holds, as an agent gets it: under the 30,000 characters a tool result keeps whole (agent/src/tools/short-result.ts). */
const PAGE = 20_000;

/** The messages that end just before number `before` and fit one page, at least one; `before` in the answer is where the next page ends. */
function pageOf<T>(rows: T[], before: number, whole: (row: T) => unknown): { messages: unknown[]; before?: number } {
  const messages: unknown[] = [];
  let at = Math.min(before - 1, rows.length);
  for (let room = PAGE; at > 0; at--) {
    const m = whole(rows[at - 1]!);
    room -= JSON.stringify(m).length;
    if (room < 0 && messages.length > 0) break;
    messages.unshift(m);
  }
  return at > 0 ? { messages, before: at + 1 } : { messages };
}

export async function sessionsGet(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  await personal(ctx);
  const row = owned(ctx, input.conversationId);
  if (!row || row["deletedAt"] != null)
    raise(ctx, "validation.not_found", "That imported conversation does not exist.");
  const rows = ctx.db.all(
    "SELECT messageId, sourceMessageId, role, text, at FROM import_message WHERE conversationId = ? ORDER BY at, rowid",
    input.conversationId,
  ) as Array<Record<string, unknown>>;
  // An older import may have kept a key: every message is cleaned before it is shown. A page is for an agent, so it also leaves out what a tool printed.
  const paged = input.before !== undefined;
  const whole = (m: Record<string, unknown>): Record<string, unknown> => {
    const messageId = m["messageId"];
    m["text"] = sanitizeImportedText(String(m["text"]));
    const tools = (
      ctx.db.all(
        "SELECT toolId, name, summary, ok, output FROM import_message_tool WHERE messageId = ? ORDER BY ord",
        messageId,
      ) as Array<Record<string, unknown>>
    ).map((t) =>
      clean({
        id: t["toolId"],
        name: sanitizeImportedText(String(t["name"] ?? "")),
        summary: sanitizeImportedText(String(t["summary"] ?? "")),
        ok: t["ok"] === null ? undefined : t["ok"] === 1,
        output: paged ? undefined : typeof t["output"] === "string" ? sanitizeImportedText(t["output"]) : (t["output"] ?? undefined),
      }),
    );
    return tools.length > 0 ? { ...m, tools } : m;
  };
  const session = archiveRow(row);
  return paged ? { session, ...pageOf(rows, Number(input.before), whole) } : { session, messages: rows.map(whole) };
}

/** The signed-in owner's imported session in this Space, a deleted one's tombstone included; undefined when there is none. */
export function owned(ctx: ImportCtx, conversationId: unknown): Record<string, unknown> | undefined {
  return (
    ctx.db.all(
      "SELECT * FROM import_conversation WHERE conversationId = ? AND owner = ? AND spaceId = ? AND destinationScope = ?",
      conversationId,
      me(ctx),
      ctx.space,
      "personal",
    ) as Array<Record<string, unknown>>
  )[0];
}

/** The owner's session that is still in Vyre, or not_found. */
function present(ctx: ImportCtx, conversationId: unknown): Record<string, unknown> {
  const row = owned(ctx, conversationId);
  if (!row || row["deletedAt"] != null)
    raise(ctx, "validation.not_found", "That imported conversation does not exist.");
  return row;
}

/** A new title shown in Vyre. The copied transcript and the source title stay; giving it the source title back clears the owner's own. Asking for the title it has changes nothing. */
export async function sessionsRename(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  await personal(ctx);
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "";
  if (title === "" || title.length > 200)
    raise(ctx, "validation.bad_input", "Give the session a title of up to 200 characters.");
  const row = present(ctx, input.conversationId);
  const shown = title === row["title"] ? null : title;
  if ((row["shownTitle"] ?? null) !== shown) {
    ctx.db.run("UPDATE import_conversation SET shownTitle = ? WHERE conversationId = ?", shown, row["conversationId"]);
    ctx.emit("sessions.renamed", String(row["conversationId"]), { conversationId: row["conversationId"] });
  }
  return { session: archiveRow({ ...row, shownTitle: shown }) };
}

/** Into the owner's Archived list, or back out with `unarchive`. Asking for the state it is in changes nothing. */
export async function sessionsArchive(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  await personal(ctx);
  const row = present(ctx, input.conversationId);
  const archived = input.unarchive !== true;
  if ((row["archivedAt"] != null) !== archived) {
    ctx.db.run(
      "UPDATE import_conversation SET archivedAt = ? WHERE conversationId = ?",
      archived ? ctx.now() : null,
      row["conversationId"],
    );
    ctx.emit("sessions.archived", String(row["conversationId"]), { conversationId: row["conversationId"], archived });
  }
  return { archived };
}

/**
 * Remove the imported copy from Vyre: its messages, tool calls and conflicts go, and a tombstone keeps the source ids so a later import of the same session skips it. Nothing on the
 * person's computer is read or written, and a chat continued from it is a separate live chat that stays. A second delete answers the same.
 */
export async function sessionsDelete(ctx: ImportCtx, input: In): Promise<unknown> {
  // it can not be brought back, so an agent never does it: one fooled by a page could remove every old chat
  if (ctx.principal.kind === "agent")
    raise(ctx, "permission.role_lacks_permission", "Only a person removes a brought chat. Ask them to do it.");
  ensure(ctx.db);
  await personal(ctx);
  const row = owned(ctx, input.conversationId);
  if (!row) raise(ctx, "validation.not_found", "That imported conversation does not exist.");
  if (row["deletedAt"] != null) return { deleted: true };
  const id = String(row["conversationId"]);
  for (const m of ctx.db.all("SELECT messageId FROM import_message WHERE conversationId = ?", id) as Array<{
    messageId: string;
  }>)
    ctx.db.run("DELETE FROM import_message_tool WHERE messageId = ?", m.messageId);
  ctx.db.run("DELETE FROM import_message WHERE conversationId = ?", id);
  ctx.db.run("DELETE FROM import_session_conflict WHERE conversationId = ?", id);
  ctx.db.run("DELETE FROM import_learned WHERE spaceId = ? AND owner = ?", ctx.space, me(ctx));
  ctx.db.run("DELETE FROM import_settled WHERE conversationId = ?", id);
  ctx.db.run(
    "UPDATE import_conversation SET deletedAt = ?, title = NULL, shownTitle = NULL, archivedAt = NULL WHERE conversationId = ?",
    ctx.now(),
    id,
  );
  ctx.emit("sessions.deleted", id, { conversationId: id });
  return { deleted: true };
}
