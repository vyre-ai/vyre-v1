// No beta goes out with an old engine: the cut stops when a copy of Claude Code, Codex or Grok that the version pins came out over seven days ago and its maker has a newer one.
// New models reach a person only through a new engine copy. In Dec 2026 ours was two months old, and the newest models were not in the menu.
import fs from "node:fs";
import { realClock } from "../../kernel/src/clock/index.ts";

export const MOST_DAYS = 7;
const DAY = 86_400_000;
/** Where each maker lists the versions of its engine and when each came out. */
const PACKAGES: Readonly<Record<string, string>> = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex", grok: "@xai-official/grok" };
const REGISTRY = "https://registry.npmjs.org";

/** The engine versions written in engine-pins.ts, read from the text of the version being cut, not from the checkout this script runs in. */
export function pinned(source: string): Map<string, string> {
  const found = new Map([...source.matchAll(/program: "(\w+)",\s*version: "([^"]+)"/g)].map((m) => [m[1] ?? "", m[2] ?? ""]));
  const unread = Object.keys(PACKAGES).filter((p) => !found.has(p));
  if (unread.length > 0) throw new Error(`I can not read the engine version of ${unread.join(", ")} in engine-pins.ts`);
  return found;
}

/** What a maker's list says: the newest version, and when each one came out. */
export interface Listed {
  "dist-tags"?: { latest?: string };
  time?: Record<string, string>;
}

/** Why this engine is too old to go out; empty when it may. */
export function tooOld(program: string, ours: string, listed: Listed, now: number): string {
  const newest = listed["dist-tags"]?.latest ?? "";
  const [mine, theirs] = [Date.parse(listed.time?.[ours] ?? ""), Date.parse(listed.time?.[newest] ?? "")];
  if (Number.isNaN(mine) || Number.isNaN(theirs)) return `${program} ${ours}: its maker's list does not say when it or the newest one came out`;
  const days = Math.floor((now - mine) / DAY);
  return theirs > mine && now - mine > MOST_DAYS * DAY ? `${program} ${ours} came out ${days} days ago, the newest is ${newest}` : "";
}

/** Every engine of the version that may not go out, one line each. A list that can not be asked is a reason too: a check that did not run did not pass. */
export async function oldEngines(source: string, registry = REGISTRY, now = realClock.now()): Promise<string[]> {
  const lines = await Promise.all(
    [...pinned(source)].map(async ([program, ours]) => {
      try {
        const answer = await fetch(`${registry}/${PACKAGES[program]}`, { signal: AbortSignal.timeout(60_000) });
        if (!answer.ok) throw new Error(`it answered ${answer.status}`);
        return tooOld(program, ours, (await answer.json()) as Listed, now);
      } catch (e) {
        return `${program} ${ours}: I could not ask for the newest version (${e instanceof Error ? e.message : String(e)})`;
      }
    }),
  );
  return lines.filter((l) => l !== "");
}

/** The words the cut stops with; empty when every engine may go out. */
export const refusal = (old: readonly string[]): string =>
  old.length === 0 ? "" : `cut: an engine copy is more than ${MOST_DAYS} days behind, or that could not be seen. No beta.\n  ${old.join("\n  ")}`;

// run by itself: node scripts/release/engine-age.ts [engine-pins.ts]. The public copy script does this, so a copy made by hand is stopped too.
if (import.meta.url === `file://${process.argv[1]}`) {
  const pins = fs.readFileSync(process.argv[2] ?? "modules/engine/engine-pins.ts", "utf8");
  const said = refusal(await oldEngines(pins, process.env["VYRE_ENGINE_REGISTRY"]));
  if (said !== "") {
    console.error(said);
    process.exit(1);
  }
  // the public copy script waits for this line: a version of this file that checks nothing says nothing
  process.stdout.write("engines: none is behind\n");
}
