// Vault ItemEnv and AddAnything, the pure part: a pasted .env parses to fields, one bare key is matched to its app by shape, JSON and links become fields, the Edit sheet's diff and
// update input, the masked .env block, and the list rules (dates, second line, handles, arrow steps). No renderer.
import test from "node:test";
import assert from "node:assert/strict";
import {
  MASK,
  diffEnv,
  diffWords,
  filterTemplates,
  fieldsFor,
  formatEnv,
  guessSecret,
  mergeFields,
  normalizeKey,
  parseEnv,
  rowsToText,
  templateById,
  textToRows,
  understandPaste,
  updateFromText,
} from "../itemenv/env.ts";
import {
  accessLine,
  agoLabel,
  countItems,
  handleFor,
  secondLine,
  stepIndex,
  usedLabel,
  visibleItems,
} from "../layout/model.ts";
import type { Item } from "../layout/model.ts";

const item = (o: Partial<Item> & { id: string; name: string }): Item => ({
  kind: "api_key",
  folderId: "fld_a",
  owner: "usr_a",
  scope: "shared",
  fieldKeys: [],
  handle: `#S_${o.name}`,
  spaceOnly: false,
  injectIntoDeployments: false,
  yourLevel: "manage",
  label: 0,
  createdAt: 0,
  updatedAt: 0,
  ...o,
});

test("paste parses KEY=value: quotes, export, comments, a trailing comment, bad lines skipped", () => {
  const { fields, skipped } = parseEnv(
    `# Northwind\nexport GHL_PIT="pit-abc 123"\nGHL_LOCATION_ID=nwLoc7Kq  # main site\n\nnot a line\n9BAD=1\nGHL_LOCATION_ID=nwLoc8`,
  );
  assert.deepEqual(
    fields.map((f) => [f.key, f.value]),
    [
      ["GHL_PIT", "pit-abc 123"],
      ["GHL_LOCATION_ID", "nwLoc8"],
    ],
    "a later line wins",
  );
  assert.equal(skipped, 2);
  assert.equal(fields[0]!.secret, true, "a PIT is secret");
  assert.equal(fields[1]!.secret, false, "an id is plain");
});

test("paste understanding: a .env becomes a field per line named by its prefix", () => {
  const u = understandPaste("STRIPE_SECRET_KEY=sk_live_abc123\nSTRIPE_WEBHOOK_SECRET=whsec_def456\n");
  assert.equal(u.shape, "env");
  assert.equal(u.itemKind, "env");
  assert.equal(u.name, "Stripe");
  assert.deepEqual(
    u.fields.map((f) => f.key),
    ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  );
  assert.match(u.note, /2 keys/);
});

test("paste understanding: one bare key is matched to its app by shape and named from its type", () => {
  const cases: [string, string, string][] = [
    ["sk_live_51NwFakeFakeFake00aa", "STRIPE_SECRET_KEY", "stripe"], // secret-scan: fake
    ["ghp_16C7e42F292c6912E7710c838347Ae178B4a", "GITHUB_TOKEN", "github"], // secret-scan: fake
    ["sk-ant-api03-abcdefghijklmnop", "ANTHROPIC_API_KEY", "anthropic"],
    ["sk-proj-Qm7Lx2Vd9aRt4Ne8Zb1WcKfG3hYjU6oP", "OPENAI_API_KEY", "openai"], // secret-scan: fake
    ["xoxb-123-456-abc", "SLACK_BOT_TOKEN", "slack"], // secret-scan: fake
    ["AC0123456789abcdef0123456789abcdef", "TWILIO_ACCOUNT_SID", "twilio"],
    ["pit-7c1e4a2b-90d1-4b9e-8a52-3e6d1f0aa417", "GHL_PIT", "highlevel"],
  ];
  for (const [value, key, template] of cases) {
    const u = understandPaste(value);
    assert.equal(u.shape, "key", value);
    assert.equal(u.template, template, value);
    assert.deepEqual(u.fields, [{ key, value, secret: true }], value);
  }
  const unknown = understandPaste("Zx81-unknown-shape-0001");
  assert.deepEqual(unknown.fields, [{ key: "API_KEY", value: "Zx81-unknown-shape-0001", secret: true }]);
  assert.equal(unknown.template, undefined);
});

test("paste understanding: JSON becomes keys from its top level, a link becomes URL, username and password", () => {
  const j = understandPaste(
    JSON.stringify({
      type: "service_account",
      project_id: "northwind-prod",
      private_key: "-----BEGIN-----",
      client_email: "bot@x.example",
      nested: { a: 1 },
    }),
  );
  assert.equal(j.shape, "json");
  assert.deepEqual(
    j.fields.map((f) => [f.key, f.secret]),
    [
      ["TYPE", false],
      ["PROJECT_ID", false],
      ["PRIVATE_KEY", true],
      ["CLIENT_EMAIL", false],
    ],
  );
  assert.equal(j.name, "Northwind-prod service account");
  const l = understandPaste("https://ops:Pw%21x@accounts.google.com/signin");
  assert.equal(l.shape, "url");
  assert.equal(l.itemKind, "login");
  assert.equal(l.name, "Accounts");
  assert.deepEqual(
    l.fields.map((f) => f.key),
    ["URL", "USERNAME", "PASSWORD"],
  );
  assert.equal(l.fields[0]!.value, "https://accounts.google.com/signin", "the password is not left in the URL field");
  assert.equal(l.fields[1]!.value, "ops");
  assert.equal(l.fields[2]!.value, "Pw!x");
  const db = understandPaste("postgres://app:pw@db.example.com:5432/prod");
  assert.deepEqual(
    db.fields.map((f) => [f.key, f.secret]),
    [["DATABASE_URL", true]],
  );
  assert.equal(understandPaste("   ").shape, "none");
  assert.equal(understandPaste("two words and more").shape, "text");
});

test("the Add form: templates, the reel filter keeps Custom first, a paste fills a template's fields", () => {
  assert.equal(filterTemplates("")[0]!.id, "custom");
  assert.deepEqual(
    filterTemplates("str").map((t) => t.id),
    ["custom", "stripe"],
  );
  const stripe = templateById("stripe")!;
  const form = fieldsFor(stripe);
  assert.deepEqual(
    form.map((f) => [f.key, f.value]),
    [
      ["STRIPE_SECRET_KEY", ""],
      ["STRIPE_WEBHOOK_SECRET", ""],
    ],
  );
  const merged = mergeFields(form, understandPaste("sk_live_abc123").fields);
  assert.equal(merged.length, 2, "the pasted key fills its row, no duplicate");
  assert.equal(merged.find((f) => f.key === "STRIPE_SECRET_KEY")!.value, "sk_live_abc123");
  assert.equal(normalizeKey("ghl location-id"), "GHL_LOCATION_ID");
  assert.equal(normalizeKey("9 lives"), "LIVES");
});

test("the .env block prints the mask unless a value was revealed", () => {
  const fields = [{ key: "GHL_PIT" }, { key: "GHL_LOCATION_ID" }];
  assert.equal(formatEnv(fields), `GHL_PIT=${MASK}\nGHL_LOCATION_ID=${MASK}`);
  assert.equal(formatEnv(fields, new Map([["GHL_LOCATION_ID", "nwLoc7"]])), `GHL_PIT=${MASK}\nGHL_LOCATION_ID=nwLoc7`);
  assert.equal(guessSecret("DATABASE_URL"), false);
  assert.equal(guessSecret("STRIPE_SECRET_KEY"), true);
  assert.equal(guessSecret("PASSWORD"), true);
});

test("Edit: the diff names what will be added, changed and removed; a masked value keeps the stored one", () => {
  const keys = ["GHL_PIT", "GHL_LOCATION_ID", "OLD_KEY"];
  const same = rowsToText(keys.map((key) => ({ key, value: "", secret: true })));
  assert.equal(same, keys.map((k) => `${k}=${MASK}`).join("\n"));
  assert.equal(diffWords(diffEnv(keys, same)), "No changes");
  const text = `GHL_PIT=pit-new\nGHL_LOCATION_ID=${MASK}\nGHL_PIPELINE_ID=pl_9f2c`;
  const d = diffEnv(keys, text);
  assert.deepEqual(d, { added: ["GHL_PIPELINE_ID"], changed: ["GHL_PIT"], removed: ["OLD_KEY"] });
  assert.equal(diffWords(d), "Add GHL_PIPELINE_ID · Change GHL_PIT · Remove OLD_KEY");
  const up = updateFromText(
    [
      { key: "GHL_PIT", secret: true },
      { key: "GHL_LOCATION_ID", secret: false },
      { key: "OLD_KEY", secret: true },
    ],
    text,
  );
  assert.deepEqual(up.fieldsRemove, ["OLD_KEY"]);
  assert.deepEqual(
    up.fieldsSet.map((f) => [f.key, f.value, f.secret]),
    [
      ["GHL_PIPELINE_ID", "pl_9f2c", false],
      ["GHL_PIT", "pit-new", true],
    ],
    "an existing key keeps its secret flag; a new id is plain",
  );
  const rows = textToRows(text, [{ key: "GHL_PIT", value: "", secret: true }]);
  assert.equal(rows[0]!.secret, true);
  assert.equal(
    updateFromText([], "NEW_KEY=").fieldsSet[0]!.value,
    "",
    "a new field with no value is saved empty, never the mask",
  );
});

test("list rules: used labels, history labels, the second line, handles and the access sentence", () => {
  const now = Date.UTC(2025, 9, 24, 10, 0, 0);
  const c = { now };
  assert.equal(usedLabel(now - 30_000, c), "Used just now");
  assert.equal(usedLabel(now - 14 * 60_000, c), "Used 14 min ago");
  assert.equal(usedLabel(now - 3 * 3_600_000, c), "Used 3 h ago");
  assert.equal(usedLabel(now - 30 * 3_600_000, c), "Used yesterday");
  assert.equal(usedLabel(now - 5 * 86_400_000, c), "Used 5 days ago");
  assert.equal(usedLabel(now - 40 * 86_400_000, c), "Used Sep 14");
  assert.equal(usedLabel(null, c), "Never used");
  assert.equal(usedLabel(undefined, c), "");
  assert.equal(agoLabel(now - 2 * 3_600_000, c), "2 h ago");
  assert.equal(
    secondLine(item({ id: "a", name: "GHL", fieldKeys: ["GHL_PIT", "GHL_LOCATION_ID"] })),
    "GHL_PIT · GHL_LOCATION_ID",
  );
  assert.equal(
    secondLine(item({ id: "b", name: "Forms", kind: "login", fieldKeys: ["USERNAME", "PASSWORD"] })),
    "Login · USERNAME · PASSWORD",
  );
  assert.equal(handleFor("Northwind", "Google service account"), "#Northwind_Google_service_account");
  assert.equal(handleFor("Northwind", "  "), "");
  assert.equal(
    accessLine(item({ id: "c", name: "x", scope: "mine", yourLevel: "manage" }), undefined),
    "Only you can use it · Mine",
  );
  assert.equal(
    accessLine(item({ id: "d", name: "x", yourLevel: "edit", spaceOnly: true }), {
      id: "fld_a",
      name: "Marketing",
      scope: "shared",
      owner: "u",
      itemCount: 1,
      whoCanExport: [],
      yourLevel: "manage",
    }),
    "You can change it · Shared › Marketing · Space only",
  );
});

test("sections, search and the arrow keys", () => {
  const items = [
    item({ id: "1", name: "Stripe", kind: "api_key", fieldKeys: ["STRIPE_SECRET_KEY"], lastUsedAt: 50 }),
    item({ id: "2", name: "Forms", kind: "login", fieldKeys: ["USERNAME"], lastUsedAt: 90 }),
    item({ id: "3", name: "Visa", kind: "card", scope: "mine", lastUsedAt: 10 }),
    item({ id: "4", name: "Claude", kind: "ai_subscription", scope: "mine" }),
  ];
  const c = countItems(items, new Set(), { total: 4, weak: 0, reused: 0, stale: 1, rotationDue: 1, items: [] }, 2);
  assert.deepEqual(
    [c.all, c.providers, c.keys, c.logins, c.cards, c.mine, c.health, c.requested],
    [4, 1, 1, 1, 1, 2, 2, 2],
  );
  assert.deepEqual(
    visibleItems(items, { kind: "all" }, "", new Set(), new Set()).map((i) => i.name),
    ["Forms", "Stripe", "Visa", "Claude"],
    "most recently used first, never used last",
  );
  assert.deepEqual(
    visibleItems(items, { kind: "all" }, "secret", new Set(), new Set()).map((i) => i.name),
    ["Stripe"],
    "search reads names and field names",
  );
  assert.deepEqual(
    visibleItems(items, { kind: "all" }, "hunter2", new Set(), new Set()),
    [],
    "search never reads values",
  );
  assert.equal(stepIndex(-1, 3, 1), 0);
  assert.equal(stepIndex(-1, 3, -1), 2);
  assert.equal(stepIndex(2, 3, 1), 2, "stays inside the list");
  assert.equal(stepIndex(0, 0, 1), -1);
});

test("an account whose saved item cannot be opened reads 'Can't be opened, sign in again' in the list and in its state words", async () => {
  const { stateWords } = await import("../providers/model.ts");
  const it = item({ id: "p", name: "Codex, ilian47@example.com", kind: "ai_subscription" });
  const prov = { via: "Sign in with Codex", scope: "mine", unopenable: true, state: "needs_sign_in" } as never;
  assert.equal(secondLine(it, prov), "Can't be opened, sign in again");
  assert.equal(
    secondLine(it, { via: "Sign in with Codex", scope: "mine", state: "needs_sign_in" } as never),
    "Sign in with Codex · Mine",
  );
  assert.equal(stateWords("needs_sign_in", true), "Can't be opened, sign in again");
  assert.equal(stateWords("needs_sign_in"), "Needs you to sign in again");
});

test("a key over many lines stays one field, and one odd line does not turn the file into a note", () => {
  const text = [
    "A_API_KEY=made-up-000000000001",
    "B_URL=https://x.example",
    "C_TOKEN=made-up-000000000002",
    'PEM="-----BEGIN MADE UP-----',
    "bGluZTE=",
    '-----END MADE UP-----"',
    "D_TOKEN=made-up-000000000003",
    "source ~/.other",
  ].join("\n");
  const u = understandPaste(text);
  assert.equal(u.shape, "env");
  assert.deepEqual(u.fields.map((f) => f.key), ["A_API_KEY", "B_URL", "C_TOKEN", "PEM", "D_TOKEN"]);
  assert.equal(u.fields[3]!.value, "-----BEGIN MADE UP-----\nbGluZTE=\n-----END MADE UP-----");
  assert.equal(u.note, "Read a .env: 5 keys. Left out line 8");
  assert.equal(textToRows(rowsToText(u.fields), u.fields)[3]!.value, u.fields[3]!.value);
});

test("a quote that never closes takes no other line with it, and prose with one equals sign stays a note", () => {
  assert.deepEqual(parseEnv('A="open\nB=two').fields.map((f) => f.key), ["A", "B"]);
  assert.equal(parseEnv('SA={\n"a": 1\n}').fields.length, 0);
  assert.equal(understandPaste("dear Sam\nx=1\nsee you soon").shape, "text");
});

test("an unquoted private key is one hidden value: no line of it can become a name or show", () => {
  // the header is put together here, so the tree's key scan does not take a made-up block for a real one
  const mark = (word: string) => ["", `${word} PRIVATE KEY`, ""].join("-".repeat(5));
  const block = [mark("BEGIN"), "bWFkZXVwbGluZW9uZQ", "bGFzdGxpbmU=", mark("END")].join("\n");
  const { fields } = parseEnv(`A_KEY=1\nPEM=${block}\nB_HOST=x`);
  assert.deepEqual(fields.map((f) => [f.key, f.secret]), [["A_KEY", true], ["PEM", true], ["B_HOST", false]]);
  assert.equal(fields[1]!.value, block);
  // with no KEY= in front it is left out whole, and without its END line nothing after BEGIN is read as a name
  assert.deepEqual(parseEnv(`A_KEY=1\n${block}\nB_HOST=x`).fields.map((f) => f.key), ["A_KEY", "B_HOST"]);
  const cut = parseEnv(`A_KEY=1\nPEM=${mark("BEGIN")}\nbWFkZXVw\nbGFzdGxpbmU=`).fields;
  assert.deepEqual(cut.map((f) => [f.key, f.secret]), [["A_KEY", true], ["PEM", true]]);
});

test("a value over several lines is always hidden, whatever its name", () => {
  const [f] = parseEnv('APP_NAME="madeup\nAPI_KEY=madeup-value"').fields;
  assert.equal(f!.secret, true);
  const json = understandPaste(JSON.stringify({ app_name: "one\ntwo" })).fields;
  assert.equal(json[0]!.secret, true);
});

test("Edit: a value over several lines with both kinds of quotes is read back as it was", () => {
  const value = "it's the \"first\"\nand 'second' line";
  const rows = [{ key: "A_NOTE", value, secret: true }, { key: "B_HOST", value: "x", secret: false }];
  assert.deepEqual(textToRows(rowsToText(rows), rows), rows);
});
