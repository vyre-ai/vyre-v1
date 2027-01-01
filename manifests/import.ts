// import (lane L3): bring tables into record types from CSV, Excel, Airtable, Notion and Google Sheets (spec 2.9 Lifecycle, 2.10 last line).
// Flow: parse a source into a staged import (importId), suggest a mapping, preview, commit as a Run.
// Imports fire no automations unless the importer ticks run automations (default off). Rows are written through records.bulk_upsert.
// DECISION: parse capabilities are declared as reads: they stage a temporary import session that expires after 24 hours and change no durable data.
// DECISION: vault-held keys for Airtable and Notion are passed as Vault handles (id.handle), never as values.
import { defineManifest, ev, importSource, read, screen, t, write } from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut, runStarted } from "./_common.ts";

const importId = t.id("imp");
const fieldKey = t.str({ pattern: "^[a-z][a-z0-9_]*$", examples: ["email"] });
const sourceKind = t.enm("csv", "excel", "airtable", "notion", "google_sheets");
const sessionProvider = t.enm("codex", "claude_code", "cowork", "grok", "opencode", "pi", "hermes", "chatgpt", "claude_ai");
const importedTool = t.obj({
  id: t.str(),
  name: t.str(),
  summary: t.str({ description: "One line a person reads, such as Edit src/app.ts or Run npm test" }),
  ok: t.opt(t.bool()),
  output: t.opt(t.str({ description: "The start of what the tool returned, credentials removed" })),
});
const importedMessage = t.obj({
  sourceMessageId: t.str(),
  role: t.enm("user", "assistant"),
  text: t.str(),
  at: t.ts(),
  tools: t.opt(t.arr(importedTool)),
});
const archivedMessage = t.obj({
  messageId: t.str({ description: "The Vyre message id of this old message; sessions.list names the same id when a word matched here" }),
  sourceMessageId: t.str(),
  role: t.enm("user", "assistant"),
  text: t.str(),
  at: t.ts(),
  tools: t.opt(t.arr(importedTool)),
});
const importedSession = t.obj({
  sourceSessionId: t.str(),
  title: t.opt(t.str()),
  startedAt: t.ts(),
  repo: t.opt(t.obj({ remote: t.opt(t.str()), root: t.opt(t.str()) })),
  messages: t.arr(importedMessage),
});
const sessionDestination = t.obj({ kind: t.enm("personal") });
const importedConversation = t.obj({
  conversationId: t.id("isc"),
  provider: sessionProvider,
  destination: t.obj({
    kind: t.enm("project", "imported_sessions"),
    projectId: t.opt(id.project),
    scope: t.enm("personal"),
    spaceId: id.space,
  }),
});

const proposal = {
  name: t.str({ maxLength: 80 }),
  goals: t.arr(t.obj({ title: t.str({ maxLength: 140 }), done: t.str({ maxLength: 300 }) }), { maxItems: 8 }),
  tasks: t.arr(t.str({ maxLength: 200 }), { maxItems: 12 }),
  files: t.arr(t.str({ maxLength: 300 }), { maxItems: 15 }),
};
const oldWork = t.obj({
  name: t.str(),
  done: t.opt(t.str({ description: "What finished looks like" })),
  next: t.opt(t.str()),
  last: t.ts(),
  quiet: t.bool({ description: "Nothing was said in its chats for six days" }),
  chats: t.arr(t.obj({ conversationId: t.id("isc"), at: t.ts(), provider: sessionProvider, say: t.str() })),
});
const archiveSession = t.obj({
  conversationId: t.id("isc"),
  provider: sessionProvider,
  sourceKey: t.str(),
  sourceSessionId: t.str(),
  title: t.str({ description: "The title shown: the name the owner gave it in Vyre, else the source title" }),
  startedAt: t.ts(),
  importedAt: t.ts(),
  projectId: t.opt(id.project),
  continuedThreadId: t.opt(id.thread),
  archived: t.opt(t.bool()),
  snippet: t.opt(t.str({ description: "When `q` matched something said: the sentence around it" })),
  messageId: t.opt(t.str({ description: "When `q` matched something said: that message" })),
  messageAt: t.opt(t.ts({ description: "When `q` matched something said: when it was said" })),
});

const column = t.obj({
  name: t.str(),
  inferred: t.str({ description: "Field type key the column looks like", examples: ["email"] }),
  sample: t.arr(t.str()),
  distinct: t.int({ minimum: 0 }),
  empty: t.int({ minimum: 0 }),
});
const table = t.obj({ name: t.str(), rowCount: t.int({ minimum: 0 }), columns: t.arr(column) });
const parseOut = { importId, source: sourceKind, tables: t.arr(table), expiresAt: t.ts() };

const mapping = t.arr(
  t.obj({
    column: t.str(),
    field: fieldKey,
    transform: t.opt(t.str({ description: "Small expression over the cell value" })),
  }),
);

const importRow = t.obj({
  importId,
  source: sourceKind,
  type: id.recordType,
  state: t.enm("staged", "running", "done", "failed", "canceled"),
  runId: t.opt(id.run),
  by: t.str(),
  at: t.ts(),
  created: t.int(),
  updated: t.int(),
  skipped: t.int(),
  failed: t.int(),
  ranAutomations: t.bool(),
  errorsFileId: t.opt(id.file),
  // what a staged import would do, for the question asked before it: only for whoever staged it
  planned: t.opt(
    t.obj({
      previewToken: t.str(),
      file: t.opt(t.str()),
      adds: t.int(),
      changes: t.int(),
      leftOut: t.int(),
      hidden: t.int(),
      runAutomations: t.bool(),
      sample: t.arr(t.str(), { maxItems: 3 }),
      newFields: t.arr(t.str()),
    }),
  ),
  errors: t.opt(
    t.arr(
      t.obj({
        row: t.int({ description: "Row of the file, counting from 1 after the header" }),
        column: t.opt(t.str()),
        message: t.str(),
      }),
      {
        maxItems: 50,
        description:
          "The first rows that were not written, with the reason: a row that would not convert, one the importer may not change, a locked field. Only import.get lists them; failed counts all.",
      },
    ),
  ),
});

export default defineManifest({
  id: "import",
  title: "Import",
  owner: "L3",
  importSources: [
    importSource("csv", "CSV", ["text/csv", ".csv", ".tsv"], "import.parse_csv", "record_type"),
    importSource(
      "excel",
      "Excel",
      ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx", ".xls"],
      "import.parse_excel",
      "record_type",
    ),
    importSource("airtable", "Airtable", ["https://airtable.com/*", ".csv"], "import.parse_airtable", "record_type"),
    importSource("notion", "Notion", ["https://www.notion.so/*", ".zip", ".csv"], "import.parse_notion", "record_type"),
    importSource(
      "google_sheets",
      "Google Sheets",
      ["https://docs.google.com/spreadsheets/*"],
      "import.parse_google_sheets",
      "record_type",
    ),
  ],
  events: [
    ev("import.started", "An import Run began writing rows", {
      p: { importId, runId: id.run, type: id.recordType, source: sourceKind, rows: t.int() },
      subject: ["entity", "/importId"],
    }),
    ev("import.completed", "An import finished", {
      p: {
        importId,
        runId: id.run,
        type: id.recordType,
        source: sourceKind,
        created: t.int(),
        updated: t.int(),
        skipped: t.int(),
        failed: t.int(),
        ranAutomations: t.bool(),
      },
      subject: ["entity", "/importId"],
      trigger: { title: "An import finishes", fields: ["/type", "/source"] },
    }),
    ev("import.failed", "An import stopped on an error; rows already written stay and the Run can be undone", {
      p: { importId, runId: id.run, type: id.recordType, error: t.str() },
      subject: ["entity", "/importId"],
      notify: "run.failed",
    }),
    ev(
      "sessions.imported",
      "A local Codex or Claude Code session was copied into an immutable provenance-marked archive",
      {
        p: {
          conversationId: t.id("isc"),
          provider: sessionProvider,
          sourceKey: t.str(),
          projectId: t.opt(id.project),
          scope: t.enm("personal"),
          spaceId: id.space,
          messages: t.int(),
        },
        subject: ["entity", "/conversationId"],
      },
    ),
    ev("sessions.continued", "An imported archival session was continued in a separate live Vyre chat", {
      p: { conversationId: t.id("isc"), threadId: id.thread },
      subject: ["entity", "/conversationId"],
    }),
    ev("sessions.renamed", "An imported session was given a new title in Vyre; its copied transcript is unchanged", {
      p: { conversationId: t.id("isc") },
      subject: ["entity", "/conversationId"],
    }),
    ev("sessions.archived", "An imported session moved to the owner Archived list, or back out of it", {
      p: { conversationId: t.id("isc"), archived: t.bool() },
      subject: ["entity", "/conversationId"],
    }),
    ev(
      "sessions.deleted",
      "An imported session was removed from Vyre; the original local files and any chat continued from it stay",
      { p: { conversationId: t.id("isc") }, subject: ["entity", "/conversationId"] },
    ),
  ],
  capabilities: [
    read("import.parse_csv", "Stage a CSV or pasted CSV text and report its columns with inferred field types", {
      in: {
        fileId: t.opt(id.file),
        text: t.opt(t.str()),
        delimiter: t.opt(t.str({ maxLength: 1 })),
        hasHeader: t.opt(t.bool()),
      },
      out: parseOut,
      perm: "records.create",
      tool: "records",
      cli: "vyre import csv",
    }),
    read("import.parse_excel", "Stage the sheets of an Excel file and report their columns", {
      in: { fileId: id.file, sheets: t.opt(t.arr(t.str())) },
      out: parseOut,
      on: ["file", "/fileId"],
      perm: "records.create",
      tool: "records",
    }),
    read("import.parse_airtable", "Stage the tables of an Airtable base using a key held in the Vault", {
      in: {
        baseUrl: t.str({ examples: ["https://airtable.com/appXXXXXXXX"] }),
        key: id.handle,
        tables: t.opt(t.arr(t.str())),
      },
      out: parseOut,
      perm: "records.create",
      tool: "records",
      errors: ["provider.auth_failed", "provider.unavailable"],
    }),
    read("import.parse_notion", "Stage a Notion database or an export file using a key held in the Vault", {
      in: { url: t.opt(t.str()), exportFileId: t.opt(id.file), key: t.opt(id.handle) },
      out: parseOut,
      perm: "records.create",
      tool: "records",
      errors: ["provider.auth_failed", "provider.unavailable"],
    }),
    read("import.parse_google_sheets", "Stage the tabs of a Google Sheet the connected account can open", {
      in: { url: t.str(), connectionId: t.opt(id.connection), tabs: t.opt(t.arr(t.str())) },
      out: parseOut,
      perm: "records.create",
      tool: "records",
      errors: ["provider.auth_failed", "provider.unavailable"],
    }),
    read(
      "import.suggest_mapping",
      "Suggest which column feeds which field of a record type, with a confidence for each",
      {
        in: { importId, table: t.opt(t.str()), type: id.recordType },
        out: {
          mapping: t.arr(
            t.obj({ column: t.str(), field: t.opt(fieldKey), confidence: t.num({ minimum: 0, maximum: 1 }) }),
          ),
          unmapped: t.arr(t.str()),
          newFields: t.arr(t.obj({ column: t.str(), key: fieldKey, type: t.str() })),
        },
        on: ["record_type", "/type"],
        perm: "records.create",
        tool: "records",
      },
    ),
    read(
      "import.preview",
      "Preview an import: rows to create, update or skip, row errors, new fields, and a preview token",
      {
        in: {
          importId,
          table: t.opt(t.str()),
          type: id.recordType,
          mapping,
          createFields: t.opt(t.bool()),
          match: t.opt(t.arr(fieldKey, { description: "Fields that identify an existing record" })),
          onMatch: t.opt(t.enm("update", "skip", "create")),
          runAutomations: t.opt(t.bool()),
        },
        out: {
          previewToken: t.str(),
          creates: t.int(),
          updates: t.int(),
          skips: t.int(),
          refused: t.opt(
            t.int({
              description:
                "Rows that match a record the importer may not edit; the commit does not write them and counts them as failed",
            }),
          ),
          errors: t.arr(t.obj({ row: t.int(), column: t.opt(t.str()), message: t.str() }), { maxItems: 50 }),
          errorCount: t.int(),
          newFields: t.arr(t.obj({ key: fieldKey, type: t.str() })),
          samples: t.arr(t.rec()),
        },
        on: ["record_type", "/type"],
        perm: "records.create",
        tool: "records",
        cli: "vyre import preview",
      },
    ),
    write(
      "import.commit",
      "Write the previewed rows as an import Run; no automations fire unless runAutomations is true",
      {
        // anything that is not a person asks once, before anything is written; the yes is for the rows of this previewToken only
        gate: { act: "authority", scope: "data", when: "gate.by_actor(input)" },
        in: { importId, previewToken: t.str(), runAutomations: t.opt(t.bool()) },
        out: { ...runStarted, importId },
        perm: "records.create",
        idem: "key",
        run: { kind: "import", stoppable: true },
        audit: "always",
        emits: ["import.started", "import.completed", "import.failed", "schema.changed"],
        tool: "records",
        offline: "online",
        cli: "vyre import commit",
        errors: ["validation.precondition_failed", "validation.too_large"],
      },
    ),
    read("import.get", "Read one import: state, counts and the file of row errors", {
      in: { importId },
      out: { import: importRow },
      tool: "records",
    }),
    read("import.list", "History of imports", {
      in: { type: t.opt(id.recordType), ...pageIn },
      out: { imports: t.arr(importRow), ...pageOut },
      perm: "records.create",
      tool: "records",
    }),
    write("import.discard", "Drop a staged import before it is committed", {
      in: { importId },
      out: { discarded: t.bool() },
      perm: "records.create",
      tool: "records",
    }),
    read("import.template", "A CSV template for a record type: header row and one example row", {
      in: { type: id.recordType },
      out: { text: t.str(), fileId: t.opt(id.file) },
      on: ["record_type", "/type"],
      tool: "records",
    }),
    read(
      "sessions.list",
      "List the owner's private imported chats; any other Space gives an empty list and personalOnly true. `q` keeps chats with every word in the name or what was said, with that sentence; `projectId` those in that project",
      {
        in: { ...pageIn, q: t.opt(t.str()), projectId: t.opt(id.project) },
        out: { sessions: t.arr(archiveSession), next: t.opt(t.str()), personalOnly: t.opt(t.bool()) },
        perm: "chats.private",
        tool: "chats",
      },
    ),
    read("sessions.get", "Read an imported session the signed-in person owns, whole or a page", {
      in: {
        conversationId: t.id("isc"),
        before: t.opt(t.int({ minimum: 1, description: "A page: messages before this number" })),
      },
      out: {
        session: archiveSession,
        messages: t.arr(archivedMessage),
        before: t.opt(t.int({ description: "before for the next page; absent at the start" })),
      },
      perm: "chats.private",
      tool: "chats",
      errors: ["validation.not_found"],
    }),
    write(
      "sessions.import",
      "Copy previewed chats of other AI apps into immutable owner-private Vyre conversations: the visible words, and each tool call of a reply with a one-line summary and the start of its result (credentials removed)",
      {
        in: {
          provider: sessionProvider,
          sourceKey: t.str(),
          consent: t.obj({ previewedAt: t.ts(), confirmedAt: t.ts() }),
          destination: t.opt(sessionDestination),
          sessions: t.arr(importedSession, { minItems: 1 }),
        },
        out: { imported: t.int(), updated: t.int(), sessions: t.arr(importedConversation) },
        perm: "chats.private",
        idem: "key",
        audit: "always",
        emits: ["sessions.imported"],
        tool: "chats",
        errors: ["validation.precondition_failed", "validation.bad_input"],
      },
    ),
    write(
      "sessions.import_folder",
      "Bring the instructions and memory from the owner's computer in as pages, keys cut out: into the project of the repo, or without a repo private to the owner. A page changed in Vyre since stays",
      {
        in: {
          consent: t.obj({ previewedAt: t.ts(), confirmedAt: t.ts() }),
          repo: t.opt(t.obj({ remote: t.opt(t.str()), root: t.str({ minLength: 1 }) })),
          items: t.arr(
            t.obj({
              kind: t.enm("instructions", "memory"),
              name: t.str({ minLength: 1, maxLength: 300, description: "The name of the file" }),
              text: t.str({ maxLength: 524288 }),
            }),
            { minItems: 1, maxItems: 300 },
          ),
        },
        out: {
          projectId: t.opt(id.project),
          pages: t.arr(
            t.obj({
              title: t.str(),
              state: {
                ...t.enm("new", "updated", "same", "kept"),
                description: "kept: somebody changed or removed the page in Vyre, so it was left as it is",
              },
            }),
          ),
        },
        perm: "chats.private",
        idem: "natural",
        audit: "always",
        offline: "online",
        agent: false,
        errors: ["validation.precondition_failed", "validation.bad_input"],
      },
    ),
    write(
      "sessions.continue",
      "Go on with an imported session in a new Vyre chat; the original is never changed",
      {
        in: {
          conversationId: t.id("isc"),
          destinationSpaceId: id.space,
          destinationScope: t.enm("personal"),
          agentId: id.agent,
          first: t.opt(t.str()),
        },
        out: { threadId: id.thread, linkedFrom: t.id("isc") },
        perm: "chats.private",
        emits: ["sessions.continued"],
        tool: "chats",
        errors: ["validation.not_found", "validation.bad_input"],
      },
    ),
    write(
      "sessions.rename",
      "Give an imported session a new title in Vyre. Nothing else in it changes",
      {
        in: { conversationId: t.id("isc"), title: t.str({ minLength: 1, maxLength: 200 }) },
        out: { session: archiveSession },
        perm: "chats.private",
        idem: "natural",
        risk: "low",
        emits: ["sessions.renamed"],
        tool: "chats",
        offline: "online",
        errors: ["validation.not_found", "validation.bad_input"],
      },
    ),
    write("sessions.archive", "Move an imported session to the owner Archived list, or back out of it with unarchive", {
      in: { conversationId: t.id("isc"), unarchive: t.opt(t.bool()) },
      out: { archived: t.bool() },
      perm: "chats.private",
      idem: "natural",
      risk: "low",
      emits: ["sessions.archived"],
      tool: "chats",
      offline: "online",
      errors: ["validation.not_found", "validation.bad_input"],
    }),
    write(
      "sessions.delete",
      "Remove an imported session from Vyre: its copied transcript is dropped and a later import of the same source session skips it. The original Claude Code or Codex files on the computer are never touched, and a chat continued from it stays and keeps working",
      {
        in: { conversationId: t.id("isc") },
        out: { deleted: t.bool() },
        perm: "chats.private",
        idem: "natural",
        risk: "medium",
        audit: "always",
        emits: ["sessions.deleted"],
        offline: "online",
        agent: false,
        errors: ["validation.not_found", "validation.bad_input"],
      },
    ),
    write(
      "sessions.learn",
      "What the owner's own AI account understood from the first words of their newest imported chats: what they do, and three or four pieces of work with their chats. Read once and kept until the chats change; dates and counts are Vyre's own",
      {
        in: {},
        out: {
          about: t.arr(t.str({ description: "A sentence about the owner; the part they may want to correct stands in {braces}" })),
          work: t.arr(oldWork),
          offer: t.opt(t.obj({ work: t.str(), next: t.str() }, { description: "Quiet work with a clear next step" })),
          read: t.int({ description: "How many chats the AI was shown the first words of" }),
          total: t.int(),
        },
        perm: "chats.private",
        idem: "none",
        risk: "low",
        offline: "online",
        agent: false,
        errors: ["validation.precondition_failed", "provider.unavailable"],
      },
    ),
    read(
      "sessions.old_work",
      "The pieces of work that sessions.learn found in the owner's imported chats, without those they settled. It only repeats what is kept and never asks an AI; outside the Personal Space it is empty",
      { in: {}, out: { work: t.arr(oldWork) }, perm: "chats.private", agent: false },
    ),
    write("sessions.file_waiting", "Put the chats that came in while there was no license code into their projects. With still no code, nothing changes", {
      in: {},
      out: { filed: t.int({ minimum: 0 }), waiting: t.int({ minimum: 0 }) },
      perm: "chats.private",
      idem: "natural",
      risk: "low",
      offline: "online",
      agent: false,
      errors: ["validation.precondition_failed"],
    }),
    write(
      "sessions.propose_project",
      "The owner's own AI reads one brought chat and proposes a project: a name, goals in order, open tasks and files. Nothing is made",
      {
        in: { conversationId: t.id("isc") },
        out: { ...proposal, made: t.opt(id.project) },
        perm: "chats.private",
        idem: "none",
        risk: "low",
        offline: "online",
        agent: false,
        errors: ["validation.not_found", "validation.precondition_failed", "provider.unavailable"],
      },
    ),
    write(
      "sessions.make_project",
      "Make the proposed project from a brought chat: open to its owner only, the chat filed in it as its history, the goals as drafts led by the chosen agent",
      {
        in: { conversationId: t.id("isc"), agentId: id.agent, ...proposal },
        out: { projectId: id.project, recordId: id.record, goalIds: t.arr(id.goal) },
        perm: "chats.private",
        idem: "key",
        risk: "low",
        offline: "online",
        agent: false,
        errors: ["validation.not_found", "validation.precondition_failed"],
      },
    ),
    write("sessions.settle_work", "Leave these imported chats out of the owner's old work: they made a project of it, or do not want to see it", {
      in: { conversationIds: t.arr(t.id("isc"), { minItems: 1, maxItems: 80 }) },
      out: { settled: t.bool() },
      perm: "chats.private",
      idem: "natural",
      risk: "low",
      offline: "online",
      agent: false,
      errors: ["validation.not_found", "validation.precondition_failed"],
    }),
  ],
  screens: [
    screen("records.import", "records", "ui:ImportWizard", {
      q: { history: ["import.list", { type: "/state/type" }] },
      a: {
        parseCsv: ["import.parse_csv", { fileId: "/draft/fileId", text: "/draft/text" }],
        parseExcel: ["import.parse_excel", { fileId: "/draft/fileId" }],
        parseAirtable: ["import.parse_airtable", { baseUrl: "/draft/url", key: "/draft/key" }],
        parseNotion: ["import.parse_notion", { url: "/draft/url", key: "/draft/key" }],
        parseSheets: ["import.parse_google_sheets", { url: "/draft/url", connectionId: "/draft/connectionId" }],
        suggest: ["import.suggest_mapping", { importId: "/state/importId", type: "/state/type" }],
        preview: [
          "import.preview",
          {
            importId: "/state/importId",
            type: "/state/type",
            mapping: "/draft/mapping",
            match: "/draft/match",
            runAutomations: "/draft/runAutomations",
          },
        ],
        commit: [
          "import.commit",
          { importId: "/state/importId", previewToken: "/state/previewToken", runAutomations: "/draft/runAutomations" },
          "Import these rows?",
        ],
        discard: ["import.discard", { importId: "/state/importId" }],
      },
      needs: ["records.create"],
      empty: "No imports yet",
      primary: "Import data",
    }),
  ],
});
