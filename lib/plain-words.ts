// Words an agent never says to a person (owner, 4 Nov 2026): the name of an internal tool or a capability ("task_submit", "use_tool"), or an id ("usr_...", "thr_..."). People and chats are named by their
// names. This finds them in a reply, so a test over replies can fail when one slips in.

import { toolParts, toolSaid } from "./tool-said.ts";

const IDS = /\b(?:usr|agt|thr|tsk|prj|fil|rec|chn|msg|crw|trn|cmt)_[0-9a-f]{6,}\b/;
const TOOLS =
  /\b(?:mcp__[a-z0-9_-]+?__[a-z0-9_]+|use_tool|tool_search|load_skill|task_(?:submit|ask|block|decide|plan|assign)|crew_(?:start|list|merge|push|message|stop|wait)|message_person|people_status|[a-z]+_[a-z]+_(?:get|list|set|create|update|delete|search))\b/;

/** Bookkeeping a helper must not say as its answer: that it submitted the task. */
const HANDED_IN = /\b(?:the |this |my )?task (?:is |was |has been )?(?:submitted|handed in)\b/i;

/** A tool that comes through a server is named mcp__<server>__<tool> to the model. */
const SERVER_TOOL = /\bmcp__[a-z0-9_-]+?__([a-z0-9_]+)\b/gi;

/** A reply with the model's own tool names put into plain words: "mcp__vyre__terminal_run" reads "terminal run". The prompt asks the model not to say them; this is what is left when it does. */
export const plainToolWords = (text: string): string =>
  text.replace(SERVER_TOOL, (_m, tool: string) => tool.replace(/_+/g, " ").trim());

/** What in a reply a person should never read; empty when it is clean. */
export function internalNames(text: string): string[] {
  const out: string[] = [];
  for (const re of [IDS, TOOLS, HANDED_IN]) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(g)) out.push(m[0]);
  }
  return [...new Set(out)];
}

/** Vyre's own server prefix, the only one that is taken off a name: an outside server's tool keeps it and is said as outside. */
const OWN = /^(mcp__vyre__|vyre\.)/;

/** A call that hands work to a helper: the engine's own subagent, or one of Vyre's. Takes the name with or without Vyre's server. */
export function isHelperTool(tool: string): boolean {
  return /^(Agent|Task|sub_task.*|crew_(start|message))$/.test(tool.replace(OWN, ""));
}

const PAGE = /^(WebFetch|read_link)(?![_a-z])/i;
const FILE_READ = /^(Read|Glob|Grep|files_read|files_tree|files_list)(?![_a-z])/i;
const FILE_EDIT = /^(Write|Edit|MultiEdit|NotebookEdit|files_create|files_write)(?![_a-z])/i;
const COMMAND = /^(Bash|terminal_run|command)(?![_a-z])/i;
const WEB = /^(WebSearch|web_search)(?![_a-z])/i;
const FIND_TOOL = /^tool_search(?![_a-z])/i;

/** What a step is doing right now, in words a person reads. `detail` is what the call touches (a file, an address), already in safe words. `mine`: the reader is the person who asked (lib/tool-said.ts). */
export function stepWords(tool: string, detail?: string, mine = false): string {
  if (toolParts(tool).app !== "") return toolSaid(tool, mine).now;
  const name = tool.replace(OWN, "");
  const d = detail ? ` ${detail.length > 60 ? `${detail.slice(0, 59)}…` : detail}` : "";
  // an address is never said: only that it reads a page (lead, 12 Nov)
  if (PAGE.test(name)) return "Reading a page";
  if (FILE_READ.test(name)) return `Reading${d || " files"}`;
  if (FILE_EDIT.test(name)) return `Editing${d || " a file"}`;
  if (COMMAND.test(name)) return "Running a command";
  if (WEB.test(name)) return "Searching the web";
  if (isHelperTool(name)) return "Working with a helper";
  if (FIND_TOOL.test(name)) return d !== "" ? `Looking for${d}` : "Looking for the right tool";
  return toolSaid(tool, mine).now;
}

/** The file name a call touched, without its folders: the only part of a tool's input that is ever kept with a step. */
export function fileBase(detail: string): string {
  const d = detail.trim().split(/[\\/]/).pop() ?? "";
  return /^[\w.\- ]{1,60}$/.test(d) ? d : "";
}

/** The counts of a test run's summary lines in words ("1 passing, 1 failing"), or "" when they carry none. */
export function testCounts(lines: string): string {
  const pass = /ℹ\s+pass\s+(\d+)/i.exec(lines)?.[1] ?? /(\d+)\s+(?:passed|passing)\b/i.exec(lines)?.[1];
  const fail = /ℹ\s+fail\s+(\d+)/i.exec(lines)?.[1] ?? /(\d+)\s+(?:failed|failing)\b/i.exec(lines)?.[1];
  const parts = [
    pass !== undefined ? `${pass} passing` : "",
    fail !== undefined && Number(fail) > 0 ? `${fail} failing` : "",
  ].filter((x) => x !== "");
  return parts.join(", ");
}

/** A finished step in words a person reads, from what was kept: "Edited dark-mode.txt", "Ran the tests: 1 passing, 1 failing". `mine` as in stepWords. */
export function doneWords(tool: string, label?: string, ran?: string, mine = false): string {
  if (toolParts(tool).app !== "") return toolSaid(tool, mine).done;
  const name = tool.replace(OWN, "");
  if (ran) return `Ran the tests: ${ran}`;
  if (PAGE.test(name)) return "Read a page";
  if (FILE_READ.test(name)) return label ? `Read ${label}` : "Read files";
  if (FILE_EDIT.test(name)) return label ? `Edited ${label}` : "Edited a file";
  if (COMMAND.test(name)) return "Ran a command";
  if (WEB.test(name)) return "Searched the web";
  if (isHelperTool(name)) return "Worked with a helper";
  if (FIND_TOOL.test(name)) return "Looked for the right tool";
  return toolSaid(tool, mine).done;
}

/** One line of what a helper found: the first sentence of its last words, short. */
export function oneLine(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t === "") return "";
  const first = t.split(/(?<=[.!?])\s/)[0] ?? t;
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

/** Names of the machinery under a step (the browser, the shell, the driver) that a person never reads as a step's second part. */
const ENGINE =
  /\b(?:headless\s+)?(?:chrome|chromium|webkit|firefox|playwright|puppeteer|selenium|cdp|devtools|bash|zsh|powershell|stdout|stderr|subprocess|mcp(?:__\w*)?)\b/i;

/**
 * A step line in words a person reads (owner, 4 Nov 2026): "Opened the vendor page", never "headless Chrome" or a tool id. The second part is dropped when it names the machinery or a tool; a title that names a
 * tool is said as what that tool does (stepWords).
 */
export function plainStep(line: { title: string; sub: string }): { title: string; sub: string } {
  const title =
    internalNames(line.title).length > 0 || ENGINE.test(line.title)
      ? stepWords(line.title.split(/\s+/)[0] ?? line.title)
      : line.title;
  const sub = line.sub !== "" && !ENGINE.test(line.sub) && internalNames(line.sub).length === 0 ? line.sub : "";
  return { title, sub };
}

/**
 * The class of a step, for readers who are not the person whose turn it is: a plain family name the screen already turns into words ("Read" is "Reading", "Bash" is "Running a command"), never the tool's own
 * name ("vault_use", "records_query", "mcp__vyre__mail_search"), which says what the person's turn reached into. Anything that is not a plain file, command, web or helper step is just "Tool": the kind only, the words on screen come from stepWords and doneWords.
 */
export function stepClass(tool: string): string {
  tool = tool.replace(OWN, "");
  if (/^(WebFetch|read_link)/i.test(tool)) return "WebFetch";
  if (/^(Read|Glob|Grep|files_read|files_tree|files_list)/i.test(tool)) return "Read";
  if (/^(Write|Edit|MultiEdit|NotebookEdit|files_create|files_write)/i.test(tool)) return "Edit";
  if (/^(Bash|terminal_run)/i.test(tool)) return "Bash";
  if (/^(WebSearch|web_search)/i.test(tool)) return "WebSearch";
  // only the engine's own helpers: a screen makes a helper row for each "Agent" step, and one handed to a teammate has its own card
  if (/^(Agent|Task)$/.test(tool) || /^sub_task/.test(tool)) return "Agent";
  if (/^tool_search/i.test(tool)) return "tool_search";
  return "Tool";
}
