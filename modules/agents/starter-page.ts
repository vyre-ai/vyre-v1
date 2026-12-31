// Which AGENT.md is still the one Vyre wrote, whatever version of Vyre wrote it, and what that page becomes today. Used by the boot upgrade (handlers/crud.ts).
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import { AGENT_MD_DEFAULT, ASSISTANT_AGENT_MD, LEARNED_HEADING, jobLine } from "../../lib/agent-md.ts";

const JOB = "## Your job";
const ENTRY = /^- \d{4}-\d{2}-\d{2}: /;

/** The parts of a page that are the agent's own, and the rest of it, without blank lines. */
function partsOf(text: string): { title: string; job?: string; learned: string[]; rest: string[] } {
  const [title = "", ...rows] = text.split("\n");
  const learned: string[] = [];
  const rest: string[] = [];
  let job: string | undefined;
  let heading = "";
  for (const row of rows) {
    if (row.trim() === "") continue;
    if (heading === JOB && job === undefined && !row.startsWith("#")) job = row;
    else if (heading === LEARNED_HEADING && ENTRY.test(row)) learned.push(row);
    else rest.push(row);
    if (row.startsWith("## ")) heading = row;
  }
  return { title, ...(job === undefined ? {} : { job }), learned, rest };
}

/** The print of a page without its title, its job line and what the agent learned. Two pages with the same print hold the same words of Vyre's. */
export const pagePrint = (text: string): string =>
  sha256Hex(partsOf(text).rest.join("\n")).slice(0, 16);

/** Every default page a release has written, except today's. When the text in lib/agent-md.ts changes, its old print goes here (tests/starter-page.test.ts says which). */
export const EARLIER: Readonly<Record<string, "agent" | "assistant">> = {
  "308ddb9fed57013a": "agent", // 1.0 rc.8 to rc.26
  "26454a7503353789": "assistant",
  "9ef713f5d4ccb000": "agent", // 1.0 rc.27 to 2.0.1 beta.2
  "76cef18f0e472304": "assistant", // 1.0 rc.27 to rc.50
  "7109d55207c2d932": "assistant", // 2.0.0 to 2.0.1 beta.2
  "66983790e4fb2b8e": "agent", // 2.0.1 beta.3 to beta.8
  "d770931deb3de0a0": "assistant",
  "70682c64377ace12": "agent", // between beta.8 and beta.10
  "da9665b4ad8c0da3": "assistant",
  "ff0946c4aab2f530": "assistant", // 2.0.1 beta.10 to beta.31
  "1072324fad89e8ca": "agent", // to 2.0.1 beta.33
  "c748216a9ed3880f": "assistant",
};

/** Today's two default pages as one print: the upgrade decides once for each agent and each text. */
export const TODAY = pagePrint(`\n${pagePrint(AGENT_MD_DEFAULT("", ""))}\n${pagePrint(ASSISTANT_AGENT_MD(""))}`);

/** Today's text for a page Vyre wrote and nobody edited, with the page's own title, job line and learned lines. Undefined for any other page: it is left alone. */
export function renewed(text: string, name: string): string | undefined {
  const family = EARLIER[pagePrint(text)];
  if (family === undefined) return undefined;
  const { title, job, learned } = partsOf(text);
  // an assistant from before the possessive name still has its own old one as its title ("Dana Assistant"); any other title is somebody's choice
  const first = family === "assistant" ? /^([^\s’']+)[’']s? Assistant\b/.exec(name)?.[1] : undefined;
  const own = first !== undefined && title === `# ${first} Assistant` ? `# ${name}` : title;
  const page = AGENT_MD_DEFAULT(name, undefined, family).split("\n");
  page[0] = own;
  if (job !== undefined) page[page.indexOf(JOB) + 1] = job;
  return `${page.join("\n")}${learned.map((l) => `${l}\n`).join("")}`;
}

/** The page with its job line following a changed role. Undefined when the line is not the one Vyre wrote from the role before: somebody's own words stay. */
export function followed(text: string, before: string | undefined, after: string | undefined): string | undefined {
  const rows = text.split("\n");
  const at = rows.indexOf(JOB) + 1;
  if (at === 0 || rows[at] !== jobLine(before) || jobLine(before) === jobLine(after)) return undefined;
  rows[at] = jobLine(after);
  return rows.join("\n");
}

/** The page with its heading following a new name. Undefined when the heading is not the old name: somebody's own words stay. */
export function retitled(text: string, before: string, after: string): string | undefined {
  const [title, ...rows] = text.split("\n");
  return before === after || title !== `# ${before}` ? undefined : [`# ${after}`, ...rows].join("\n");
}
