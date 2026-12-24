// What a sentence typed to the page asks for. Anything it does not know is left for an agent.
import { MONTHS } from "../../../../lib/period.ts";
import type { Against, PeriodKey } from "../../../../lib/period.ts";
import { keyOf } from "./model.ts";

export type Ask =
  | { do: "period"; period?: PeriodKey; against?: Against }
  | { do: "add" | "remove" | "bigger" | "smaller"; name: string }
  | { do: "join"; from: string; to: string; verb: string }
  | { do: "part"; a: string; b: string }
  | { do: "type"; name: string; value: number }
  | { do: "undo" }
  | { do: "everyone" }
  | { do: "mine-off" };

function periodIn(t: string): PeriodKey | undefined {
  if (/\bthis week\b/.test(t)) return "week";
  if (/\blast month\b/.test(t)) return "last";
  if (/\bthis month\b/.test(t)) return "month";
  if (/\bthis quarter\b/.test(t)) return "quarter";
  if (/\b(this year|year to date)\b/.test(t)) return "year";
  const m = MONTHS.findIndex((x) => new RegExp(`\\b(?:in|for|show) ${x.toLowerCase()}\\b`).test(t));
  return m >= 0 ? `m:${m}` : undefined;
}

/** Words that could name a number nobody has defined. Anything longer, or built like a request, is for an agent. */
const couldBeName = (s: string): boolean =>
  s.split(" ").length <= 3 && !/\b(open|new|all|tasks?|chats?|files?|records?|projects?|agents?|notes?|lists?|automations?|apps?)\b/.test(s) && !/\b(a|an|the|why|how|what|who|which|when|where|to|for|with|from|on|in|of|me|my|is|are|did)\b/.test(s);

/** `known` are the names of every number there is, `shown` those on the page. */
export function read(text: string, known: string[], shown: string[]): Ask | null {
  const t = keyOf(text.replace(/[\u2018\u2019]/g, "'").replace(/[.!?]+$/, ""));
  if (!t) return null;
  // the longest name first, so "new booked calls" is not read as "booked calls"
  const names = [...new Set([...shown, ...known])].sort((a, b) => b.length - a.length);
  const nameAt = (s: string): string | undefined => {
    const want = keyOf(s).replace(/^(the|my|our) /, "");
    return names.find((n) => keyOf(n) === want || keyOf(n) === `${want}s` || `${keyOf(n)}s` === want);
  };
  if (/^undo( that)?$/.test(t)) return { do: "undo" };
  if (/^(show|share) (this |it )?(to |with )?everyone$/.test(t)) return { do: "everyone" };
  if (/^(back to|show me) everyone'?s( page)?$/.test(t)) return { do: "mine-off" };
  let q = /^(?:remove|hide|take (?:off|away)) (.+)$/.exec(t);
  if (q) return nameAt(q[1]!) ? { do: "remove", name: nameAt(q[1]!)! } : null;
  q = /^make (.+) (bigger|smaller)$/.exec(t);
  if (q) return nameAt(q[1]!) ? { do: q[2] as "bigger" | "smaller", name: nameAt(q[1]!)! } : null;
  q = /^(?:disconnect|unlink) (.+?) (?:and|from) (.+)$/.exec(t);
  if (q) return nameAt(q[1]!) && nameAt(q[2]!) ? { do: "part", a: nameAt(q[1]!)!, b: nameAt(q[2]!)! } : null;
  q = /^(?:connect|link|join) (.+?) (?:to|with|and) (.+)$/.exec(t);
  if (q) return nameAt(q[1]!) && nameAt(q[2]!) ? { do: "join", from: nameAt(q[1]!)!, to: nameAt(q[2]!)!, verb: "" } : null;
  q = /^(.+?) (?:is|was) [$€£฿]? ?([\d,]+(?:\.\d+)?)$/.exec(t);
  if (q && nameAt(q[1]!)) return { do: "type", name: nameAt(q[1]!)!, value: Number(q[2]!.replace(/,/g, "")) };

  const period = periodIn(t);
  const against: Against | undefined = /\b(against|compare[d]?( it| this)?( with| to)?) (the same time )?last year\b/.test(t)
    ? "lastyear"
    : /\b(against|compare[d]?( it| this)?( with| to)?) (the time |the period )?before\b/.test(t)
      ? "before"
      : undefined;
  // only a short sentence that is about time: a question about a number is for an agent
  if ((period || against) && t.split(" ").length <= 7 && !/^(why|how|what|who|which|when)\b/.test(t))
    return { do: "period", ...(period ? { period } : {}), ...(against ? { against } : {}) };

  q = /^(?:add|show)(?: me)? (.+)$/.exec(t);
  if (q) {
    const name = nameAt(q[1]!);
    if (name) return { do: "add", name };
    if (couldBeName(q[1]!)) return { do: "add", name: q[1]! };
    return null;
  }

  // "ads bring in leads": two numbers with words between them
  for (const a of shown)
    if (t.startsWith(`${keyOf(a)} `))
      for (const b of shown)
        if (a !== b && t.endsWith(` ${keyOf(b)}`)) {
          const verb = t.slice(keyOf(a).length, -keyOf(b).length).trim();
          if (verb && verb.split(" ").length <= 4) return { do: "join", from: a, to: b, verb };
        }
  return null;
}
