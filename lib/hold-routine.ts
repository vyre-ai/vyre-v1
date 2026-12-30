// What a person is asked when a routine is to be saved: whose it is, when and how often it runs, its next three times and its name. One yes covers the routine and its clock, so the question says the clock.
import { cronWords } from "./flow-sentence.ts";
import { MAX_CRON, clockName, nextRuns, routineZone, tidyCron } from "./routine-cron.ts";
import { visibleText } from "./visible-text.ts";
import { partsIn } from "./zones.ts";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Further off than this, a day and a month could be any year's, so the year is said. */
const YEAR_SAID_AFTER = 300 * 86_400_000;

/** "Mon 28 Dec 9:00" on the clock of the zone, with the year when asked for. */
function moment(at: number, zone: string, year: boolean): string {
  const p = partsIn(at, zone);
  const day = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return `${DAY[day]} ${p.day} ${MONTH[p.month - 1]}${year ? ` ${p.year}` : ""} ${p.hour}:${String(p.minute).padStart(2, "0")}`;
}

/** The clock in words, on the clock the routine keeps, then the next times it will really run at, on the clock of the person asked (`asked`; the routine's own when theirs is not known). A pattern that has no words is shown as it is, never hidden. */
function runsWhen(input: Record<string, unknown>, now: number | undefined, asked: string | undefined, chat: string | undefined): string {
  if (input["kind"] === "watch") {
    const on = (input["watch"] as { on?: unknown; check?: unknown } | null | undefined) ?? {};
    if (on.on === "mail") return "that runs when mail arrives";
    if (on.on === "health") return typeof on.check === "string" ? `that runs when the server check ${on.check} goes down` : "that runs when a server check goes down";
    return chat === undefined ? "that runs when something happens" : `that runs when something is said in ${chat}`;
  }
  if (typeof input["at"] === "number" && Number.isFinite(input["at"])) {
    const theirs = routineZone(asked) ? asked : routineZone(input["tz"]) ? input["tz"] : "UTC";
    const once = `that runs once on ${moment(input["at"], theirs, now !== undefined && input["at"] - now > YEAR_SAID_AFTER)} ${clockName(theirs, input["at"])}`;
    return chat === undefined ? once : `${once} and posts in ${chat}`;
  }
  const cron = typeof input["cron"] === "string" ? tidyCron(input["cron"]) : "";
  if (cron === "") return "";
  const words = cronWords(cron);
  const tz = routineZone(input["tz"]) ? input["tz"] : "UTC"; // a zone that is none is refused before anyone is asked
  const zone = clockName(tz, now);
  const theirs = routineZone(asked) ? asked : tz;
  const said = words.startsWith("On a schedule")
    ? `that runs on the schedule ${visibleText(cron, MAX_CRON)} (${zone})${words.slice("On a schedule".length)}`
    : `that runs ${words.charAt(0).toLowerCase()}${words.slice(1)}${words.includes(" at ") ? ` ${zone}` : ""}`;
  const next = now === undefined || input["enabled"] === false ? [] : nextRuns(cron, now, 3, tz);
  const posts = chat === undefined ? said : `${said} and posts in ${chat}`;
  const far = next.some((at) => at - now! > YEAR_SAID_AFTER);
  return next.length === 0 ? posts : `${posts} (next: ${next.map((at) => moment(at, theirs, far)).join(", ")} ${clockName(theirs, next[0])})`;
}

/** "save a routine that runs every Monday at 9 am UTC (next: ...): Morning numbers". `forWhom` names the other agent when the asker is not the one whose routine it is. */
export function routineWants(input: Record<string, unknown>, forWhom?: string, now?: number, askedZone?: string, chat?: string): string {
  const title = typeof input["title"] === "string" ? visibleText(input["title"], 60) : "";
  const parts = [
    input["routineId"] ? "change a routine" : "save a routine",
    forWhom ? `for ${forWhom}` : "",
    runsWhen(input, now, askedZone, chat),
    input["enabled"] === false ? "(switched off)" : "",
  ];
  return `${parts.filter((p) => p !== "").join(" ")}${title === "" ? "" : `: ${title}`}`;
}
