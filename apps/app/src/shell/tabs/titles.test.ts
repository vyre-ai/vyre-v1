// A tab on an item is named for the item.
import test from "node:test";
import assert from "node:assert/strict";
import { recordTitle, titleAsk, typeTitleAsk } from "./titles.ts";

test("each kind of item names its tab from the read that knows it", () => {
  assert.deepEqual(titleAsk({ type: "automation", id: "aut_1" })?.input, { automationId: "aut_1" });
  assert.equal(
    titleAsk({ type: "automation", id: "a" })?.name({ automation: { name: "Weekly digest" } }),
    "Weekly digest",
  );
  assert.deepEqual(
    titleAsk({ type: "record", id: "r1" }, { type: "contact" })?.input,
    { type: "contact", recordId: "r1" },
    "a record is read by its type and id",
  );
  assert.equal(titleAsk({ type: "record", id: "r" }), null, "a record with no type in its hash keeps the place name");
  assert.equal(
    titleAsk({ type: "record", id: "r" }, { type: "contact" })?.name({
      record: { fields: { name: "Elena Rivera", email: "e@x" } },
    }),
    "Elena Rivera",
  );
  assert.equal(
    titleAsk({ type: "file", id: "f" })?.name({ file: { name: "Okafor medical summary.md" } }),
    "Okafor medical summary.md",
  );
  assert.equal(
    titleAsk({ type: "task", id: "t" })?.name({ task: { title: "Send the retainer" } }),
    "Send the retainer",
  );
  assert.equal(
    titleAsk({ type: "chat", id: "c" })?.name({ thread: { title: "Weekly pipeline summary" } }),
    "Weekly pipeline summary",
  );
  assert.equal(titleAsk({ type: "unknown", id: "x" }), null, "a subject with no name to read keeps the place's name");
  assert.equal(
    titleAsk({ type: "automation", id: "a" })?.name({ automation: {} }),
    null,
    "no name yet: the place's name stays",
  );
});

test("a record is named by its name, else its title, else its first text", () => {
  assert.equal(recordTitle({ title: "Rivera retainer", name: "" }), "Rivera retainer");
  assert.equal(recordTitle({ count: 3, note: "First note" }), "First note");
  assert.equal(recordTitle(null), null);
});

test("a Records tab on a type is named for the type: its plural, else its title; other places and no type keep the place name", () => {
  const ask = typeTitleAsk("records", { type: "company" })!;
  assert.equal(ask.cap, "schema.types.list");
  assert.equal(
    ask.name({
      types: [
        { key: "contact", plural: "Contacts", title: "Contact" },
        { key: "company", plural: "Companies", title: "Company" },
      ],
    }),
    "Companies",
  );
  assert.equal(ask.name({ types: [{ key: "company", title: "Company" }] }), "Company");
  assert.equal(ask.name({ types: [] }), null);
  assert.equal(typeTitleAsk("files", { type: "company" }), null);
  assert.equal(typeTitleAsk("records", {}), null);
});

test("a chat's tab carries the chat's one name: the person for a direct message, the title, else who is in it", async () => {
  const ask = titleAsk({ type: "chat", id: "thr_1" })!;
  const calls = async (cap: string): Promise<unknown> =>
    cap === "agents.list"
      ? { agents: [{ agentId: "agt_dex", name: "Dex" }] }
      : {
          principals: [
            { id: "usr_aliza", name: "Aliza" },
            { id: "usr_me", name: "Me" },
          ],
        };
  const resolve = (thread: Record<string, unknown>) => ask.resolve!({ thread }, calls, "usr_me");
  assert.equal(
    await resolve({
      kind: "chat",
      title: "Heyy",
      agents: [],
      members: [
        { kind: "person", id: "usr_me" },
        { kind: "person", id: "usr_aliza" },
      ],
    }),
    "Aliza",
  );
  assert.equal(
    await resolve({ kind: "chat", agents: [{ agentId: "agt_dex" }], members: [{ kind: "person", id: "usr_me" }] }),
    "Dex",
  );
  assert.equal(
    await resolve({
      kind: "chat",
      agents: [{ agentId: "agt_dex" }],
      members: [
        { kind: "person", id: "usr_me" },
        { kind: "person", id: "usr_aliza" },
      ],
    }),
    "Dex and Aliza",
  );
  assert.equal(
    await resolve({ kind: "chat", title: "GHL onboarding goal", agents: [{ agentId: "agt_dex" }], members: [] }),
    "GHL onboarding goal",
  );
  assert.equal(
    ask.name({ thread: { title: "New chat" } }) ?? ask.empty,
    "New chat",
    "until the names arrive the tab says New chat (the ask's empty name)",
  );
});

test("a tab opened on an artifact is named for the artifact", () => {
  const ask = titleAsk({ type: "artifact", id: "sit_1" })!;
  assert.equal(ask.cap, "sites.get");
  assert.deepEqual(ask.input, { siteId: "sit_1" });
  assert.equal(ask.name({ site: { siteId: "sit_1", name: "Pricing comparison" } }), "Pricing comparison");
  assert.equal(ask.name({ site: {} }), null);
});

test("a chat tab whose chat the person cannot open says Chats, not New chat; a transient failure renames nothing and is asked again", async () => {
  const { followTitle, askForHash, REFUSED_CHAT_TAB } = await import("./titles.ts");
  const ask = askForHash("chats", "subject=thread:thr_x")!;
  const run = async (err: unknown): Promise<string> => {
    let got = "";
    const stop = followTitle(
      { call: () => Promise.reject(err), hooks: { capQuery: () => ({ subscribe: () => () => undefined }) } } as never,
      ask,
      (t) => {
        got = t;
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    stop();
    return got;
  };
  assert.equal(REFUSED_CHAT_TAB, "Chats");
  assert.equal(await run(Object.assign(new Error("x"), { code: "validation.not_found" })), "Chats");
  assert.equal(await run(Object.assign(new Error("x"), { code: "permission.no_grant" })), "Chats");
  // a read that only failed is "unknown yet": the tab keeps the name it has (never "Chats", never a blank "New chat") and the read is asked again
  assert.equal(await run(Object.assign(new Error("x"), { code: "timeout" })), "");
});

test("a second refused chat reuses the one refusal tab; the place's own Chats tab is never taken for one", async () => {
  const { staleRefusalTab } = await import("./titles.ts");
  const place = { key: "chats", title: "Chats", hash: "", pinned: true };
  const a = { key: "chats#a", title: "Chats", hash: "subject=thread:a" },
    b = { key: "chats#b", title: "Chats", hash: "subject=thread:b" };
  const real = { key: "chats#r", title: "Launch plan", hash: "subject=thread:r" };
  assert.equal(
    staleRefusalTab([place, real, a], "chats#a", "chats#a"),
    null,
    "the first refusal has nothing to replace",
  );
  assert.equal(staleRefusalTab([place, a, real, b], "chats#b", "chats#b"), "chats#a", "the older refusal tab closes");
  assert.equal(
    staleRefusalTab([place, a, b], "chats#b", "chats#a"),
    "chats#b",
    "when the older one is on screen, the new one goes instead",
  );
  assert.equal(
    staleRefusalTab([place, real, b], "chats#b", "chats#b"),
    null,
    "a named chat and the place tab are not refusals",
  );
});

test("a Console page opened in its own tab is named for where it is, not for the Console", async () => {
  const { consoleTabAsk } = await import("./titles.ts");
  const ask = consoleTabAsk("console", { page: "machines~srv_1" });
  assert.equal(ask?.name(null), "Console, Computers");
  assert.equal(consoleTabAsk("console", { page: "sessions" })?.name(null), "Console, Security");
  assert.equal(consoleTabAsk("console", {}), null);
  assert.equal(consoleTabAsk("settings", { page: "machines" }), null);
  assert.equal(consoleTabAsk("console", { page: "no-such-page" }), null);
});
