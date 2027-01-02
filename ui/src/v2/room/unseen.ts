// A block this chat has no drawing for is said in one quiet line, never dropped: what an agent did or needs must not vanish because a screen does not know it yet.

type Seen = { type: string; data?: unknown };

/** What each block says when it has no name to show; and the words before its name, with the field that holds it. */
const WORDS: Record<string, [plain: string, before?: string, field?: string]> = {
  access_request: ["Asked for access", "Asked for access to", "resourceTitle"],
  artifact: ["Made a page", "Made", "title"],
  browser_screenshot: ["Took a picture of the browser", "Took a picture of the browser:", "caption"],
  changeset: ["Changed files", "Changed files in", "folderName"],
  checklist: ["Made a checklist", "Checklist:", "title"],
  chrome_held: ["Asked for your OK in Chrome", "Asked for your OK in Chrome:", "summary"],
  chrome_step: ["Used your Chrome", "Used your Chrome on", "site"],
  crew_result: ["A helper finished", "A helper finished", "title"],
  deploy: ["Published a site", "Published", "url"],
  diff: ["Changed files"],
  diff_card: ["Proposed a change", "Proposed a change:", "title"],
  doc_excerpt: ["Part of a document", "Part of", "title"],
  file: ["A file", "File:", "name"],
  form_fields: ["Filled in fields", "Fields:", "title"],
  goal: ["A goal", "Goal:", "title"],
  helper: ["Started a helper", "Started a helper:", "title"],
  hook: ["A rule ran here", "", "line"],
  install_plan: ["Asked to install an app", "Asked to install", "name"],
  limit_card: ["Reached a spending limit"],
  link_card: ["A link", "Link:", "title"],
  memory_saved: ["Remembered something", "Remembered:", "text"],
  model_switch: ["Used another AI model for this step"],
  mount: ["Connected a folder", "Connected the folder", "name"],
  note_offer: ["Offered to save a note", "Offered to save a note:", "title"],
  poke: ["Called an agent"],
  poked: ["Was called"],
  progress_card: ["Working", "Working on", "title"],
  pull_request: ["Asked for a code review", "Asked for a code review:", "title"],
  record_card: ["A record", "Record:", "title"],
  redact_request: ["Cannot read a file until the private parts are hidden", "Needs the private parts hidden first:", "name"],
  result_card: ["A result", "Result:", "title"],
  screenshot: ["Took a picture of the screen", "Took a picture of the screen:", "caption"],
  secret_input: ["Needs a key", "Needs a key:", "name"],
  status_card: ["A status", "", "title"],
  tab_opened: ["Opened a tab", "Opened", "title"],
  table: ["A table", "Table:", "title"],
  terminal: ["Ran commands", "Ran commands on", "hostTitle"],
  vault_request: ["Needs a key", "Needs a key:", "name"],
  vault_used: ["Used a key", "Used the key", "handle"],
};
/** A link to a request for a yes is a request. Who it waits for is on its card. */
const REQUEST: (typeof WORDS)[string] = ["Asked for an OK", "Asked for an OK:", "title"];
const PUT_AWAY: (typeof WORDS)[string] = ["Closed a tab", "Closed", "title"];
/** The steps of an agent's work: its answer stands above them. The registry does not list them, so a test names them. */
const STEPS = ["tool_call", "tool_result", "tool_steps"];
/** Drawn by the chat itself, or a mark that is about the message and not a thing in it. */
const DRAWN = new Set([...STEPS, "plan", "question", "turn_status", "from_thread", "fork_origin", "helper_note", "job_brief", "refs", "on_behalf", "relay", "agent_dm", "talk_key", "cos_note"]);
export const UNKNOWN = "Something is here that this chat cannot show yet";
const LONGEST = 160;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** Whether the message's own words already say what this block is about: a goal's message, a line that opens a thread. */
const inWords = (b: Seen, body: string): boolean => (b.type === "goal" && body.trim() !== "") || (b.type === "link_card" && ["thread", "automation"].includes(String(obj(obj(b.data)["target"])["type"])));

/** Every kind of block this chat has words for. */
export const KINDS: readonly string[] = Object.keys(WORDS);

/** Whether the chat has words of its own for this block. */
export const knows = (type: string): boolean => DRAWN.has(type) || Object.hasOwn(WORDS, type);

const logged = new Set<string>();
/** The log gets the type, once, so it is found and drawn; never what is in it. */
function unknown(type: string): string {
  if (!logged.has(type)) {
    logged.add(type);
    console.warn(`the chat cannot draw this block yet: ${JSON.stringify(type.slice(0, 60))}`); // standard-ok: screens have no log module; it says the type of a block once, never what is in it
  }
  return UNKNOWN;
}

/** The quiet line of a block, or none when the chat draws it. */
export function unseenLine(b: Seen, body = ""): string | null {
  if (DRAWN.has(b.type) || inWords(b, body)) return null;
  const words = Object.hasOwn(WORDS, b.type) ? WORDS[b.type] : undefined;
  if (!words) return unknown(b.type);
  const [plain, before, field] = b.type === "link_card" && obj(b.data)["icon"] === "approval" ? REQUEST : b.type === "tab_opened" && obj(b.data)["closed"] === true ? PUT_AWAY : words;
  const name = field ? obj(b.data)[field] : undefined;
  // a browser step's caption already says what was done ("Opened httpbin.org/forms/post"): nothing goes before it
  const lead = b.type === "browser_screenshot" ? "" : (before ?? "");
  const said = linked(b) ?? (typeof name === "string" && name.trim() ? `${lead} ${name.replace(/\s+/g, " ")}`.trim() : plain);
  if (said === body.replace(/\s+/g, " ").trim()) return null; // the message says it in the same words
  return clip(said);
}

/** A card for a thing says what kind of thing it is ("Record: Prices"), and no name for a reader who may not open it. */
function linked(b: Seen): string | null {
  const d = b.type === "link_card" ? obj(b.data) : {};
  const lead = typeof d["lead"] === "string" ? d["lead"].replace(/\s+/g, " ").trim() : "";
  if (!lead || d["icon"] === "approval") return null;
  const title = typeof d["title"] === "string" ? d["title"].replace(/\s+/g, " ").trim() : "";
  return d["reach"] === "none" || !title ? lead : `${lead}: ${title}`;
}

/** One quiet line, never longer than a glance. */
export const clip = (said: string): string => (said.length > LONGEST ? said.slice(0, LONGEST - 1).trimEnd() + "\u2026" : said);
