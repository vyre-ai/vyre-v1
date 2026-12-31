// What a person changed in a draft, as how they write (TRUST-2.0, "Learning"). The lesson is built only from the fixed sentences and words in this file, never from the draft: a name, an amount or a
// secret that was in a mail has no way into memory. No model, so it costs nothing.

const GREETINGS = ["Hi", "Hello", "Hey", "Dear", "Good morning", "Good afternoon"];
const SIGNOFFS = ["Best regards", "Kind regards", "Warm regards", "Best wishes", "Many thanks", "Thank you", "Best", "Regards", "Thanks", "Cheers", "Warmly", "Sincerely"];
/** Stock phrases a person may cut. Each is one the agent can simply not write. */
const STOCK = ["I hope this finds you well", "I hope you are well", "I hope you're well", "just checking in", "just following up", "please don't hesitate", "please do not hesitate", "I wanted to reach out", "at your earliest convenience"];

const lines = (s: string): string[] =>
  s
    .replace(/\u2019/g, "\x27")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
const words = (s: string): number => s.split(/\s+/).filter((w) => w !== "").length;
/** The greeting a message opens with. "Dear" and the rest only when a short line carries it: "Hi, the report is late and ..." is the message itself. */
const greeting = (l: string[]): string | null => GREETINGS.find((g) => new RegExp(`^${g}\\b[^.!?]{0,40}[,!:]?$`, "i").test(l[0] ?? "")) ?? null;
/** The sign-off on one of the last three lines, alone or before a comma. */
const signoff = (l: string[]): string | null => SIGNOFFS.find((s) => l.slice(-3).some((x) => new RegExp(`^${s}\\s*[,!.]?$`, "i").test(x))) ?? null;

/** Up to two sentences about how the sent words differ from the drafted ones. Null when they differ in nothing that says how the person writes (a corrected figure, another date). */
export function styleLesson(drafted: string, sent: string): string | null {
  const a = lines(drafted);
  const b = lines(sent);
  if (a.length === 0 || b.length === 0) return null;
  const [was, now] = [a.join("\n"), b.join("\n")];
  const out: string[] = [];
  const [g0, g1] = [greeting(a), greeting(b)];
  if (g1 && g1 !== g0) out.push(`Open a message with "${g1}".`);
  else if (g0 && !g1) out.push("Start with the point, with no greeting line.");
  const [s0, s1] = [signoff(a), signoff(b)];
  if (s1 && s1 !== s0) out.push(`Sign off with "${s1}".`);
  else if (s0 && !s1) out.push("Leave out the closing line before the name.");
  const cut = STOCK.find((p) => was.toLowerCase().includes(p.toLowerCase()) && !now.toLowerCase().includes(p.toLowerCase()));
  if (cut) out.push(`Do not write "${cut}".`);
  if (words(was) >= 30 && words(now) <= words(was) * 0.65) out.push("Write shorter: say it in about half the words.");
  else if (words(was) >= 15 && words(now) >= words(was) * 1.6) out.push("Give more detail than a very short draft.");
  if (/!(\s|$)/.test(was) && !/!(\s|$)/.test(now)) out.push("Use no exclamation marks.");
  const listed = (l: string[]): boolean => l.filter((x) => /^([-*\u2022]|\d+[.)])\s/.test(x)).length >= 2;
  if (listed(b) && !listed(a)) out.push("Put separate points in a list.");
  return out.length ? out.slice(0, 2).join(" ") : null;
}
