// memory (lane L2): layers, bi-temporal facts, capture, promotion, pointer lookup and the graph.
// Sources: ARCHITECTURE-V1.md 6.10 and 7.5 (memory graph); spec 2.15, 4.15, 3.5 (Knowledge: Memory, Graph).
// Notes are Markdown files owned by Files; facts are rows here. Engines' own memory is off: one memory.
// DECISION: layer access is decided inside the handler by authorize on the layer folder resource (People/<person>/memory/<agent>/ for the
//   person layer, Agents/<agent>/memory/ for the agent layer, project and Space folders for the others); capabilities that take a
//   layer are therefore bound to the Space resource, not to one pointer.
// DECISION: the spec names "low-risk fact kinds" without listing them; the setting memory.auto_merge_kinds defaults to preferences only.
// DECISION: memory_saved block actions are limited to Propose for team; correcting or removing needs a fact id array, which a block cannot pass.
// NOT EXPRESSIBLE: person-layer rows are sealed per row under the person's own key (enc=2; owner ruling 3 Nov 2026, modules/memory/personal.ts) while the same entity also holds shared layers;
//   EntityDef e2e is per entity, so it stays 'none'.
import {
  block,
  create,
  defineManifest,
  entity,
  ev,
  read,
  screen,
  setting,
  t,
  write,
} from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut, versionRow } from "./_common.ts";
import { heartCapabilities, lessonFrom } from "./_memory-hearts.ts";

const layer = t.enm("person", "agent", "project", "space");
const factStatus = t.enm("proposed", "current", "closed", "removed");
const sourceKind = t.enm("chat", "channel", "task", "record", "run", "journey", "manual");
const lessonHow = t.enm("edit", "refuse", "reverse", "rewrite");
const factExtras = {
  kind: t.opt(
    t.str({
      description: "What sort of fact it is: preference, profile, decision, deadline, relationship, note or lesson",
    }),
  ),
  lesson: t.opt(
    t.obj(
      {
        how: t.opt(lessonFrom),
        used: t.int({ minimum: 0, description: "How many of the agent's answers used it" }),
        scope: t.enm("you", "proposed", "space"),
        sent: t.opt(t.bool()),
      },
      {
        description:
          "Only on a lesson: how the person corrected the agent, how often it was used, and who may read it (only the person; waiting for a person to accept sharing it; kept for the Space)",
      },
    ),
  ),
  subject: t.opt(
    t.obj({ pageId: t.str(), title: t.str(), kind: t.str() }, { description: "The page this fact is about" }),
  ),
  sourceTitle: t.opt(
    t.str({ description: "Title of the chat, run or record the fact came from, when the reader may open it" }),
  ),
  by: t.opt(t.str({ description: "Id of who wrote it: a person, an agent or upkeep" })),
  byKind: t.opt(t.enm("person", "agent", "upkeep", "system")),
  versions: t.opt(t.int({ minimum: 1, description: "How many versions the fact has had, this one included" })),
};
const factFields = {
  factId: id.fact,
  layer,
  ownerRef: t.str({ description: "Person, agent, project or Space the fact belongs to", examples: ["agt_a1b2c3"] }),
  agentId: t.opt(id.agent),
  noteId: t.opt(id.note),
  text: t.str(),
  validFrom: t.ts(),
  validTo: t.opt(t.ts()),
  learnedAt: t.ts(),
  closedAt: t.opt(t.ts()),
  sourceKind,
  sourceRef: t.str(),
  sourceLink: t.opt(t.str({ description: "Link to the exact chat, task or record" })),
  status: factStatus,
  lowRisk: t.opt(t.bool()),
  trashedAt: t.opt(t.ts()),
  trashReason: t.opt(t.str({ description: "Why the fact is in Trash, for example removed, duplicate, undone" })),
  archivedAt: t.opt(t.ts()),
  ...factExtras,
};
const factRow = t.obj(factFields);
const learnedRow = t.obj({
  fact: factRow,
  at: t.ts(),
  actor: t.str({ description: "Who learned it: the agent or person id, or upkeep" }),
  actorKind: t.enm("person", "agent", "upkeep", "system"),
  sourceKind,
  sourceRef: t.str(),
  sourceLink: t.opt(t.str()),
  from: t.opt(t.str({ description: "The person the fact came from" })),
  undone: t.bool(),
  what: t.enm("learned", "merged", "flagged"),
  note: t.opt(t.str({ description: "For an upkeep line: what it did, in words" })),
  mergedInto: t.opt(id.fact),
  questionId: t.opt(t.str()),
});
const meaningInfo = t.obj(
  {
    state: t.enm("on", "loading", "not_set_up", "degraded", "off"),
    model: t.opt(t.str()),
    hint: t.opt(t.str({ description: "Why search is keyword-only right now, in plain words" })),
  },
  {
    description:
      "How meaning search ran for this question. Anything but on means keyword search answered; not_set_up is healthy.",
  },
);
const pageKind = t.enm("person", "client", "project", "agent", "record", "topic", "decision", "site");
const pageRow = t.obj({
  pageId: t.str(),
  title: t.str(),
  kind: pageKind,
  layer,
  ownerRef: t.str(),
  agentId: t.opt(id.agent),
  projectId: t.opt(id.project),
  subjectRef: t.opt(t.str({ description: "The record or person this page stands for" })),
  version: t.int({ minimum: 1 }),
  createdAt: t.ts(),
  updatedAt: t.ts(),
  trashedAt: t.opt(t.ts()),
  archivedAt: t.opt(t.ts()),
  subtitle: t.opt(t.str({ description: "The line under the title, for example Client" })),
  blurb: t.opt(t.str({ description: "A short description; the first line of the Notes when nobody wrote one" })),
  visibleTo: t.opt(t.str({ description: "Who can see the page, in words" })),
});
const pageLink = t.obj({ label: t.str(), title: t.str(), pageId: t.opt(t.str()), evidence: t.str() });
const backlink = t.obj({
  kind: t.enm("page", "chat", "run", "record"),
  ref: t.str(),
  title: t.str(),
  quote: t.str(),
  link: t.opt(t.str()),
  at: t.ts(),
  label: t.opt(t.str()),
});
const upkeepRun = t.obj({
  runId: t.str(),
  startedAt: t.ts(),
  finishedAt: t.opt(t.ts()),
  modelUsed: t.bool(),
  merged: t.int(),
  flagged: t.int(),
  stale: t.int(),
  created: t.int(),
  corrected: t.int(),
  deleted: t.int(),
  tidied: t.int(),
  tokensIn: t.int(),
  tokensOut: t.int(),
  costMicros: t.int(),
  stopped: t.opt(t.enm("cap", "no_key")),
});
const upkeepNight = t.obj({
  day: t.str({ description: "The night, as a UTC date" }),
  runs: t.int(),
  costMicros: t.int(),
  tokensIn: t.int(),
  tokensOut: t.int(),
});
const questionRow = t.obj({
  questionId: t.str(),
  kind: t.enm("contradiction", "stale"),
  status: t.enm("open", "resolved"),
  createdAt: t.ts(),
  layer,
  facts: t.arr(factRow),
  resolution: t.opt(t.str()),
});
const trailRow = t.obj({
  id: t.str(),
  at: t.ts(),
  action: t.enm(
    "create",
    "edit",
    "merge",
    "delete",
    "restore",
    "archive",
    "erase",
    "learn",
    "undo",
    "accept",
    "reject",
    "promote",
    "flag",
    "resolve",
  ),
  actor: t.str(),
  actorKind: t.enm("person", "agent", "upkeep", "system"),
  actingFor: t.opt(t.str()),
  factId: t.opt(id.fact),
  pageId: t.opt(t.str()),
  layer: t.opt(layer),
  source: t.opt(t.str()),
  reason: t.opt(t.str()),
  runId: t.opt(t.str()),
  detail: t.opt(t.rec(t.any())),
});
const noteRow = t.obj({
  noteId: id.note,
  path: t.str({ examples: ["Agents/Intake/memory/notes/clients.md"] }),
  title: t.str(),
  layer,
  agentId: t.opt(id.agent),
  updatedAt: t.ts(),
});
// the hit's own kind (what was found) comes after the fact's extras, whose kind is what sort of fact it is
const unconfirmed = t.opt(
  t.str({ description: "Set when this came from a mail, a page or a guest and the person never confirmed it: ask them before you act on it" }),
);
const hit = t.obj({
  unconfirmed,
  ...factExtras,
  kind: t.enm("note", "fact", "page"),
  noteId: t.opt(id.note),
  factId: t.opt(id.fact),
  pageId: t.opt(t.str()),
  title: t.str(),
  text: t.str(),
  path: t.opt(t.str()),
  trueSince: t.opt(t.ts()),
  layer,
  sourceLink: t.opt(t.str()),
  score: t.num(),
});
const quoteRow = t.obj({
  ref: t.str({
    description: "Source id of the line: a message id, or <thread>#<index> for a transcript row",
    examples: ["msg_a1b2c3"],
  }),
  source: t.enm("message", "step"),
  text: t.str({ description: "The stored words, exactly as written" }),
  truncated: t.opt(t.bool()),
  author: t.obj({ kind: t.enm("person", "agent", "actor", "service"), id: t.str(), name: t.opt(t.str()) }),
  role: t.str(),
  at: t.ts(),
  threadId: id.thread,
  threadTitle: t.opt(t.str()),
  link: t.str({
    description: "Opens the chat scrolled to this line, highlighted",
    examples: ["vyre://thread/thr_a1b2c3?m=msg_a1b2c3"],
  }),
  score: t.num(),
});
const keyChoice = t.obj({
  ref: t.str({ description: "Vault handle", examples: ["#Team_Anthropic_Key"] }),
  title: t.str(),
  provider: t.str(),
  kind: t.enm("subscription", "api_key", "local_model"),
  mine: t.bool(),
  state: t.str(),
});
const keyPicker = t.obj({ accountRef: t.nullable(t.str()), choices: t.arr(keyChoice) });
const node = t.obj({
  nodeId: t.str(),
  kind: t.enm("note", "person", "client", "project", "site", "decision", "record", "chat", "agent", "topic"),
  title: t.str(),
  pageId: t.opt(t.str({ description: "For a page node: the page to open" })),
  layer: t.opt(layer),
  cluster: t.opt(t.str({ description: "Cluster named after its hub" })),
  x: t.opt(t.num()),
  y: t.opt(t.num()),
  link: t.opt(t.str()),
});
const edge = t.obj({
  from: t.str(),
  to: t.str(),
  kind: t.enm("link", "relation", "came_from", "mention"),
  label: t.opt(t.str({ description: 'What the link says, written before it as "works with:: [[Page]]"' })),
  evidence: t.opt(
    t.str({
      description: "The line the link was written in, or the quote from the chat or record that names the page",
    }),
  ),
  at: t.opt(t.ts()),
  source: t.opt(
    t.obj({
      title: t.str(),
      kind: t.str(),
      link: t.opt(
        t.str({ description: "Where the evidence is: a page, or vyre://thread/<id>?m=<message> for a chat" }),
      ),
    }),
  ),
});
const graphScope = t.enm("agent", "space");
const graphIn = {
  scope: graphScope,
  agentId: t.opt(id.agent),
  asOf: t.opt(t.ts()),
  kinds: t.opt(t.arr(t.str({ description: "Node types to show" }))),
  layers: t.opt(t.arr(layer)),
  focus: t.opt(t.str({ description: "A node id: draw only it and the nodes near it" })),
  hops: t.opt(t.int({ minimum: 1, maximum: 6, description: "How far from the focus, two by default" })),
};
const graphOut = {
  nodes: t.arr(node),
  edges: t.arr(edge),
  clusters: t.arr(t.obj({ name: t.str(), hub: t.str(), size: t.int() })),
};
const profilePlace = t.enm("public", "private");
const profileFact = t.obj({
  ...factFields,
  place: profilePlace,
  suggested: t.opt(t.bool()),
  unconfirmed,
  lineLink: t.opt(
    t.str({ description: "The chat line it was learned from", examples: ["vyre://thread/thr_a1b2c3?m=msg_a1b2c3"] }),
  ),
});
const profileBasic = t.obj({
  key: t.str({ description: "The Profile setting it comes from", examples: ["profile.timezone"] }),
  label: t.str(),
  value: t.str(),
});
const profilePerson = t.obj({
  personId: t.str(),
  self: t.bool(),
  basics: t.arr(t.str()),
  public: t.arr(t.str({ description: "One fact a line, with its id" })),
  private: t.arr(t.str()),
});
const factT = { factId: id.fact };
/** Why the asker's own memory is missing from an answer: it is sealed under their own key and this server does not hold the key now (owner ruling 3 Nov 2026). */
const locked = t.opt(
  t.str({
    description:
      "Set when your private memory is sealed under your own key and this server does not hold it right now, so nothing personal came back; the reason in plain words",
  }),
);
const promotionId = t.id("prm");

export default defineManifest({
  id: "memory",
  title: "Memory",
  owner: "L2",
  entities: [
    entity(
      "fact",
      "memory_fact",
      "fct_",
      {
        layer: "choice",
        ownerRef: "text",
        noteId: "text",
        text: "text",
        validFrom: "datetime",
        validTo: "datetime",
        learnedAt: "datetime",
        closedAt: "datetime",
        sourceKind: "choice",
        sourceRef: "text",
        status: "status",
      },
      "folder",
      { fts: ["text"], sync: { window: { recentCount: 2000 }, protectedFields: ["status"] } },
    ),
  ],
  capabilities: [
    // ---- erase and purge (P-CC_39)
    write("memory.notes.erase", "Erase one memory note for good, with its graph node and links (governance erase)", {
      level: "manage",
      perm: "policy.manage",
      idem: "key",
      in: { noteId: id.note },
      out: { erased: t.bool() },
      emits: ["note.erased"],
      audit: "always",
      risk: "high",
      errors: ["permission.on_hold"],
    }),
    // ---- read tools
    read(
      "memory.search",
      "Search notes and current facts the asker may read; BM25, vectors and recency; snippets carry the source link",
      {
        in: {
          q: t.str(),
          layers: t.opt(t.arr(layer)),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          mode: t.opt(t.enm("keyword", "semantic", "hybrid")),
          limit: t.opt(t.int({ minimum: 1, maximum: 50 })),
        },
        out: { hits: t.arr(hit), tookMs: t.int(), meaning: t.opt(meaningInfo), locked },
        label: "filter",
        tool: "memory",
        mcpName: "memory_search",
        agent: { planMode: "allowed" },
        cli: "vyre memory search",
      },
    ),
    read(
      "memory.quote",
      "Exact words of a chat message or run step, word for word, with author, time and a link that opens the chat at that line; only chats, channels and runs the asker could open themselves",
      {
        in: {
          q: t.opt(t.str()),
          ref: t.opt(t.str({ description: "A source id from a recalled quote: returns that line in full" })),
          threadId: t.opt(id.thread),
          excludeThreadId: t.opt(id.thread),
          limit: t.opt(t.int({ minimum: 1, maximum: 20 })),
          minCoverage: t.opt(t.num({ minimum: 0, maximum: 1 })),
        },
        out: { quotes: t.arr(quoteRow) },
        label: "filter",
        tool: "memory",
        mcpName: "memory_quote",
        agent: { planMode: "allowed" },
        cli: "vyre memory quote",
        rate: { n: 120, perSeconds: 60, scope: "principal" },
      },
    ),
    read(
      "memory.place.list",
      "Knows tab: what Vyre remembers in one place, each with kind, state, who said it, the message and words; with linked places (scope linked) and Space markers (scope space) the caller may open. canEdit says whether Edit and Remove show",
      {
        in: {
          placeKind: t.enm("chat", "channel", "project", "task", "goal", "record"),
          placeId: t.str(),
          history: t.opt(t.bool({ description: "Include replaced and removed ones" })),
        },
        out: { facts: t.arr(t.json()) },
        label: "filter",
        tool: "memory",
        mcpName: "memory_place_list",
        agent: { planMode: "allowed" },
        errors: ["validation.bad_input"],
      },
    ),
    write(
      "memory.place.archive",
      "A place was archived or deleted: its memory is archived (restorable by an admin) or deleted with it. Whoever may edit the place's memory, or an admin",
      {
        in: {
          placeKind: t.enm("chat", "channel", "project", "task", "goal", "record"),
          placeId: t.str(),
          action: t.enm("archive", "delete"),
        },
        out: { facts: t.int({ minimum: 0 }) },
        emits: ["memory.removed"],
        tool: "memory",
        offline: "online",
        errors: ["validation.bad_input", "permission.on_hold"],
      },
    ),
    write(
      "memory.source_removed",
      "A message was deleted: what memory derived from it is dropped, and a statement it replaced holds again",
      {
        in: { threadId: id.thread, messageId: id.message },
        out: { dropped: t.int({ minimum: 0 }) },
        emits: ["memory.removed"],
        tool: "memory",
        offline: "online",
        idem: "natural",
        risk: "low",
      },
    ),
    read(
      "memory.keys.get",
      "The account that pays for memory upkeep: yours for personal memory, and for an admin the Space's with the accounts it can be picked from and the keys picked for projects",
      {
        in: {},
        out: { personal: keyPicker, admin: t.bool(), space: t.opt(keyPicker), projectKeys: t.opt(t.rec(t.str())) },
        label: "check",
        tool: "memory",
      },
    ),
    read(
      "memory.key.resolve",
      "The account that pays for one scope's upkeep and where the choice came from (agent, project, Space or person); no key means rule-based upkeep",
      {
        in: { layer: layer, ownerRef: t.str(), agentId: t.opt(id.agent), projectId: t.opt(id.project) },
        out: {
          reason: t.opt(t.enm("no_key", "key_unavailable")),
          key: t.opt(
            t.obj({
              accountRef: t.str(),
              provider: t.opt(t.str()),
              kind: t.opt(t.str()),
              source: t.enm("agent", "project", "space", "person"),
              model: t.opt(t.str()),
            }),
          ),
        },
        label: "check",
      },
    ),
    read(
      "memory.used",
      'What recall put in front of the agent for one message: the facts and the exact quotes, each read again now under your access (a fact since deleted, or a chat closed to you, is not shown); for the "Used N memories" line and "Show what the agent knew here"',
      {
        in: { threadId: id.thread, messageId: id.message },
        out: {
          messageId: id.message,
          at: t.opt(t.ts()),
          facts: t.arr(
            t.obj({
              ...factFields,
              agentId: t.opt(id.agent),
              sourceTitle: t.opt(
                t.str({ description: "The chat the fact came from, by its title, when the reader may open it" }),
              ),
            }),
          ),
          quotes: t.arr(quoteRow),
        },
        label: "filter",
        tool: "memory",
        agent: { planMode: "allowed" },
      },
    ),
    read("memory.read_note", "Read one memory note as Markdown", {
      in: { noteId: id.note },
      out: { note: noteRow, markdown: t.str() },
      on: ["note", "/noteId"],
      label: "check",
      tool: "memory",
      mcpName: "read_note",
      agent: { planMode: "allowed" },
    }),
    read(
      "memory.facts_as_of",
      'Facts that were true on a date (valid_from and valid_to), for "what did it believe on 3 March"',
      {
        in: { date: t.ts(), agentId: t.opt(id.agent), layer: t.opt(layer), q: t.opt(t.str()), ...pageIn },
        out: { facts: t.arr(factRow), ...pageOut, locked },
        label: "filter",
        tool: "memory",
        mcpName: "facts_as_of",
        agent: { planMode: "allowed" },
      },
    ),
    read(
      "memory.facts.list",
      'List facts by layer, agent, status or "From you"; proposed ones wait here for a yes',
      {
        in: {
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          status: t.opt(t.arr(factStatus)),
          fromMe: t.opt(t.bool()),
          q: t.opt(t.str()),
          kind: t.opt(t.str({ description: "For example lesson" })),
          // leaves out what was learned from a place that somebody in the company may not open
          forEveryone: t.opt(t.bool()),
          ...pageIn,
        },
        out: { facts: t.arr(factRow), ...pageOut, locked },
        label: "filter",
        tool: "memory",
      },
    ),
    read("memory.fact.get", "Read one fact with its history of closed versions", {
      in: factT,
      out: { fact: factRow, history: t.arr(factRow) },
      label: "check",
      tool: "memory",
      errors: ["validation.not_found"],
    }),
    read("memory.notes.list", "List memory notes of an agent, project or the Space, including proposed/ and recipes/", {
      in: {
        agentId: t.opt(id.agent),
        projectId: t.opt(id.project),
        layer: t.opt(layer),
        area: t.opt(t.enm("notes", "proposed", "recipes", "journal")),
        ...pageIn,
      },
      out: { notes: t.arr(noteRow), ...pageOut },
      label: "filter",
      tool: "memory",
    }),
    read("memory.layers.list", "Layers the caller may read for an agent (personal layers are private to their owner)", {
      in: { agentId: t.opt(id.agent), projectId: t.opt(id.project) },
      out: {
        layers: t.arr(t.obj({ layer, title: t.str(), readable: t.bool(), writable: t.bool(), private: t.bool() })),
      },
      tool: "memory",
    }),
    read(
      "memory.counts",
      "Counts for the agent strip: current facts, proposed facts, facts from the caller and facts merged on their own",
      {
        in: { agentId: id.agent },
        out: {
          current: t.int(),
          proposed: t.int(),
          fromMe: t.int(),
          autoMerged: t.int({
            minimum: 0,
            description:
              "Current facts that merged on their own because their kind is low risk, so no person accepted them",
          }),
        },
        tool: "memory",
      },
    ),
    read(
      "memory.map.get",
      "The MAP.md block of an agent as the nightly job last wrote it (agent layer only, never personal memory); absent before the first night",
      {
        in: { agentId: id.agent },
        out: { map: t.opt(t.obj({ body: t.str(), lines: t.int({ minimum: 0 }), updatedAt: t.ts() })) },
        label: "check",
        tool: "memory",
        errors: ["permission.no_grant"],
      },
    ),
    read(
      "memory.pointer",
      "Pointer block for a message: up to about 5 lines from a local lookup, no model call, deduplicated against the thread",
      {
        in: {
          threadId: id.thread,
          agentId: id.agent,
          text: t.str(),
          sinceIdx: t.opt(t.int()),
          again: t.opt(t.bool({ description: "What this agent was told before in this chat may be gone from it (a failed try, a new start): give it again" })),
        },
        out: {
          lines: t.arr(
            t.obj({
              title: t.str(),
              fact: t.opt(t.str()),
              trueSince: t.opt(t.ts()),
              path: t.str(),
              sourceLink: t.opt(t.str({ description: "Link to the exact chat, task or record the fact came from" })),
              ref: t.opt(t.str({ description: "The fact id, for memory_forget" })),
            }),
          ),
          tokens: t.int(),
          skipped: t.opt(t.enm("short_ack", "mid_tool_loop", "no_match", "duplicate")),
          locked,
        },
        errors: ["validation.not_found"],
        label: "filter",
      },
    ),
    // ---- write: facts
    create(
      "memory.propose_fact",
      "Propose a fact for the asker layer of the agent memory, with its source; low-risk kinds merge on their own",
      {
        in: {
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          text: t.str(),
          validFrom: t.opt(t.ts()),
          sourceKind,
          sourceRef: t.str(),
          threadId: t.opt(id.thread),
          kind: t.opt(t.str({ description: "Fact kind, for example preference", examples: ["preference"] })),
        },
        out: { fact: factRow, merged: t.bool() },
        emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        tool: "memory",
        mcpName: "memory_propose",
        agent: { planMode: "allowed", blocks: ["memory_saved"] },
        errors: ["permission.provider_label"],
      },
    ),
    write(
      "memory.remember",
      "Remember something, with where it came from; in your own layer it is current at once, a shared layer follows its review rule",
      {
        in: {
          text: t.str(),
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          kind: t.opt(t.str({ examples: ["preference"] })),
          threadId: t.opt(id.thread),
          sourceRef: t.opt(t.str({ description: "The source id of what this came from, for example a quote ref" })),
        },
        out: { fact: factRow, merged: t.bool() },
        emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        tool: "memory",
        mcpName: "memory_remember",
        agent: { planMode: "allowed", blocks: ["memory_saved"] },
        errors: ["permission.provider_label"],
        cli: "vyre memory remember",
        idem: "natural",
      },
    ),
    write("memory.forget", "Forget facts by id: they stop being recalled and stay in history", {
      in: { factIds: t.arr(id.fact, { minItems: 1 }) },
      out: { removed: t.int() },
      emits: ["memory.removed"],
      tool: "memory",
      mcpName: "memory_forget",
      agent: { planMode: "allowed" },
      audit: "sensitive",
      risk: "medium",
      cli: "vyre memory forget",
      idem: "natural",
    }),
    // ---- the person profile (owner ruling 3 Nov): public is what teammates' chats may hear, private only the person's own chats; every agent of the person reads it
    read(
      "memory.profile.get",
      "Your profile in this Space, as a chat may use it: the public part always, the private part only where nobody else reads the chat (your own chats, your private Ask); with personId, that teammate's public part",
      {
        in: {
          threadId: t.opt(id.thread),
          personId: t.opt(t.str({ description: "A teammate: their public profile only", examples: ["usr_a1b2c3"] })),
        },
        out: {
          audience: t.enm("private", "shared"),
          basics: t.arr(profileBasic),
          public: t.arr(profileFact),
          private: t.arr(profileFact),
        },
        label: "check",
        tool: "memory",
        mcpName: "memory_profile",
        agent: { planMode: "allowed" },
      },
    ),
    read(
      "memory.profile.context",
      "The profile lines a turn loads, as the person who asked: their public part, their private part only when nobody else reads the chat, and the public part of the other people in it",
      {
        in: { threadId: id.thread },
        out: { audience: t.enm("private", "shared"), people: t.arr(profilePerson) },
        label: "check",
      },
    ),
    write(
      "memory.profile.move",
      "Move a fact about you between your public and private profile; only you can make one public (an agent suggests it instead)",
      {
        in: { factId: id.fact, to: profilePlace },
        out: { fact: profileFact },
        tool: "memory",
        mcpName: "memory_profile_move",
        agent: { planMode: "allowed" },
        audit: "sensitive",
        idem: "natural",
      },
    ),
    write(
      "memory.profile.suggest",
      'Suggest a fact for the person\'s public profile ("Add to your public profile?"); it stays private until they say yes in About you; with text, it is remembered privately first',
      {
        in: { factId: t.opt(id.fact), text: t.opt(t.str()), threadId: t.opt(id.thread) },
        out: { fact: profileFact },
        emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        tool: "memory",
        mcpName: "memory_profile_suggest",
        agent: { planMode: "allowed" },
        idem: "natural",
      },
    ),
    write("memory.profile.add", "Add a fact about yourself to your public or private profile", {
      in: { text: t.str({ minLength: 1 }), to: profilePlace, kind: t.opt(t.str({ examples: ["preference"] })) },
      out: { fact: profileFact },
      emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
      idem: "natural",
    }),
    write(
      "memory.recall.record",
      "Record which facts and quotes recall handed the agent for one message (ids only), for memory.used; the engine writes this as the person whose message it was",
      {
        in: {
          threadId: id.thread,
          messageId: id.message,
          agentId: t.opt(id.agent),
          lines: t.arr(t.obj({ kind: t.enm("fact", "quote"), ref: t.str() }), { maxItems: 50 }),
        },
        out: { recorded: t.int() },
        idem: "natural",
        risk: "low",
      },
    ),
    write(
      "memory.key.set",
      "Pick the account that pays for memory upkeep: yours for personal memory, or (admins) the Space's or a project's; null clears it and upkeep stays rule-based",
      {
        gate: { act: "authority", scope: "money", when: "gate.by_actor(input)" },
        in: {
          layer: t.enm("space", "project", "person"),
          projectId: t.opt(id.project),
          accountRef: t.nullable(t.str()),
        },
        out: { layer: t.enm("space", "project", "person"), accountRef: t.nullable(t.str()) },
        idem: "natural",
        tool: "memory",
        audit: "sensitive",
        errors: ["permission.no_grant"],
      },
    ),
    write("memory.fact.accept", "Accept a proposed fact into current memory", {
      in: factT,
      out: { fact: factRow },
      emits: ["memory.fact_accepted"],
      tool: "memory",
      offline: "queue",
      errors: ["validation.precondition_failed"],
    }),
    write("memory.fact.reject", "Reject a proposed fact", {
      in: factT,
      out: { fact: factRow },
      emits: ["memory.fact_rejected"],
      tool: "memory",
      offline: "queue",
    }),
    write(
      "memory.fact.correct",
      "Correct a fact: the old one is closed with today as its end date and a new fact is added",
      {
        in: { ...factT, text: t.str(), validFrom: t.opt(t.ts()) },
        out: { fact: factRow, closed: factRow },
        emits: ["memory.fact_corrected"],
        tool: "memory",
        offline: "queue",
      },
    ),
    write(
      "memory.facts.remove",
      "Remove facts from answers (closed off, kept in history), one at a time or all at once for a layer or agent",
      {
        in: {
          factIds: t.opt(t.arr(id.fact)),
          scope: t.opt(t.obj({ layer, agentId: t.opt(id.agent), fromMe: t.opt(t.bool()) })),
        },
        out: { removed: t.int() },
        emits: ["memory.removed"],
        agent: { planMode: "allowed" },
        tool: "memory",
        audit: "sensitive",
        risk: "medium",
      },
    ),
    write(
      "memory.erase",
      "Erase completely: delete facts from history; open to the source person or an admin; the audit entry records who and when, never what",
      {
        in: {
          factIds: t.opt(t.arr(id.fact)),
          pageIds: t.opt(t.arr(t.str())),
          scope: t.opt(t.obj({ layer, agentId: t.opt(id.agent), sourceRef: t.opt(t.str()), subject: t.opt(t.str()) })),
          reason: t.opt(t.str()),
        },
        out: { erased: t.int() },
        perm: null,
        level: "manage",
        emits: ["memory.erased"],
        gate: { act: "delete", when: "actor.kind != 'person'" },
        tool: "memory",
        audit: "always",
        risk: "high",
        errors: ["permission.on_hold"],
      },
    ),
    write(
      "memory.promote",
      "Promote a fact to the agent, a project or the Space layer; a task for the right approver carries the name and time, no admin needed when the person can edit the target",
      {
        gate: { act: "authority", scope: "access", when: "gate.by_actor(input)" },
        in: {
          ...factT,
          toLayer: t.enm("agent", "project", "space"),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          note: t.opt(t.str()),
        },
        out: { promotionId, promoted: t.bool(), taskId: t.opt(id.task) },
        emits: ["memory.promotion_requested", "memory.promoted"],
        tool: "memory",
        agent: { planMode: "blocked", blocks: ["memory_saved"] },
      },
    ),
    write(
      "memory.corrections.record",
      "Keep a lesson from a correction made outside the chat's own words: an edit of the agent's draft, a declined or sent-back action, an undo. Called as the person who corrected; kept only when their switch Learn from my corrections is on",
      {
        in: {
          agentId: id.agent,
          how: lessonHow,
          was: t.opt(t.str({ description: "What the agent did or wrote" })),
          now: t.opt(t.str({ description: "What the person changed it to" })),
          note: t.opt(t.str({ description: "The person's own words, when they gave a reason" })),
          threadId: t.opt(id.thread),
          ref: t.opt(t.str({ description: "What was corrected, so the same correction makes one lesson" })),
        },
        out: { kept: t.bool(), why: t.opt(t.enm("off", "forgotten", "nothing", "duplicate")), lesson: t.opt(factRow) },
        emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        idem: "natural",
        risk: "low",
        tool: "memory",
        errors: ["permission.no_grant"],
      },
    ),
    ...heartCapabilities(factRow),
    write("memory.promotion.approve", "Approve a promotion request (the approver action on its task)", {
      in: { promotionId },
      out: { fact: factRow },
      gate: { act: "admit", when: "gate.by_actor(input)" },
      emits: ["memory.promoted"],
      tool: "memory",
      audit: "sensitive",
      errors: ["validation.precondition_failed"],
    }),
    write("memory.promotion.reject", "Reject a promotion request with a note", {
      in: { promotionId, note: t.opt(t.str()) },
      out: { ok: t.bool() },
      emits: ["memory.promotion_rejected"],
      tool: "memory",
    }),
    write("memory.promotion.undo", "Undo a promotion: the shared copy is closed and the personal fact stays", {
      in: { promotionId },
      out: { ok: t.bool() },
      emits: ["memory.promotion_undone"],
      tool: "memory",
      audit: "sensitive",
    }),
    // ---- write: system
    write(
      "memory.capture",
      "Learn from a chat: after each turn on the asker's own account and cheapest model inside their daily quota, else by rules; at chat end or when quiet, by rules over what no turn pass read",
      {
        in: {
          threadId: id.thread,
          reason: t.enm("closed", "idle", "turn"),
          turnId: t.opt(t.str()),
          agentId: t.opt(id.agent),
          account: t.opt(
            t.obj(
              {
                ref: t.str(),
                driver: t.str(),
                kind: t.opt(t.str()),
                payer: t.opt(
                  t.str({
                    description: "Who pays for the turn; learning uses the account only when this is the asker",
                  }),
                ),
                spaceKey: t.opt(t.bool()),
              },
              { description: "The account the turn ran on" },
            ),
          ),
        },
        out: {
          proposed: t.int(),
          merged: t.int(),
          updated: t.opt(t.int()),
          closed: t.opt(t.int()),
          via: t.opt(t.enm("model", "rules", "none")),
          skipped: t.opt(t.enm("forgotten", "off", "nothing_new")),
        },
        emits: ["memory.captured", "memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        idem: "natural",
        risk: "low",
        errors: ["permission.provider_label", "permission.no_grant"],
      },
    ),
    read(
      "memory.learning.today",
      "What learning from your chats used today against your daily quota (model passes and input tokens), when it resets, and whether it learns with a model or by rules until then",
      {
        level: "view",
        tool: "memory",
        mcpName: "learning_today",
        deferred: true,
        agent: { planMode: "allowed" },
        in: {},
        out: {
          day: t.str({ examples: ["2026-11-03"] }),
          passes: t.int({ minimum: 0 }),
          tokensIn: t.int({ minimum: 0 }),
          tokensOut: t.int({ minimum: 0 }),
          rulePasses: t.int({ minimum: 0 }),
          capPasses: t.int({ minimum: 0 }),
          capTokens: t.int({ minimum: 0 }),
          resetsAt: t.ts(),
          timezone: t.str(),
          state: t.enm("learning", "rules_only"),
        },
        label: "check",
      },
    ),
    read("memory.chat_learning.get", "Whether a chat is remembered: off means nothing is learned from it", {
      in: { threadId: id.thread },
      out: { threadId: id.thread, remember: t.bool(), by: t.opt(t.str()), at: t.opt(t.ts()) },
      errors: ["validation.not_found"],
    }),
    write(
      "memory.chat_learning.set",
      "Don't remember this chat: anyone in it turns learning off; who turned it off, or who started the chat, turns it back on",
      {
        in: { threadId: id.thread, remember: t.bool() },
        out: { threadId: id.thread, remember: t.bool(), by: t.opt(t.str()), at: t.opt(t.ts()) },
        emits: ["memory.chat_learning_changed"],
        idem: "natural",
        risk: "low",
        errors: ["validation.not_found", "permission.no_grant"],
      },
    ),
    write(
      "memory.maintain",
      "Upkeep, nightly or on demand: merge duplicates into Trash, flag contradictions and old facts as questions, close expired facts, and with a memory key let a model do the rest; rewrite MAP.md for each agent",
      {
        in: { agentId: t.opt(id.agent), rulesOnly: t.opt(t.bool()) },
        out: {
          merged: t.int(),
          closed: t.int(),
          maps: t.int(),
          runId: t.opt(t.str()),
          flagged: t.opt(t.int()),
          stale: t.opt(t.int()),
          created: t.opt(t.int()),
          corrected: t.opt(t.int()),
          deleted: t.opt(t.int()),
          tidied: t.opt(t.int()),
          modelUsed: t.opt(t.bool()),
          costMicros: t.opt(t.int({ minimum: 0, description: "Estimated cost of the run in micro-dollars" })),
          tokensIn: t.opt(t.int()),
          tokensOut: t.opt(t.int()),
          stopped: t.opt(t.enm("cap", "no_key")),
        },
        emits: ["memory.map_rewritten", "memory.upkeep_ran", "memory.fact_corrected", "memory.learned"],
        idem: "natural",
        risk: "low",
      },
    ),
    write(
      "memory.index_graph",
      "Graph consumer: update graph nodes and edges for a changed note, record or chat (notes, links, relations, came-from)",
      {
        in: { entity: t.str(), id: t.str(), seq: t.int({ minimum: 0 }) },
        out: { nodes: t.int(), edges: t.int() },
        idem: "natural",
        risk: "low",
      },
    ),
    // ---- graph (names kept verbatim: memory.graph)
    read(
      "memory.graph",
      "The memory graph for an agent or the Space, built per viewer through access checks; agent, project and Space layers only",
      {
        in: graphIn,
        out: graphOut,
        label: "filter",
        tool: "memory",
        cli: "vyre memory graph",
      },
    ),
    read("memory.graph_everything", 'The admin "everything" graph view across all agents; every open is logged', {
      in: { asOf: t.opt(t.ts()) },
      out: graphOut,
      perm: "memory.admin",
      level: "manage",
      audit: "always",
      risk: "high",
      label: "filter",
      tool: "memory",
      emits: ["memory.everything_viewed"],
    }),
    write("memory.graph_export", "Export a graph as a file; personal layers are never included", {
      // the file holds what the caller can see and lands in a folder others read
      gate: { act: "authority", scope: "access", when: "gate.by_actor(input)" },
      in: graphIn,
      out: { fileId: id.file },
      tool: "memory",
      audit: "sensitive",
      risk: "medium",
      idem: "natural",
    }),
    read("memory.layout.get", "Saved node positions for a graph", {
      in: { scope: graphScope, agentId: t.opt(id.agent) },
      out: { positions: t.rec(t.obj({ x: t.num(), y: t.num() })) },
      tool: "memory",
    }),
    write("memory.layout.save", "Save node positions for a graph", {
      in: { scope: graphScope, agentId: t.opt(id.agent), positions: t.rec(t.obj({ x: t.num(), y: t.num() })) },
      out: { ok: t.bool() },
      tool: "memory",
      offline: "queue",
      idem: "natural",
      risk: "low",
    }),
    // ---- history and subject lookup
    read("memory.versions", "List versions of a shared memory note (One History)", {
      in: { noteId: id.note },
      out: { versions: t.arr(versionRow) },
      on: ["note", "/noteId"],
      tool: "memory",
    }),
    write("memory.restore_version", "Restore a shared memory note to an earlier version (owners and admins)", {
      in: { noteId: id.note, versionId: id.version },
      out: { note: noteRow },
      on: ["note", "/noteId"],
      level: "manage",
      emits: ["memory.note_restored"],
      tool: "memory",
      agent: { planMode: "blocked" },
    }),
    read(
      "memory.find_by_subject",
      "Find every fact and note about one subject (a contact, company or person) for erase and export",
      {
        in: { subject: t.str({ description: "Record id, person id or free text identifier" }), ...pageIn },
        out: { facts: t.arr(factRow), notes: t.arr(noteRow), ...pageOut },
        perm: "memory.admin",
        level: "manage",
        audit: "always",
        label: "filter",
      },
    ),
    // ---- the Learned feed, Undo, Trash, Archive and the trail (owner design 30 Oct 2026, rulings 2 and 5)
    read(
      "memory.learned",
      "The Learned feed: what memory learned, newest first, with its source and who learned it, for what the reader can see; each row can be undone",
      {
        in: {
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          since: t.opt(t.ts()),
          threadId: t.opt(id.thread),
          sourceRef: t.opt(t.str()),
          actorKind: t.opt(t.enm("person", "agent", "upkeep", "system")),
          what: t.opt(t.arr(t.enm("learned", "merged", "flagged"))),
          ...pageIn,
        },
        out: { items: t.arr(learnedRow), ...pageOut },
        label: "filter",
        tool: "memory",
        mcpName: "memory_learned",
        agent: { planMode: "allowed" },
      },
    ),
    write(
      "memory.undo",
      "Undo something memory learned: the fact goes to Trash with the reason undone, and a restore brings it back",
      {
        in: factT,
        out: { fact: factRow, trashed: t.bool() },
        emits: ["memory.removed"],
        agent: { planMode: "allowed" },
        tool: "memory",
        offline: "queue",
        errors: ["validation.not_found", "validation.precondition_failed"],
      },
    ),
    write(
      "memory.restore",
      "Restore a fact from Trash, or from Archive for an admin; open to any person or agent who can see the fact",
      {
        in: { factId: t.opt(id.fact), pageId: t.opt(t.str()) },
        out: { fact: t.opt(factRow), page: t.opt(pageRow), restoredFrom: t.enm("trash", "archive") },
        emits: ["memory.restored", "memory.page_restored"],
        tool: "memory",
        mcpName: "memory_restore",
        agent: { planMode: "allowed" },
        errors: ["validation.not_found", "validation.precondition_failed", "permission.role_lacks_permission"],
      },
    ),
    read(
      "memory.trash.search",
      "Search Trash (or Archive, for an admin): deleted and merged-away facts, which normal search and recall never show",
      {
        in: {
          q: t.opt(t.str()),
          area: t.opt(t.enm("trash", "archive")),
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          ...pageIn,
        },
        out: { facts: t.arr(factRow), pages: t.opt(t.arr(pageRow)), ...pageOut },
        label: "filter",
        tool: "memory",
        mcpName: "memory_search_trash",
        errors: ["permission.role_lacks_permission"],
      },
    ),
    write(
      "memory.archive_sweep",
      "Daily job: move facts untouched in Trash for the Space setting (30 to 90 days, default 60) to Archive",
      {
        in: {},
        out: { archived: t.int(), days: t.int() },
        emits: ["memory.archived"],
        idem: "natural",
        risk: "low",
      },
    ),
    read(
      "memory.trail",
      "The trail of changes to facts and pages (who, what, when, why and source), for what the reader can see; rows are never deleted and never hold content",
      {
        in: {
          factId: t.opt(id.fact),
          pageId: t.opt(t.str()),
          action: t.opt(t.str()),
          actor: t.opt(t.str()),
          since: t.opt(t.ts()),
          ...pageIn,
        },
        out: { rows: t.arr(trailRow), ...pageOut },
        label: "filter",
        tool: "memory",
        mcpName: "memory_trail",
        agent: { planMode: "allowed" },
      },
    ),
    read(
      "memory.upkeep.status",
      "Upkeep spend: this month against the monthly cap, and the recent runs with what each did and cost",
      {
        in: { limit: t.opt(t.int({ minimum: 1, maximum: 200 })) },
        out: {
          month: t.str(),
          spentMicros: t.int({ minimum: 0 }),
          capMicros: t.int({ minimum: 0 }),
          capReached: t.bool(),
          modelAvailable: t.bool(),
          openQuestions: t.int({ minimum: 0 }),
          runs: t.arr(upkeepRun),
          nights: t.arr(upkeepNight),
          lastNight: t.opt(upkeepNight),
        },
        perm: "memory.admin",
        level: "manage",
        label: "filter",
        tool: "memory",
        errors: ["permission.role_lacks_permission"],
      },
    ),
    read(
      "memory.meaning.status",
      "Whether meaning search is on, which model it uses, how many documents have a vector and, when it is not, a plain reason (not set up reads healthy)",
      {
        in: {},
        out: {
          mode: t.enm("local", "key", "off"),
          state: t.enm("on", "loading", "not_set_up", "degraded", "off"),
          model: t.opt(t.str()),
          hint: t.opt(t.str()),
          indexed: t.int({ minimum: 0 }),
        },
        label: "filter",
        tool: "memory",
        mcpName: "memory_meaning_status",
        agent: { planMode: "allowed" },
      },
    ),
    read(
      "memory.meaning.rank",
      "Rank texts the caller already holds (chat messages, say) against a question by meaning; nothing is stored, so private text is safe; a score is 0 when unrelated and 0.5 to 1 when related, and the list is empty when the model is not ready",
      {
        in: { query: t.str(), candidates: t.arr(t.obj({ id: t.str(), text: t.str() }), { maxItems: 200 }) },
        out: { scores: t.arr(t.obj({ id: t.str(), score: t.num() })), meaning: meaningInfo },
        label: "filter",
        tool: "memory",
        mcpName: "memory_meaning_rank",
        agent: { planMode: "allowed" },
      },
    ),
    read(
      "memory.questions.list",
      "Questions upkeep could not settle: two values for one subject and field, or a fact that looks old",
      {
        in: {
          status: t.opt(t.enm("open", "resolved")),
          kind: t.opt(t.enm("contradiction", "stale")),
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          ...pageIn,
        },
        out: { questions: t.arr(questionRow), ...pageOut },
        label: "filter",
        tool: "memory",
        mcpName: "memory_questions",
      },
    ),
    write(
      "memory.question.resolve",
      "Answer an upkeep question with one click: keep one of two facts (the other goes to Trash), keep both, confirm an old fact, or drop it",
      {
        in: { questionId: t.str(), resolution: t.enm("keep_a", "keep_b", "keep_both", "drop") },
        out: { ok: t.bool(), resolution: t.str() },
        tool: "memory",
        offline: "queue",
        errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    // ---- living pages: facts on top, Notes below, [[links]] into one graph (owner design 30 Oct 2026, ruling 4)
    read(
      "memory.page.get",
      "Open a page by id or title: its facts, Notes, [[links]] and what links to it",
      {
        in: {
          pageId: t.opt(t.str()),
          title: t.opt(t.str()),
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          threadId: t.opt(id.thread),
        },
        out: {
          page: pageRow,
          notes: t.str(),
          facts: t.arr(factRow),
          links: t.arr(pageLink),
          backlinks: t.arr(backlink),
          versions: t.int({ minimum: 1 }),
        },
        label: "check",
        tool: "memory",
        mcpName: "memory_open_page",
        agent: { planMode: "allowed" },
        errors: ["validation.not_found"],
      },
    ),
    write(
      "memory.page.put",
      "Write a page's Notes as a new version (making the page when new); [[links]] in them become labelled edges, with their line",
      {
        in: {
          pageId: t.opt(t.str()),
          title: t.opt(t.str()),
          kind: t.opt(pageKind),
          layer: t.opt(layer),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          subjectRef: t.opt(t.str()),
          subtitle: t.opt(t.str()),
          blurb: t.opt(t.str()),
          notes: t.str(),
          baseVersion: t.opt(
            t.int({
              minimum: 0,
              description: "The version the writer started from; any other refuses. 0: no page yet",
            }),
          ),
          reason: t.opt(t.str()),
        },
        out: { page: pageRow, created: t.bool(), links: t.int({ minimum: 0 }) },
        tool: "memory",
        mcpName: "memory_write_page",
        agent: { planMode: "blocked" },
        offline: "queue",
        errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    read(
      "memory.page.list",
      "List the pages the reader can see, by words in the title or Notes, layer, kind, agent or project",
      {
        in: {
          q: t.opt(t.str()),
          layer: t.opt(layer),
          kind: t.opt(pageKind),
          agentId: t.opt(id.agent),
          projectId: t.opt(id.project),
          ...pageIn,
        },
        out: { pages: t.arr(pageRow), ...pageOut },
        label: "filter",
        tool: "memory",
      },
    ),
    read("memory.page.versions", "Every version of the Notes of a page, newest first, with who wrote it and when", {
      in: { pageId: t.str() },
      out: {
        versions: t.arr(
          t.obj({
            version: t.int({ minimum: 1 }),
            by: t.str(),
            actorKind: t.enm("person", "agent", "upkeep", "system"),
            at: t.ts(),
            reason: t.opt(t.str()),
            notes: t.str(),
          }),
        ),
      },
      label: "check",
      tool: "memory",
      errors: ["validation.not_found"],
    }),
    write(
      "memory.page.restore_version",
      "Write an earlier version of the Notes back as a new version (the versions in between stay)",
      {
        in: { pageId: t.str(), version: t.int({ minimum: 1 }) },
        out: { page: pageRow },
        tool: "memory",
        offline: "queue",
        errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    write("memory.page.delete", "Move a page to Trash; memory.restore brings it back", {
      in: { pageId: t.str() },
      out: { page: pageRow, trashed: t.bool() },
      emits: ["memory.removed"],
      tool: "memory",
      offline: "queue",
      errors: ["validation.not_found", "permission.no_grant"],
    }),
    write(
      "memory.page.set_visibility",
      "Change who can see a page: move it to the Space, a project, an agent or the caller's own personal layer; its Notes, versions and links go with it",
      {
        gate: { act: "authority", scope: "access", when: "gate.by_actor(input)" },
        in: { pageId: t.str(), layer, agentId: t.opt(id.agent), projectId: t.opt(id.project) },
        out: { page: pageRow, moved: t.bool() },
        tool: "memory",
        offline: "queue",
        errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    read(
      "memory.backlinks",
      "Where a page is linked from: other pages, chats, runs and records, each with the line that names it; only places the reader can open",
      {
        in: { pageId: t.str(), ...pageIn },
        out: { backlinks: t.arr(backlink), ...pageOut },
        label: "filter",
        tool: "memory",
        mcpName: "memory_backlinks",
        agent: { planMode: "allowed" },
        errors: ["validation.not_found"],
      },
    ),
    read(
      "memory.export_markdown",
      "The whole brain the reader can see as one Markdown document: pages with their facts, Notes and links, then the facts no page names; personal memory only when asked, and only the reader's own",
      {
        in: { includePersonal: t.opt(t.bool()) },
        out: {
          markdown: t.str(),
          pages: t.int({ minimum: 0 }),
          facts: t.int({ minimum: 0 }),
          bytes: t.int({ minimum: 0 }),
        },
        label: "filter",
        tool: "memory",
      },
    ),
  ],
  events: [
    // ---- erase and purge (P-CC_39): governance removes data through these; each hard-deletes inside its own store
    ev("note.erased", "A memory note was erased for good (ids only)", {
      p: { noteId: id.note },
      subject: ["entity", "/noteId"],
      retention: "audit",
    }),
    ev("memory.fact_proposed", "A fact was proposed (ids and layer only, never the text)", {
      p: {
        factId: id.fact,
        layer,
        ownerRef: t.str(),
        agentId: t.opt(id.agent),
        sourceKind: t.str(),
        sourceRef: t.str(),
      },
      subject: ["entity", "/factId"],
      vis: "participants",
      label: "subject",
      retention: "memory",
    }),
    ev("memory.fact_accepted", "A proposed fact became current", {
      p: { factId: id.fact, layer, auto: t.bool() },
      subject: ["entity", "/factId"],
      vis: "participants",
      label: "subject",
      retention: "memory",
    }),
    ev("memory.fact_rejected", "A proposed fact was rejected", {
      p: { factId: id.fact, by: t.str() },
      subject: ["entity", "/factId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.fact_corrected", "A fact was corrected: the old one closed, a new one added", {
      p: { factId: id.fact, closedFactId: id.fact, by: t.str() },
      subject: ["entity", "/factId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.promotion_requested", "A promotion to a shared layer was requested", {
      p: { promotionId, factId: id.fact, toLayer: t.str(), taskId: t.opt(id.task), by: t.str() },
      subject: ["entity", "/factId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.promoted", "A fact was promoted to a shared layer with the name and time of the person", {
      p: { promotionId, factId: id.fact, newFactId: id.fact, toLayer: t.str(), by: t.str() },
      subject: ["entity", "/newFactId"],
      retention: "memory",
    }),
    ev("memory.promotion_rejected", "A promotion was rejected", {
      p: { promotionId, factId: id.fact, by: t.str() },
      subject: ["entity", "/factId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.promotion_undone", "A promotion was undone", {
      p: { promotionId, factId: id.fact, by: t.str() },
      subject: ["entity", "/factId"],
      retention: "memory",
    }),
    ev("memory.removed", "Facts were removed from answers (kept in history)", {
      p: { factIds: t.arr(id.fact), by: t.str() },
      subject: ["entity", "/by"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.erased", "Facts were erased from history (who and when only)", {
      p: { count: t.int(), by: t.str(), scope: t.opt(t.str()) },
      subject: ["entity", "/by"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.chat_learning_changed", "Don't remember this chat was turned on or off", {
      p: { threadId: id.thread, remember: t.bool(), by: t.str() },
      subject: ["thread", "/threadId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.captured", "Capture ran for a thread", {
      p: { threadId: id.thread, proposed: t.int(), merged: t.int() },
      subject: ["thread", "/threadId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.map_rewritten", "MAP.md of an agent was rewritten by the nightly job", {
      p: { agentId: id.agent, lines: t.int() },
      subject: ["agent", "/agentId"],
      retention: "memory",
    }),
    ev("memory.note_restored", "A shared memory note was restored to an earlier version", {
      p: { noteId: id.note, versionId: id.version, by: t.str() },
      subject: ["note", "/noteId"],
      retention: "memory",
    }),
    ev("memory.learned", "Memory learned a fact (ids and places only, never the text); the Learned feed reads this", {
      p: {
        factId: id.fact,
        layer,
        ownerRef: t.str(),
        agentId: t.opt(id.agent),
        sourceKind: t.str(),
        sourceRef: t.str(),
        actor: t.str(),
        actorKind: t.str(),
        saved: t.bool(),
        from: t.str(),
      },
      subject: ["entity", "/factId"],
      vis: "participants",
      label: "subject",
      retention: "memory",
    }),
    ev("memory.restored", "A fact came back from Trash or Archive", {
      p: { factId: id.fact, from: t.str(), by: t.str() },
      subject: ["entity", "/factId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.page_restored", "A page came back from Trash or Archive", {
      p: { pageId: t.str(), from: t.str(), by: t.str() },
      subject: ["entity", "/pageId"],
      vis: "participants",
      retention: "memory",
    }),
    ev("memory.archived", "Facts untouched in Trash moved to Archive", {
      p: { count: t.int(), days: t.int() },
      subject: ["entity", "/count"],
      retention: "memory",
    }),
    ev("memory.upkeep_ran", "An upkeep run finished (counts and cost only)", {
      p: {
        runId: t.str(),
        merged: t.int(),
        flagged: t.int(),
        stale: t.int(),
        created: t.int(),
        corrected: t.int(),
        deleted: t.int(),
        tidied: t.int(),
        modelUsed: t.bool(),
        costMicros: t.int(),
        stopped: t.opt(t.str()),
      },
      subject: ["entity", "/runId"],
      retention: "memory",
    }),
    ev("memory.everything_viewed", "An admin opened the everything graph view", {
      p: { by: t.str() },
      subject: ["entity", "/by"],
      retention: "audit",
    }),
  ],
  blocks: [
    block(
      "memory_saved",
      {
        factId: id.fact,
        layer,
        agentId: t.opt(id.agent),
        text: t.str(),
        canPromote: t.bool(),
      },
      "Saved to your {{layer}} layer: {{text}}",
      {
        actions: [
          { key: "propose_for_team", label: "Propose for team", cap: "memory.promote", input: { factId: "/factId" } },
        ],
      },
    ),
  ],
  settings: [
    setting("memory.auto_merge_kinds", "space", "Policies", "Fact kinds that merge without review", t.arr(t.str()), [
      "preference",
    ]),
    setting("memory.require_review", "space", "Policies", "Require review for shared memory", t.bool(), false),
    setting(
      "memory.review_projects",
      "space",
      "Policies",
      "Projects whose memory needs review (project ids)",
      t.arr(t.str()),
      [],
    ),
    setting(
      "memory.trash_days",
      "space",
      "Policies",
      "Days in Trash before Archive (30 to 90)",
      t.int({ minimum: 30, maximum: 90 }),
      60,
    ),
    setting(
      "memory.upkeep_monthly_cap",
      "space",
      "Policies",
      "Monthly spend cap for model upkeep, in US dollars",
      t.num({ minimum: 0 }),
      5,
    ),
    setting(
      "memory.meaning_search",
      "space",
      "Policies",
      "Meaning search: local model, the memory key, or off",
      t.enm("local", "key", "off"),
      "local",
    ),
    setting("memory.lessons", "person", "Memory and privacy", "Learn from my corrections", t.bool(), true),
    setting(
      "memory.learn_daily_passes",
      "space",
      "Policies",
      "Memory learning: model passes per person per day",
      t.int({ minimum: 0, maximum: 5000 }),
      150,
    ),
    setting(
      "memory.learn_daily_tokens",
      "space",
      "Policies",
      "Memory learning: input tokens per person per day",
      t.int({ minimum: 0, maximum: 50000000 }),
      400000,
    ),
  ],
  screens: [
    screen("chats.agent-memory", "chats", "ui:AgentMemory", {
      slot: "side",
      q: {
        facts: [
          "memory.facts.list",
          { agentId: "/state/agentId", fromMe: "/state/fromMe", status: "/state/status", layer: "/state/layer" },
          true,
        ],
        layers: ["memory.layers.list", { agentId: "/state/agentId" }, true],
        counts: ["memory.counts", { agentId: "/state/agentId" }, true],
      },
      a: {
        accept: ["memory.fact.accept", { factId: "/state/factId" }],
        reject: ["memory.fact.reject", { factId: "/state/factId" }],
        correct: ["memory.fact.correct", { factId: "/state/factId" }],
        remove: ["memory.facts.remove", {}, "Remove from answers?"],
        erase: ["memory.erase", {}, "Erase completely? This deletes it from history."],
        promote: ["memory.promote", { factId: "/state/factId" }],
      },
      empty: "Nothing remembered yet",
      primary: "Ask the agent to remember something",
    }),
    screen("settings.memory-keys", "settings", "ui:MemoryKeys", {
      q: { keys: ["memory.keys.get", {}, true], projects: ["projects.list", {}, true] },
      a: { set: ["memory.key.set", {}] },
      empty: "No AI accounts yet",
      primary: "Open Vault",
    }),
    screen("files.memory-graph", "files", "ui:MemoryGraph", {
      q: {
        graph: ["memory.graph", { scope: "/state/scope", agentId: "/state/agentId", asOf: "/state/asOf" }, true],
        layout: ["memory.layout.get", { scope: "/state/scope", agentId: "/state/agentId" }, false],
      },
      a: {
        saveLayout: ["memory.layout.save", { scope: "/state/scope", agentId: "/state/agentId" }],
        exportGraph: ["memory.graph_export", { scope: "/state/scope", agentId: "/state/agentId" }],
      },
      empty: "No notes to draw yet",
      primary: "Open Files",
      perf: { firstPaintMs: 50, completeMs: 100 },
    }),
    screen("files.memory-proposed", "files", "ui:MemoryProposed", {
      q: {
        proposed: ["memory.facts.list", { agentId: "/state/agentId", status: "/state/status" }, true],
        notes: ["memory.notes.list", { agentId: "/state/agentId", area: "/state/area" }, true],
      },
      a: {
        accept: ["memory.fact.accept", { factId: "/state/factId" }],
        reject: ["memory.fact.reject", { factId: "/state/factId" }],
      },
      empty: "Nothing waiting for review",
      primary: "Close",
    }),
  ],
});
