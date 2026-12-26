// The line under an agent name that says what it does ("Looks after the rental flats"). A model asked for one may still answer as a note to another machine
// ("Use when you need help with..."), so what it says is put into plain words here, whatever it was asked.

const USE = /^use(?: (?:me|it|them|this(?: (?:teammate|agent|helper))?|the (?:teammate|agent|helper)))? (when|whenever|if|for|to)\b\s*/i;
const YOU = /^you (?:need|want|would like|have)\b\s*(?:(?:some )?(?:help|a hand|assistance|someone|somebody)\b\s*)?/i;

/** "Use when you need help with the flats" is "Helps with the flats". */
function unUse(line: string): string {
  const use = USE.exec(line);
  if (!use) return line;
  const word = (use[1] as string).toLowerCase();
  const rest = line.slice(use[0].length);
  if (!/\w/.test(rest)) return "";
  if (word === "to" || word === "for") return `Helps ${word === "to" ? "to" : "with"} ${rest}`;
  const you = YOU.exec(rest);
  if (!you) return `Helps ${word} ${rest}`;
  const task = rest.slice(you[0].length);
  if (/^(to|with)\b/i.test(task)) return `Helps ${task}`;
  return /\w/.test(task) ? `Helps with ${task}` : "";
}

/** One line, in plain words, with no full stop at its end (the screen and AGENT.md add their own) and none between sentences. "" when nothing of a job is left. */
export function plainJob(line: string): string {
  const one = line.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  // two sentences become one, so that nothing said is lost; a mark after a short word ("e.g.", "Mr.") does not end a sentence
  const joined = unUse(one)
    .replace(/[\s.!?,;:…]+$/, "")
    .replace(/(?<=[a-z]{3})[.!?]+ (?=[A-Z])([A-Z](?=[a-z]+s\b))?/g, (_, verb?: string) => `; ${verb?.toLowerCase() ?? ""}`);
  return joined;
}
