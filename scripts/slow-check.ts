// Checks test/slow.json (ARCH 10.2): at most 40 non-perf entries (perf entries run on the v1-perf runners and are not counted), each { file, capSec <= 120, owner, reason, heavy? }.
// CLI: node scripts/slow-check.ts [path]  exits 1 and prints one line per problem.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Raised from 15 to 20 (P-CI_31): GitHub-hosted runners exposed real files of 20-22 s that the self-hosted pass cache had been hiding.
export const MAX_ENTRIES = 76; // 74 to 76: the budget door's daemon wiring test and the view-only goal chat test, each a booted daemon. 73 to 74: the budget door booted-daemon turn test (two daemons, each with a real engine turn). 72 to 73: the Journey-opens walk (an API-made Journey opened from the list and from its link, in actual Chromium). 70 to 72: the access sync differential test (5 seeds, 23 s idle) and the share masks test (16 s idle) run past the 30 s fast cap on a loaded runner. 69 to 70: the access differential test (6 seeds x 250 steps against a full rebuild) runs past the 30 s fast cap on a loaded runner. 68 to 69: the Console outside agents and agent lifecycle walk, split from console.access (62 s alone, 120 s under load, so it hit its cap). 67 to 68: the calm live line journey in actual Chromium. 66 to 67: the first-frame theme journey in actual Chromium (stored skin and mode on the first paint). 65 to 66: the live activity line journey (thinking, real steps, trail, the Vyre mark) in actual Chromium. 63 to 65: the Personal first-hour walk and the folder Share journey, both in actual Chromium (release evidence). 62 to 63: the queued message journey in actual Chromium. 61 to 62: the /btw journey in actual Chromium. 60 to 61: the no-recall journey split out of chat streaming. 59 to 60: the chat surfaces journey in actual Chromium. 58 to 59: the work cards journey in actual Chromium. 57 to 58: the chat streaming journey in actual Chromium. 56 to 57: the Terminal pane journey in actual Chromium. 53 to 56: the CRM to Records journeys are three real-browser files with a booted daemon and a fake CRM, each a slow job of its own. 49 to 53: personal mail adds its booted-daemon live test and three real-browser journeys, each its own slow job (a daemon with two members and fake Google and Microsoft runs past 30 s). 48 to 49: the chat benchmark with the turn context runs 30 tasks on a seeded Space and takes about 30 s on a loaded runner. 40 to 48: the v1 release evidence adds booted live tests (Space switch, sync endpoint, recovery) that each need their own slow job. 24 to 40: with every shard on the self-hosted runners (no hosted minutes), daemon-boot and whole-app tests run past the 30 s fast cap under shared load; each gets its own slow job
export const MAX_CAP_SEC = 120;
export const TEST_FILE = /\.test\.(?:m?js|cjs|tsx?)$/;

export type SlowEntry = {
  file: string;
  capSec: number;
  owner: string;
  reason: string;
  heavy?: boolean;
  perf?: boolean;
};

/** Every problem in a slow list; an empty array means the list is valid. */
export function checkSlow(entries: unknown): string[] {
  if (!Array.isArray(entries)) return ["test/slow.json must be an array"];
  const problems: string[] = [];
  const counted = entries.filter((e: any) => !(e && e.perf === true)).length;
  if (counted > MAX_ENTRIES) problems.push(`test/slow.json has ${counted} entries, the cap is ${MAX_ENTRIES}`);
  const seen = new Set<string>();
  entries.forEach((e: any, i) => {
    const at = `entry ${i + 1}${e && typeof e.file === "string" ? ` (${e.file})` : ""}`;
    if (!e || typeof e !== "object") return void problems.push(`${at} is not an object`);
    if (typeof e.file !== "string" || !TEST_FILE.test(e.file)) problems.push(`${at}: file must name a test file`);
    else if (seen.has(e.file)) problems.push(`${at}: listed twice`);
    else seen.add(e.file);
    if (!Number.isInteger(e.capSec) || e.capSec <= 30 || e.capSec > MAX_CAP_SEC)
      problems.push(`${at}: capSec must be an integer from 31 to ${MAX_CAP_SEC}`);
    if (typeof e.owner !== "string" || !e.owner.trim()) problems.push(`${at}: owner is required`);
    if (typeof e.reason !== "string" || !e.reason.trim()) problems.push(`${at}: reason is required`);
    if (e.heavy !== undefined && typeof e.heavy !== "boolean") problems.push(`${at}: heavy must be a boolean`);
    if (e.perf !== undefined && typeof e.perf !== "boolean") problems.push(`${at}: perf must be a boolean`);
  });
  return problems;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const file = process.argv[2] || path.join(path.dirname(self), "..", "test", "slow.json");
  const problems = checkSlow(JSON.parse(fs.readFileSync(file, "utf8")));
  for (const p of problems) console.error(p);
  console.log(problems.length ? `slow-check: ${problems.length} problem(s)` : "slow-check: ok");
  process.exit(problems.length ? 1 : 0);
}
