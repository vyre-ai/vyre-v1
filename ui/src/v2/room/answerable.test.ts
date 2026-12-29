// Whatever an agent puts before a person has its own way to be answered in the new chat. A new kind that
// asks and is not listed here turns this red. The open ones are named with who repairs them, and leave
// the list once the chat can answer them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { messagesOf } from "./live.ts";
import { KINDS } from "./unseen.ts";

const root = new URL("../../../../", import.meta.url);
type Row = Parameters<typeof messagesOf>[0];
/** The kinds that are not quiet words in the chat: what one of them looks like when it arrives. */
const ANSWERED: Record<string, Record<string, unknown>> = {
  plan: { planId: "pln_1", title: "Move the files", steps: [{ text: "Copy them" }], state: "waiting" },
  question: { question: "Which one?", mode: "single", options: [{ key: "a", label: "First" }], state: "waiting" },
  talk_key: { provider: "deepgram" },
  vault_request: { requestId: "vrq_1", name: "Mail key", state: "waiting" },
  install_plan: { planId: "ins_1", name: "pdf-forms", kind: "skill" },
  access_request: { requestId: "arq_1", requester: "agt_b", resource: { type: "folder", id: "fld_x" }, resourceTitle: "Photos", level: "view", state: "waiting" },
};

/** Asked, and still with no answer of its own in the chat: a person is stuck until it is repaired. */
const OPEN: Record<string, string> = {
  browser_screenshot: "projects: no Open browser",
  screenshot: "projects: no Open browser",
};

/** Answered somewhere other than the chat. Each is to get a button in the chat. */
const ELSEWHERE: Record<string, string> = {
  chrome_held: "Needs you, or the Chrome extension",
  limit_card: "Needs you: Raise once, Stop",
  link_card: "Needs you, when it asks for an OK",
  note_offer: "nowhere yet; nothing waits on it",
  crew_result: "Merge is not in the chat",
  pull_request: "a review is not in the chat",
  helper: "Stop is beside the composer",
  redact_request: "Needs you: Done",
  secret_input: "nothing sends it yet",
  changeset: "nothing sends it yet",
  diff_card: "nothing sends it yet",
  deploy: "nothing sends it yet",
  memory_saved: "nothing waits on it",
};

/** Says what happened or shows a thing. Nothing waits on the person. */
const SHOWS = [
  "artifact", "checklist", "chrome_step", "diff", "doc_excerpt", "file", "form_fields", "goal", "hook", "model_switch", "mount",
  "poke", "poked", "progress_card", "record_card", "result_card", "status_card", "tab_opened", "table", "terminal", "vault_used",
];

/** A question with a card of its own: what the person is asked to do there is more than picking a word. Each names what the chat must draw for it. */
const CARDS: Record<string, string> = { terminal: "command" };

const registry = JSON.parse(readFileSync(new URL("generated/registry.json", root), "utf8")) as { blocks: { type: string; actions?: unknown[] }[] };
const listed = [...Object.keys(ANSWERED), ...Object.keys(OPEN), ...Object.keys(ELSEWHERE), ...SHOWS];
const row = (type: string, data: unknown): Row =>
  ({ messageId: "m1", threadSeq: 2, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: 1, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type, v: 1, id: "b", traceId: "t", data }] }) as unknown as Row;

test("every kind of block says how a person answers it, or that nothing waits", () => {
  const all = new Set([...registry.blocks.map((b) => b.type), ...KINDS]);
  assert.deepEqual([...all].filter((type) => !listed.includes(type)), [], "a new kind: give it a button in the chat, or list here how it is answered");
  assert.deepEqual(listed.filter((type, i) => listed.indexOf(type) !== i), [], "listed twice");
});

test("a kind answered in the chat arrives as something to press, not a quiet line", () => {
  for (const [type, data] of Object.entries(ANSWERED)) assert.deepEqual(messagesOf(row(type, data)).map((m) => m.k).filter((k) => k !== "line").length, 1, type);
});

test("an open kind is still only a quiet line; once the chat draws it, it leaves the open list", () => {
  for (const type of Object.keys(OPEN)) assert.deepEqual(messagesOf(row(type, { name: "x" })).map((m) => m.k), ["line"], type);
});

test("every question card a server sends is known to have its own button, or is listed as open", () => {
  const found = new Set<string>();
  for (const e of readdirSync(new URL("modules/", root), { recursive: true, encoding: "utf8" })) {
    if (!e.endsWith(".ts") || e.endsWith(".test.ts") || e.includes("node_modules")) continue;
    for (const m of readFileSync(new URL("modules/" + e, root), "utf8").matchAll(/\bcard: \{ kind: "([a-z_]+)"/g)) found.add(m[1]!);
  }
  assert.deepEqual([...found].sort(), Object.keys(CARDS).sort(), "a question card the new chat draws as plain choices: its button does nothing");
  const got = messagesOf(row("question", { question: "Why", mode: "single", options: [{ key: "run", label: "Run" }], card: { kind: "terminal", command: "uptime", risk: "safe" }, state: "waiting" }));
  assert.equal(got.map((m) => (m.k === "ask" ? m.q?.command?.text : undefined)).find(Boolean), "uptime");
});
