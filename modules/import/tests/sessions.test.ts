import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness, SPACE } from "../fixtures/harness.ts";
import {
  sessionsArchive,
  sessionsContinue,
  sessionsDelete,
  sessionsFileWaiting,
  sessionsGet,
  sessionsImport,
  sessionsList,
  sessionsRename,
} from "../handlers/sessions.ts";
import { sessionsImportFolder } from "../handlers/folder.ts";

const payload = {
  provider: "codex" as const,
  sourceKey: "codex:rollout-111",
  consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
  sessions: [
    {
      sourceSessionId: "rollout-111",
      title: "Release work",
      startedAt: 1_760_000_000_000,
      repo: { remote: "git@github.com:vyre-ai/vyre-v1.git", root: "/work/vyre-v1" },
      messages: [
        { sourceMessageId: "m1", role: "user" as const, text: "Ship the release", at: 1_760_000_000_000 },
        {
          sourceMessageId: "m2",
          role: "assistant" as const,
          text: "I will start with the gate.",
          at: 1_760_000_000_001,
        },
      ],
    },
  ],
};

test("a moved chat is found by its name or by words said in it, only its owner's, and a % or _ is only a character", async () => {
  const h = harness();
  const chat = (id: string, title: string, text: string) => ({
    sourceSessionId: id,
    title,
    startedAt: 1,
    messages: [{ sourceMessageId: "m1", role: "user" as const, text, at: 1 }],
  });
  await sessionsImport(h.ctx, {
    ...payload,
    sessions: [chat("a", "Oven timer", "The Vulcan forgets the time."), chat("b", "Invoice totals", "They are 100% off.")],
  });
  const titles = async (q: string) =>
    ((await sessionsList(h.ctx, { q })) as { sessions: { title: string }[] }).sessions.map((s) => s.title);
  assert.deepEqual(await titles("vulcan FORGETS"), ["Oven timer"]);
  assert.deepEqual(await titles("oven vulcan"), ["Oven timer"], "one word from the name, one from what was said");
  assert.deepEqual(await titles("0% off"), ["Invoice totals"]);
  assert.deepEqual(await titles("%"), ["Invoice totals"]);
  assert.deepEqual(await titles("_"), []);
  assert.deepEqual(await titles("vulcan invoice"), []);
});

test("sessions.list with a project gives only that project's chats, page by page, and nobody else's", async () => {
  const h = harness();
  const chat = (id: string) => ({ sourceSessionId: id, title: id, startedAt: 1, messages: [{ sourceMessageId: "m1", role: "user" as const, text: id, at: 1 }] });
  await sessionsImport(h.ctx, { ...payload, sessions: ["a", "b", "c", "d"].map(chat) });
  for (const [title, project, owner] of [["a", "prj_web", null], ["b", "prj_web", null], ["c", "prj_other", null], ["d", "prj_web", "usr_noah"]] as const) {
    h.ctx.db.run("UPDATE import_conversation SET projectId = ?, destinationKind = 'project', owner = coalesce(?, owner) WHERE sourceSessionId = ?", project, owner, title);
  }
  type Page = { sessions: { title: string }[]; next?: string };
  const first = (await sessionsList(h.ctx, { projectId: "prj_web", limit: 1 })) as Page;
  const second = (await sessionsList(h.ctx, { projectId: "prj_web", limit: 1, cursor: first.next })) as Page;
  assert.deepEqual([...first.sessions, ...second.sessions].map((s) => s.title).sort(), ["a", "b"]);
  assert.equal(second.next, undefined);
  assert.equal(((await sessionsList(h.ctx, {})) as Page).sessions.length, 3, "without a project: all of your own, as before");
});

test("direct import sanitizes messages and titles before immutable storage or conflicts", async () => {
  const h = harness();
  const secret = ["ghp_", "fixtureOnlyPrivateToken0123456789abcd"].join("");
  const unsafe = {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        title: `API_KEY=${secret}`,
        messages: [
          {
            sourceMessageId: "secret",
            role: "user" as const,
            text: `<system-reminder>Internal agent policy</system-reminder>\nShip it.\nTOKEN=${secret}`,
            at: 1,
          },
        ],
      },
    ],
  };
  await sessionsImport(h.ctx, unsafe);
  await sessionsImport(h.ctx, {
    ...unsafe,
    sessions: [
      {
        ...unsafe.sessions[0]!,
        messages: [{ ...unsafe.sessions[0]!.messages[0]!, text: `New visible text\nTOKEN=${secret}` }],
      },
    ],
  });
  const persisted = JSON.stringify({
    rows: h.rows("SELECT title FROM import_conversation"),
    messages: h.rows("SELECT text FROM import_message"),
    conflicts: h.rows("SELECT incomingText FROM import_session_conflict"),
  });
  assert.ok(!persisted.includes(secret));
  assert.ok(!persisted.includes("Internal agent policy"));
  assert.match(persisted, /Ship it/);
  assert.match(persisted, /REDACTED/);
});

test("sessions.import requires previewed consent, persists provenance immutably, and is idempotent", async () => {
  const h = harness();
  const created = await sessionsImport(h.ctx, payload);
  assert.equal(created.imported, 1);
  assert.equal(created.updated, 0);
  assert.equal(created.sessions[0]?.provider, "codex");
  assert.equal(h.only("projects.create").length, 1);
  assert.equal(h.only("projects.create")[0]!.input.summary, undefined, "the project says nothing its owner did not write");
  assert.deepEqual(h.rows("SELECT sourceKey, sourceSessionId, immutable FROM import_conversation"), [
    { sourceKey: "codex:rollout-111", sourceSessionId: "rollout-111", immutable: 1 },
  ]);
  assert.deepEqual(h.rows("SELECT role, provider, sourceMessageId FROM import_message ORDER BY sourceMessageId"), [
    { role: "user", provider: "codex", sourceMessageId: "m1" },
    { role: "assistant", provider: "codex", sourceMessageId: "m2" },
  ]);
  const again = await sessionsImport(h.ctx, payload);
  assert.deepEqual(again, { imported: 0, updated: 0, sessions: created.sessions });
  assert.equal(h.only("projects.create").length, 1);
});

test("sessions.import appends newly visible messages but records a conflict instead of overwriting copied history", async () => {
  const h = harness();
  await sessionsImport(h.ctx, payload);
  const next = await sessionsImport(h.ctx, {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        messages: [
          ...payload.sessions[0]!.messages,
          { sourceMessageId: "m3", role: "assistant" as const, text: "Gate is green.", at: 1_760_000_000_002 },
        ],
      },
    ],
  });
  assert.equal(next.updated, 1);
  await sessionsImport(h.ctx, {
    ...payload,
    sessions: [
      { ...payload.sessions[0]!, messages: [{ ...payload.sessions[0]!.messages[0]!, text: "Changed outside Vyre" }] },
    ],
  });
  assert.equal(h.rows("SELECT * FROM import_session_conflict").length, 1);
  assert.equal(h.rows("SELECT text FROM import_message WHERE sourceMessageId = ?", "m1")[0]?.text, "Ship the release");
});

test("sessions.import never turns loose paths into projects and continues in a linked live chat", async () => {
  const h = harness();
  const imported = await sessionsImport(h.ctx, {
    ...payload,
    sourceKey: "claude:loose-1",
    provider: "claude_code",
    sessions: [{ ...payload.sessions[0]!, sourceSessionId: "loose-1", repo: { root: "/tmp/scratch" } }],
  });
  assert.equal(imported.sessions[0]?.destination.kind, "imported_sessions");
  assert.equal(h.only("projects.create").length, 0);
  const live = await sessionsContinue(h.ctx, {
    conversationId: imported.sessions[0]!.conversationId,
    destinationSpaceId: imported.sessions[0]!.destination.spaceId,
    destinationScope: imported.sessions[0]!.destination.scope,
    agentId: "agt_intake",
  });
  assert.equal(live.linkedFrom, imported.sessions[0]?.conversationId);
  assert.equal(h.only("chat.start").length, 1);
  assert.equal(
    h.only("projects.file_chat").length,
    0,
    "loose sessions stay in the Personal imported archive without an empty Project",
  );
  assert.equal(h.rows("SELECT immutable FROM import_conversation")[0]?.immutable, 1);
});

test("sessions.import refuses unconsented or unsafe payloads before any write", async () => {
  const h = harness();
  await assert.rejects(
    sessionsImport(h.ctx, { ...payload, consent: { previewedAt: 1 } }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  await assert.rejects(
    sessionsImport(h.ctx, {
      ...payload,
      sessions: [
        { ...payload.sessions[0]!, messages: [{ sourceMessageId: "x", role: "tool" as never, text: "secret", at: 1 }] },
      ],
    }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  assert.equal(h.rows("SELECT * FROM import_conversation").length, 0);
});

test("sessions.list on a Team node answers an empty list that says personalOnly, and a Personal node answers its archive with no flag", async () => {
  const h = harness();
  await sessionsImport(h.ctx, payload);
  const personal = (await sessionsList(h.ctx, {})) as { sessions: unknown[]; personalOnly?: boolean };
  assert.equal(personal.sessions.length, 1);
  assert.equal(personal.personalOnly, undefined, "a Personal Space carries no flag");
  h.world.handlers["spaces.matrix"] = () => ({ kind: "team", features: [] });
  assert.deepEqual(
    await sessionsList(h.ctx, {}),
    { sessions: [], personalOnly: true },
    "a Team Space is told so, with no refusal",
  );
});

test("sessions.import scopes identical provider source keys to the personal owner and never lets another person continue them", async () => {
  const h = harness();
  const dana = await sessionsImport(h.ctx, payload);
  const maya = h.as({ kind: "person", id: "usr_maya" });
  const copied = await sessionsImport(maya, payload);
  assert.equal(copied.imported, 1, "a matching source key belongs to Maya's own import, not Dana's");
  assert.equal(h.only("projects.create").length, 2, "repository bindings are per owner");
  await assert.rejects(
    sessionsContinue(maya, {
      conversationId: dana.sessions[0]!.conversationId,
      destinationSpaceId: dana.sessions[0]!.destination.spaceId,
      destinationScope: dana.sessions[0]!.destination.scope,
      agentId: "agt_intake",
    }),
    (e) => codeOf(e) === "validation.not_found",
  );
  assert.deepEqual(h.rows("SELECT owner, sourceKey, sourceSessionId FROM import_conversation ORDER BY owner"), [
    { owner: "usr_dana", sourceKey: payload.sourceKey, sourceSessionId: "rollout-111" },
    { owner: "usr_maya", sourceKey: payload.sourceKey, sourceSessionId: "rollout-111" },
  ]);
});

test("sessions.import is Personal-only in v1 and defers Team routing", async () => {
  const h = harness();
  await sessionsImport(h.ctx, payload);
  assert.equal(h.rows("SELECT destinationScope FROM import_conversation")[0]?.destinationScope, "personal");
  await assert.rejects(
    sessionsImport(h.ctx, { ...payload, sourceKey: "codex:team-refused", destination: { kind: "team" } }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  await assert.rejects(
    sessionsImport(h.ctx, {
      ...payload,
      sourceKey: "codex:team-confirmed",
      destination: { kind: "team", spaceId: "spc_importtest", confirmedAt: 1_760_000_000_002 },
    }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
});

test("concurrent confirmed imports of one source produce one archive and one copy of each message", async () => {
  const h = harness();
  const results = await Promise.all([sessionsImport(h.ctx, payload), sessionsImport(h.ctx, payload)]);
  assert.equal(h.rows("SELECT * FROM import_conversation").length, 1);
  assert.equal(h.rows("SELECT * FROM import_message").length, payload.sessions[0]!.messages.length);
  assert.equal(results[0].sessions[0].conversationId, results[1].sessions[0].conversationId);
  assert.equal(results[0].imported + results[1].imported, 1);
});

test("session archive list and transcript are scoped to the owner and Space", async () => {
  const h = harness();
  const imported = await sessionsImport(h.ctx, payload);
  const conversationId = imported.sessions[0].conversationId;
  const listed = await sessionsList(h.ctx, {});
  assert.equal(listed.sessions.length, 1);
  const archive = await sessionsGet(h.ctx, { conversationId });
  assert.equal(archive.session.conversationId, conversationId);
  assert.deepEqual(
    archive.messages.map((m) => m.text),
    payload.sessions[0].messages.map((m) => m.text),
  );
  const other = h.as({ kind: "person", id: "usr_other" });
  assert.equal((await sessionsList(other, {})).sessions.length, 0);
  await assert.rejects(sessionsGet(other, { conversationId }), (e) => codeOf(e) === "validation.not_found");
  await assert.rejects(
    sessionsGet({ ...h.ctx, space: "spc_other" }, { conversationId }),
    (e) => codeOf(e) === "validation.not_found",
  );
});

test("session import rejects a Team node before persisting personal history", async () => {
  const h = harness();
  h.world.handlers["spaces.matrix"] = () => ({ kind: "team", features: [] });
  await assert.rejects(sessionsImport(h.ctx, payload), (e) => codeOf(e) === "validation.precondition_failed");
  assert.equal(h.rows("SELECT * FROM import_conversation").length, 0);
});

test("session project calls carry the required idempotency key in input and continuation receives history", async () => {
  const h = harness();
  const create = h.world.handlers["projects.create"]!;
  h.world.handlers["projects.create"] = (input, opts) => {
    assert.equal(typeof input.idempotencyKey, "string", "the gateway validates input, not CallOpts");
    return create(input, opts);
  };
  const imported = await sessionsImport(h.ctx, payload);
  const continued = await sessionsContinue(h.ctx, {
    conversationId: imported.sessions[0].conversationId,
    destinationSpaceId: h.ctx.space,
    destinationScope: "personal",
    agentId: "agt_intake",
  });
  assert.match(h.only("chat.start")[0].input.first, /Ship the release/);
  const listed = ((await sessionsList(h.ctx, {})) as { sessions: { title: string }[] }).sessions[0]!;
  assert.equal(h.only("chat.start")[0].input.title, listed.title, "the continued chat keeps the name the old one has in the list");
  assert.deepEqual(
    h.only("projects.file_chat").map((call) => call.input),
    [{ projectId: imported.sessions[0].destination.projectId, threadId: continued.threadId }],
    "the continued chat is visible inside its imported repository Project",
  );
  const reopened = await sessionsContinue(h.ctx, {
    conversationId: imported.sessions[0].conversationId,
    destinationSpaceId: h.ctx.space,
    destinationScope: "personal",
    agentId: "agt_intake",
  });
  assert.equal(reopened.threadId, continued.threadId);
  assert.equal(h.only("chat.start").length, 1, "continuation remains idempotent");
  assert.equal(
    h.only("projects.file_chat").length,
    2,
    "reopening repairs Project filing if an earlier attempt was interrupted",
  );
});

test("tool calls are stored with their message, cleaned and bounded, listed by sessions.get, and carried into a continued chat as lines", async () => {
  const h = harness();
  const secret = ["ghp_", "fixtureOnlyPrivateToken0123456789abcd"].join("");
  const withTools = {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        messages: [
          { sourceMessageId: "u", role: "user" as const, text: "Fix it", at: 1 },
          {
            sourceMessageId: "a",
            role: "assistant" as const,
            text: "",
            at: 2,
            tools: [
              {
                id: "t1",
                name: "Bash",
                summary: `Run npm test TOKEN=${secret}`,
                ok: false,
                output: `FAIL\nAPI_KEY=${secret}`,
              },
              { id: "t2", name: "Edit", summary: "Edit src/a.ts" },
              { nope: true } as never,
            ],
          },
        ],
      },
    ],
  };
  await sessionsImport(h.ctx, withTools);
  const stored = JSON.stringify(h.rows("SELECT * FROM import_message_tool"));
  assert.ok(!stored.includes(secret));
  assert.equal(h.rows("SELECT * FROM import_message_tool").length, 2, "the malformed entry is dropped");
  const list = (await sessionsList(h.ctx, {})) as { sessions: Array<{ conversationId: string }> };
  const got = (await sessionsGet(h.ctx, { conversationId: list.sessions[0]!.conversationId })) as {
    messages: Array<{ text: string; tools?: Array<{ name: string; ok?: boolean }> }>;
  };
  assert.equal(got.messages[1]!.text, "");
  assert.deepEqual(
    got.messages[1]!.tools!.map((t) => [t.name, t.ok]),
    [
      ["Bash", false],
      ["Edit", undefined],
    ],
  );
  assert.equal(got.messages[0]!.tools, undefined);
  const cont = (await sessionsContinue(h.ctx, {
    conversationId: list.sessions[0]!.conversationId,
    destinationSpaceId: h.ctx.space,
    destinationScope: "personal",
    agentId: "agt_x",
  })) as { threadId: string };
  const start = h.only("chat.start")[0]!.input as { first: string };
  assert.match(start.first, /\[tool Run npm test.*, failed\]/);
  assert.match(start.first, /\[tool Edit src\/a\.ts\]/);
  assert.ok(cont.threadId);
});

test("a later import fills in the tool calls of a message that was first imported as words only, and never rewrites ones it has", async () => {
  const h = harness();
  const base = {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        messages: [{ sourceMessageId: "a", role: "assistant" as const, text: "Looking", at: 1 }],
      },
    ],
  };
  await sessionsImport(h.ctx, base);
  assert.equal(h.rows("SELECT * FROM import_message_tool").length, 0);
  const withTool = {
    ...base,
    sessions: [
      {
        ...base.sessions[0]!,
        messages: [{ ...base.sessions[0]!.messages[0]!, tools: [{ id: "t", name: "Read", summary: "Read a.ts" }] }],
      },
    ],
  };
  await sessionsImport(h.ctx, withTool);
  assert.equal(h.rows("SELECT summary FROM import_message_tool")[0]?.summary, "Read a.ts");
  await sessionsImport(h.ctx, {
    ...withTool,
    sessions: [
      {
        ...withTool.sessions[0]!,
        messages: [{ ...withTool.sessions[0]!.messages[0]!, tools: [{ id: "t", name: "Read", summary: "Changed" }] }],
      },
    ],
  });
  assert.equal(h.rows("SELECT summary FROM import_message_tool")[0]?.summary, "Read a.ts");
});

test("only an assistant message carries tool calls", async () => {
  const h = harness();
  const bad = {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        messages: [
          {
            sourceMessageId: "u",
            role: "user" as const,
            text: "hi",
            at: 1,
            tools: [{ id: "t", name: "Bash", summary: "x" }],
          },
        ],
      },
    ],
  };
  await assert.rejects(sessionsImport(h.ctx, bad), (e: unknown) => /tool calls/.test(JSON.stringify(e)));
});

type Archive = { conversationId: string; title: string; archived?: boolean };
const firstId = async (ctx: Parameters<typeof sessionsImport>[0], p: unknown): Promise<string> =>
  ((await sessionsImport(ctx, p as never)) as { sessions: Array<{ conversationId: string }> }).sessions[0]!
    .conversationId;
const listed = async (ctx: Parameters<typeof sessionsList>[0]): Promise<Archive[]> =>
  ((await sessionsList(ctx, {})) as { sessions: Archive[] }).sessions;
const got = async (ctx: Parameters<typeof sessionsGet>[0], conversationId: string) =>
  (await sessionsGet(ctx, { conversationId })) as { session: Archive; messages: unknown[] };

test("sessions.rename changes only the title shown: the transcript and the source title stay, the source title back clears it, and a later import keeps it", async () => {
  const h = harness();
  const conversationId = await firstId(h.ctx, payload);
  const before = JSON.stringify(h.rows("SELECT * FROM import_message ORDER BY sourceMessageId"));
  h.clear();
  const out = (await sessionsRename(h.ctx, { conversationId, title: "  Release\n notes " })) as {
    session: { title: string };
  };
  assert.equal(out.session.title, "Release notes", "spaces and line breaks fold");
  assert.equal((await listed(h.ctx))[0]!.title, "Release notes");
  assert.equal((await got(h.ctx, conversationId)).session.title, "Release notes");
  assert.deepEqual(
    h.rows("SELECT title, shownTitle, immutable FROM import_conversation"),
    [{ title: "Release work", shownTitle: "Release notes", immutable: 1 }],
    "the source title is kept",
  );
  assert.equal(
    JSON.stringify(h.rows("SELECT * FROM import_message ORDER BY sourceMessageId")),
    before,
    "the transcript is untouched",
  );
  assert.deepEqual(h.names(), ["sessions.renamed"]);
  assert.deepEqual(h.named("sessions.renamed")[0]!.payload, { conversationId }, "the event carries no title");
  await sessionsRename(h.ctx, { conversationId, title: "Release notes" });
  assert.equal(h.names().length, 1, "the same title again changes nothing");
  await sessionsImport(h.ctx, { ...payload, sessions: [{ ...payload.sessions[0]!, title: "Renamed at the source" }] });
  assert.equal(
    (await listed(h.ctx))[0]!.title,
    "Release notes",
    "a later import never overwrites the name the owner gave",
  );
  await sessionsRename(h.ctx, { conversationId, title: "Release work" });
  assert.deepEqual(
    h.rows("SELECT shownTitle FROM import_conversation"),
    [{ shownTitle: null }],
    "the source title back clears the owner's own",
  );
  await assert.rejects(
    sessionsRename(h.ctx, { conversationId, title: " " }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  await assert.rejects(
    sessionsRename(h.ctx, { conversationId, title: "x".repeat(201) }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  await assert.rejects(
    sessionsRename(h.as({ kind: "person", id: "usr_maya" }), { conversationId, title: "Mine" }),
    (e) => codeOf(e) === "validation.not_found",
    "owner-only",
  );
});

test("sessions.archive moves a session to the Archived list and back; asking for the state it is in changes nothing", async () => {
  const h = harness();
  const conversationId = await firstId(h.ctx, payload);
  h.clear();
  assert.deepEqual(await sessionsArchive(h.ctx, { conversationId }), { archived: true });
  assert.equal((await listed(h.ctx))[0]!.archived, true, "still listed, marked archived");
  assert.equal((await got(h.ctx, conversationId)).messages.length, 2, "the transcript still opens");
  assert.deepEqual(await sessionsArchive(h.ctx, { conversationId }), { archived: true });
  assert.deepEqual(h.names(), ["sessions.archived"], "archiving twice is one change");
  assert.deepEqual(await sessionsArchive(h.ctx, { conversationId, unarchive: true }), { archived: false });
  assert.equal("archived" in (await listed(h.ctx))[0]!, false, "back in the list");
  assert.deepEqual(
    h.named("sessions.archived").map((e) => e.payload),
    [
      { conversationId, archived: true },
      { conversationId, archived: false },
    ],
  );
  await assert.rejects(
    sessionsArchive(h.as({ kind: "person", id: "usr_maya" }), { conversationId }),
    (e) => codeOf(e) === "validation.not_found",
    "owner-only",
  );
});

test("sessions.delete removes the imported copy, keeps the continued chat, never touches the computer, and a later import does not bring it back", async () => {
  const h = harness();
  const withTool = {
    ...payload,
    sessions: [
      {
        ...payload.sessions[0]!,
        messages: [
          ...payload.sessions[0]!.messages,
          {
            sourceMessageId: "m3",
            role: "assistant" as const,
            text: "Ran it",
            at: 1_760_000_000_003,
            tools: [{ id: "t1", name: "Bash", summary: "Run npm test" }],
          },
        ],
      },
    ],
  };
  const conversationId = await firstId(h.ctx, withTool);
  await sessionsImport(h.ctx, {
    ...withTool,
    sessions: [
      { ...withTool.sessions[0]!, messages: [{ ...withTool.sessions[0]!.messages[0]!, text: "Changed outside Vyre" }] },
    ],
  });
  const continued = (await sessionsContinue(h.ctx, {
    conversationId,
    destinationSpaceId: h.ctx.space,
    destinationScope: "personal",
    agentId: "agt_intake",
  })) as { threadId: string };
  await sessionsRename(h.ctx, { conversationId, title: "Mine" });
  await sessionsArchive(h.ctx, { conversationId });
  await assert.rejects(
    sessionsDelete(h.as({ kind: "person", id: "usr_maya" }), { conversationId }),
    (e) => codeOf(e) === "validation.not_found",
    "owner-only",
  );
  h.clear();
  assert.deepEqual(await sessionsDelete(h.ctx, { conversationId }), { deleted: true });
  assert.deepEqual(
    h.calls.map((c) => c.cap).filter((c) => c !== "spaces.matrix"),
    [],
    "no other module is asked to change anything: the continued chat is not deleted and nothing on the computer is touched",
  );
  assert.equal(h.rows("SELECT * FROM import_message").length, 0, "the copied messages are gone");
  assert.equal(h.rows("SELECT * FROM import_message_tool").length, 0, "and their tool calls");
  assert.equal(h.rows("SELECT * FROM import_session_conflict").length, 0, "and the conflicts");
  assert.deepEqual(
    h.rows("SELECT title, shownTitle, continuedThreadId FROM import_conversation"),
    [{ title: null, shownTitle: null, continuedThreadId: continued.threadId }],
    "only a tombstone stays",
  );
  assert.deepEqual(
    h.named("sessions.deleted").map((e) => e.payload),
    [{ conversationId }],
  );
  assert.equal((await listed(h.ctx)).length, 0);
  await assert.rejects(sessionsGet(h.ctx, { conversationId }), (e) => codeOf(e) === "validation.not_found");
  await assert.rejects(
    sessionsContinue(h.ctx, {
      conversationId,
      destinationSpaceId: h.ctx.space,
      destinationScope: "personal",
      agentId: "agt_intake",
    }),
    (e) => codeOf(e) === "validation.not_found",
  );
  await assert.rejects(
    sessionsRename(h.ctx, { conversationId, title: "Again" }),
    (e) => codeOf(e) === "validation.not_found",
  );
  await assert.rejects(sessionsArchive(h.ctx, { conversationId }), (e) => codeOf(e) === "validation.not_found");
  assert.deepEqual(
    await sessionsDelete(h.ctx, { conversationId }),
    { deleted: true },
    "a second delete answers the same",
  );
  assert.equal(h.named("sessions.deleted").length, 1, "and changes nothing");
  const again = await sessionsImport(h.ctx, withTool);
  assert.deepEqual(
    again,
    { imported: 0, updated: 0, sessions: [] },
    "a later import of the same source session skips it",
  );
  assert.equal(h.rows("SELECT * FROM import_message").length, 0);
  assert.equal((await listed(h.ctx)).length, 0);
  const other = (await sessionsImport(h.ctx, {
    ...payload,
    sessions: [{ ...payload.sessions[0]!, sourceSessionId: "rollout-222" }],
  })) as { imported: number };
  assert.equal(other.imported, 1, "other sessions of the same source still import");
});

test("an agent can not remove a brought chat", async () => {
  const h = harness();
  const created = (await sessionsImport(h.ctx, payload)) as { sessions: { conversationId: string }[] };
  const conversationId = created.sessions[0]!.conversationId;
  await assert.rejects(
    sessionsDelete(h.as({ kind: "agent", id: "agt_intake" }), { conversationId }),
    (e) => codeOf(e) === "permission.role_lacks_permission",
  );
  assert.ok(h.rows("SELECT * FROM import_message").length > 0);
});

test("a Space that takes no chats refuses them before any of their words are read", async () => {
  const h = harness();
  h.world.handlers["spaces.matrix"] = () => ({ kind: "team", features: [] });
  let reads = 0;
  const session = {
    sourceSessionId: "s",
    startedAt: 1,
    messages: [
      {
        sourceMessageId: "m",
        role: "user",
        at: 1,
        get text() {
          reads++;
          return "words";
        },
      },
    ],
  };
  await assert.rejects(sessionsImport(h.ctx, { ...payload, sessions: [session] }));
  assert.equal(reads, 0);
});

interface Brought {
  sessions: Array<{ conversationId: string; destination: { kind: "project"; projectId: string } | { kind: "imported_sessions" } }>;
}

/** One chat from each folder, brought in one after another; what became of each, and the names of the projects made. */
async function fromFolders(...repos: Array<{ root: string; remote?: string }>) {
  const h = harness();
  const went: string[] = [];
  for (const [i, repo] of repos.entries()) {
    const r = (await sessionsImport(h.ctx, {
      ...payload,
      sessions: [{ ...payload.sessions[0]!, sourceSessionId: `chat-${i}`, repo }],
    })) as Brought;
    const d = r.sessions[0]!.destination;
    went.push(d.kind === "project" ? d.projectId : "loose");
  }
  return { went, titles: h.only("projects.create").map((c) => String(c.input.title)) };
}

test("a folder that was never put on a git host is a project of its own, and its later chats join it", async () => {
  const { went, titles } = await fromFolders({ root: "/Users/dana/Work/shop" }, { root: "/Users/dana/Work/shop/" });
  assert.deepEqual(titles, ["shop"]);
  assert.notEqual(went[0], "loose");
  assert.equal(went[1], went[0]);
});

test("the home folder, a temporary folder and an app's own sandbox are not projects, with or without a remote", async () => {
  const roots = [
    "/",
    "/Users/dana",
    "/Users/dana/",
    "/home/dana",
    "/root",
    "C:\\Users\\dana",
    "/tmp/x",
    "/private/tmp/x",
    "/var/folders/ab/x",
    "/sessions/brave-fox",
  ];
  const { went, titles } = await fromFolders(
    ...roots.flatMap((root) => [{ root }, { root, remote: "git@github.com:acme/dotfiles.git" }]),
  );
  assert.deepEqual([...new Set(went)], ["loose"]);
  assert.deepEqual(titles, []);
});

test("a folder below a Linux or Windows home is a project", async () => {
  const { titles } = await fromFolders({ root: "/home/dana/shop" }, { root: "C:\\Users\\dana\\site" });
  assert.deepEqual(titles, ["shop", "site"]);
});

test("a copy that Claude Code made to work in belongs to its project", async () => {
  for (const remote of [{}, { remote: "git@github.com:acme/shop.git" }]) {
    const { went, titles } = await fromFolders(
      { root: "/Users/dana/Work/shop", ...remote },
      { root: "/Users/dana/Work/shop/.claude/worktrees/fix-1", ...remote },
    );
    assert.equal(went[1], went[0]);
    assert.deepEqual(titles, ["shop"]);
  }
});

test("two folders with one name are two projects that can be told apart", async () => {
  const { went, titles } = await fromFolders({ root: "/Users/dana/Work/site" }, { root: "/Users/dana/Private/site" });
  assert.notEqual(went[1], went[0]);
  assert.deepEqual(titles, ["site", "site (Private)"]);
});

test("a folder keeps its project when it gets a remote later, and when the remote is gone", async () => {
  const bare = { root: "/Users/dana/Work/shop" };
  const hosted = { ...bare, remote: "git@github.com:acme/shop.git" };
  for (const pair of [
    [bare, hosted],
    [hosted, bare],
  ]) {
    const { went, titles } = await fromFolders(...pair);
    assert.equal(went[1], went[0]);
    assert.equal(titles.length, 1);
  }
});

test("the general folders everybody has, temporary folders and Claude Code's own settings are not projects", async () => {
  const roots = [
    "/Users/dana/Desktop",
    "/Users/dana/Downloads/",
    "/home/dana/Documents",
    "/Users/dana/.claude",
    "/Users/dana/.claude/skills",
    "/root/Downloads",
    "C:\\Users\\dana\\Desktop",
    "C:/Users/dana",
    "C:\\Users\\dana\\AppData\\Local\\Temp\\x1",
    "C:\\Temp\\x",
    "D:\\",
  ];
  const { went, titles } = await fromFolders(...roots.map((root) => ({ root })));
  assert.deepEqual([...new Set(went)], ["loose"]);
  assert.deepEqual(titles, []);
});

test("a folder inside a general folder, and one that only shares its name, are projects", async () => {
  const { titles } = await fromFolders(
    { root: "/Users/dana/Documents/shop" },
    { root: "C:\\Users\\dana\\Desktop\\site" },
    { root: "/Users/dana/Work/Downloads" },
    { root: "/Users/dana/Work/temp" },
  );
  assert.deepEqual(titles, ["shop", "site", "Downloads", "temp"]);
});

test("folders that share their name and the name of the folder they are in still get names of their own", async () => {
  const { titles } = await fromFolders(
    { root: "/Users/dana/a/x/site" },
    { root: "/Users/dana/b/x/site" },
    { root: "/Users/dana/c/x/site" },
  );
  assert.deepEqual(titles, ["site", "site (b/x)", "site (c/x)"]);
});

test("one folder that had two repositories of one name gives two names", async () => {
  const root = "/Users/dana/Work/shop";
  const { titles } = await fromFolders(
    { root, remote: "git@github.com:acme/shop.git" },
    { root, remote: "git@github.com:other/shop.git" },
  );
  assert.equal(new Set(titles).size, 2);
});

/** A chat brought in with no folder, continued, and then found again with its folder. `folderId` is where the continued chat stands by then. */
async function folderLater(folderId?: string, get?: () => unknown) {
  const h = harness();
  h.world.handlers["threads.get"] = get ?? ((i) => ({ thread: { threadId: i.threadId, folderId } }));
  const one = async (repo?: { root: string }) =>
    (await sessionsImport(h.ctx, { ...payload, sessions: [{ ...payload.sessions[0]!, repo }] })) as Brought;
  const first = (await one()).sessions[0]!;
  assert.equal(first.destination.kind, "imported_sessions");
  const { threadId } = (await sessionsContinue(h.ctx, {
    conversationId: first.conversationId,
    destinationScope: "personal",
    destinationSpaceId: SPACE,
    agentId: "agt_helper",
  })) as { threadId: string };
  const again = await one({ root: "/Users/dana/Work/shop" });
  return { h, first, threadId, again, filed: h.only("projects.file_chat").map((c) => c.input) };
}

test("a chat that came in without a project joins it once its folder is known, with the chat continued from it", async () => {
  const { h, first, threadId, again, filed } = await folderLater();
  const now = again.sessions[0]!;
  assert.equal(now.conversationId, first.conversationId);
  assert.ok(now.destination.kind === "project");
  assert.deepEqual(filed, [{ projectId: now.destination.projectId, threadId }]);
  const [row] = h.rows("SELECT projectId, destinationKind, identityKey FROM import_conversation");
  assert.deepEqual(
    { ...row },
    { projectId: now.destination.projectId, destinationKind: "project", identityKey: "folder|/Users/dana/Work/shop" },
  );
});

test("a continued chat that its owner put in a folder stays there", async () => {
  const { again, filed } = await folderLater("fld_mine");
  assert.equal(again.sessions[0]!.destination.kind, "project");
  assert.deepEqual(filed, []);
});

test("a continued chat that is gone does not stop the import", async () => {
  const { again, filed } = await folderLater(undefined, () => {
    throw Object.assign(new Error("gone"), { error: { code: "validation.not_found", message: "gone" } });
  });
  assert.equal(again.sessions[0]!.destination.kind, "project");
  assert.deepEqual(filed, []);
});

test("an archived project keeps the old chat, the live chat stays where it is, and the import goes on", async () => {
  const h = harness();
  h.world.handlers["threads.get"] = (i) => ({ thread: { threadId: i.threadId } });
  const chat = (n: string, root?: string) => ({ ...payload.sessions[0]!, sourceSessionId: n, ...(root ? { repo: { root } } : { repo: undefined }) });
  const bring = async (...sessions: unknown[]) => (await sessionsImport(h.ctx, { ...payload, sessions })) as Brought;
  const first = (await bring(chat("one"))).sessions[0]!;
  await sessionsContinue(h.ctx, { conversationId: first.conversationId, destinationScope: "personal", destinationSpaceId: SPACE, agentId: "agt_helper" });
  h.world.handlers["projects.file_chat"] = () => {
    throw Object.assign(new Error("archived"), { error: { code: "validation.precondition_failed", message: "archived" } });
  };
  const again = await bring(chat("one", "/Users/dana/Work/shop"), chat("two", "/Users/dana/Work/shop"));
  assert.deepEqual(again.sessions.map((s) => s.destination.kind), ["project", "project"]);
});

test("a project in the trash takes no old chats: they come in without one, and join it when it is back", async () => {
  const h = harness();
  const chat = (n: string) => ({ ...payload.sessions[0]!, sourceSessionId: n, repo: { root: "/Users/dana/Work/shop" } });
  const bring = async (n: string) => ((await sessionsImport(h.ctx, { ...payload, sessions: [chat(n)] })) as Brought).sessions[0]!.destination;
  const before = await bring("one");
  assert.ok(before.kind === "project");
  const there = h.world.handlers["projects.get"]!;
  h.world.handlers["projects.get"] = () => {
    throw Object.assign(new Error("gone"), { error: { code: "validation.not_found", message: "gone" } });
  };
  assert.equal((await bring("two")).kind, "imported_sessions");
  h.world.handlers["projects.get"] = there;
  const back = await bring("two");
  assert.ok(back.kind === "project");
  assert.equal(back.projectId, before.projectId);
  assert.equal(h.only("projects.create").length, 1);
});

test("a very long old chat: the agent is told where its part begins, and reads everything before it in pages, only for its owner", async () => {
  const h = harness();
  const said = (n: number) => `Line ${n}. ${"word ".repeat(200)}`.trim();
  const messages = Array.from({ length: 200 }, (_, i) => ({ sourceMessageId: `m${i + 1}`, role: "user" as const, text: said(i + 1), at: i + 1 }));
  const { sessions } = (await sessionsImport(h.ctx, { ...payload, sessions: [{ ...payload.sessions[0]!, messages }] })) as { sessions: { conversationId: string }[] };
  const conversationId = sessions[0]!.conversationId;
  await sessionsContinue(h.ctx, { conversationId, destinationSpaceId: SPACE, destinationScope: "personal", agentId: "agt_test" });
  const first = String((h.calls.find((c) => c.cap === "chat.start")!.input as { first: string }).first);
  const told = /only the last part[^]*conversationId "(isc_\w+)" and before (\d+)/.exec(first);
  assert.ok(told, first.slice(0, 600));
  assert.equal(told[1], conversationId);

  type Page = { messages: { text: string }[]; before?: number };
  const read: string[] = [];
  let before: number | undefined = Number(told[2]);
  let pages = 0;
  while (before !== undefined) {
    const page = (await sessionsGet(h.ctx, { conversationId, before })) as Page;
    assert.ok(JSON.stringify(page.messages).length < 25_000, "a page is short enough for an agent to read whole");
    read.unshift(...page.messages.map((m) => m.text));
    before = page.before;
    pages++;
    assert.ok(pages < 50, "the pages come to an end");
  }
  assert.ok(pages > 1);
  assert.deepEqual(read, messages.slice(0, read.length).map((m) => m.text), "from the first message on, none twice and none missing");
  assert.ok(first.includes(`user: Line ${read.length + 1}. `), "the next message is the first one the agent has whole");
  assert.equal(((await sessionsGet(h.ctx, { conversationId })) as Page).messages.length, 200, "without a place to start the whole chat comes, as before");
  await assert.rejects(
    async () => sessionsGet({ ...h.ctx, actingFor: "usr_other" }, { conversationId, before: 50 }),
    (e) => codeOf(e) === "validation.not_found",
  );
});

test("one old message longer than a page still comes, and the pages go on before it", async () => {
  const h = harness();
  const messages = ["First words", "x".repeat(40_000), "Last words"].map((text, i) => ({ sourceMessageId: `m${i}`, role: "user" as const, text, at: i + 1 }));
  const { sessions } = (await sessionsImport(h.ctx, { ...payload, sessions: [{ ...payload.sessions[0]!, messages }] })) as { sessions: { conversationId: string }[] };
  const read = async (before: number) => {
    const page = (await sessionsGet(h.ctx, { conversationId: sessions[0]!.conversationId, before })) as { messages: { text: string }[]; before?: number };
    return [page.messages.map((m) => m.text.length), page.before];
  };
  assert.deepEqual(await read(4), [[10], 3]);
  assert.deepEqual(await read(3), [[40_000], 2]);
  assert.deepEqual(await read(2), [[11], undefined]);
});

test("a page of an old chat is for an agent: a key that an older import kept is cut, and what a tool printed is left out", async () => {
  const h = harness();
  const messages = [{ sourceMessageId: "m1", role: "assistant" as const, text: "Hello", at: 1, tools: [{ id: "t1", name: "Bash", summary: "Ran the build", ok: true, output: "printed ".repeat(200) }] }];
  const { sessions } = (await sessionsImport(h.ctx, { ...payload, sessions: [{ ...payload.sessions[0]!, messages }] })) as { sessions: { conversationId: string }[] };
  const conversationId = sessions[0]!.conversationId;
  h.ctx.db.run("UPDATE import_message SET text = ? WHERE conversationId = ?", "Use this:\nAPI_TOKEN=abc123verysecret", conversationId);
  const page = JSON.stringify(await sessionsGet(h.ctx, { conversationId, before: 2 }));
  assert.match(page, /API_TOKEN=[^]*Ran the build/);
  assert.doesNotMatch(page, /abc123verysecret|printed/);
  assert.match(JSON.stringify(await sessionsGet(h.ctx, { conversationId })), /printed/, "the person's own page still shows it");
});

/** Makes this harness answer projects.create as a box with no license code does, for as long as `refuse` says so. */
function noLicense(h: ReturnType<typeof harness>, refuse: () => boolean): void {
  type Call = NonNullable<typeof h.ctx.call>;
  const make = h.ctx.call!.bind(h.ctx) as Call;
  const call: Call = async (cap, input, opts) => {
    if (cap === "projects.create" && refuse()) throw Object.assign(new Error("no license"), { error: { code: "permission.license_required", message: "no license" } });
    return make(cap, input, opts);
  };
  h.ctx.call = call;
}

test("with no license code yet a chat from a folder still comes in, without a project, and joins one once it can be made", async () => {
  let licensed = false;
  const h = harness();
  noLicense(h, () => !licensed);
  const first = (await sessionsImport(h.ctx, payload)) as Brought & { imported: number };
  assert.equal(first.imported, 1);
  assert.equal(first.sessions[0]?.destination.kind, "imported_sessions");
  assert.equal(h.rows("SELECT * FROM import_project_binding").length, 0, "no project was made up");
  assert.deepEqual(h.rows("SELECT identityKey, waitingName FROM import_conversation"), [{ identityKey: "github.com/vyre-ai/vyre-v1|/work/vyre-v1", waitingName: "vyre-v1" }], "which folder it was is kept");
  licensed = true;
  const again = (await sessionsImport(h.ctx, payload)) as Brought & { imported: number };
  assert.equal(again.imported, 0, "the same chat is not brought twice");
  assert.equal(again.sessions[0]?.destination.kind, "project");
});

test("with no license code a folder's instructions are refused as that, not as a folder with no project", async () => {
  const h = harness();
  noLicense(h, () => true);
  const folder = { consent: { previewedAt: 1, confirmedAt: 2 }, repo: payload.sessions[0]!.repo, items: [{ kind: "instructions", name: "CLAUDE.md", text: "Be brief." }] };
  await assert.rejects(() => sessionsImportFolder(h.ctx, folder), (e: unknown) => (e as { error?: { code?: string } }).error?.code === "permission.license_required");
});

test("any other reason a project can not be made still fails the chat, so it is shown as not come", async () => {
  const h = harness();
  h.ctx.call = (async (cap: string) => {
    if (cap === "spaces.matrix") return { kind: "personal", features: [] };
    throw Object.assign(new Error("no room"), { error: { code: "permission.denied", message: "no room" } });
  }) as NonNullable<typeof h.ctx.call>;
  await assert.rejects(() => sessionsImport(h.ctx, payload), /no room/);
  assert.equal(h.rows("SELECT * FROM import_conversation").length, 0);
});

test("once there is a license code, the waiting chats go into their projects without reading the computer again, and only once", async () => {
  let licensed = false;
  const h = harness();
  noLicense(h, () => !licensed);
  const second = { ...payload.sessions[0]!, sourceSessionId: "rollout-112" };
  await sessionsImport(h.ctx, { ...payload, sessions: [payload.sessions[0]!, second] });
  assert.deepEqual(await sessionsFileWaiting(h.ctx), { filed: 0, waiting: 2 });
  licensed = true;
  assert.deepEqual(await sessionsFileWaiting(h.ctx), { filed: 2, waiting: 0 });
  const rows = h.rows("SELECT projectId, destinationKind, waitingName FROM import_conversation");
  assert.equal(new Set(rows.map((r) => r["projectId"])).size, 1, "one folder, one project");
  assert.ok(rows.every((r) => r["destinationKind"] === "project" && r["waitingName"] === null));
  assert.equal(h.rows("SELECT * FROM import_project_binding").length, 1);
  assert.deepEqual(await sessionsFileWaiting(h.ctx), { filed: 0, waiting: 0 });
});
