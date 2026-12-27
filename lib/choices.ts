// The short options an agent offers to press (a ```choices block in its reply). The words are the agent's: pressing one sends them as the person's message, but they are never the person's own order.

/** How a press names itself in the idempotency key of its message, the way an answer to a card does. */
export const PICKED = "pick_";

const AN_ID = /^[a-z]{2,8}_[A-Za-z0-9-]+$/;
/** `[[Name|id]]` and `[[id|Name]]`: the name. Bold, italics and code: the words. */
const unmarked = (s: string): string =>
  s
    .replace(/\[\[([^\][|]{1,200})(?:\|([^\][]{0,200}))?\]\]/g, (_all, a: string, b: string | undefined) => (b?.trim() && !AN_ID.test(b.trim()) ? b : a).trim())
    .replace(/(?<![\w*`~])(\*\*|__|~~|\*|_|`)(?=\S)(.{1,200}?)(?<=\S)\1(?![\w*`~])/g, "$2");

/** What a button shows and what it sends, one and the same: a name as a name, and nothing in it that cannot be seen. A line far too long for a button stays as it is. */
export function plainChoice(option: string): string {
  let o = option.replace(/\p{Cf}/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  // marks inside marks: until there are none, so the words a button sends are plain already when they are looked up
  for (let was = ""; o !== was && o.length <= 1000; ) [was, o] = [o, unmarked(o)];
  return o.trim();
}

/** How many options are buttons (agents are told at most two). A longer list is for reading: the answer to it is typed. */
export const MOST_PRESSED = 2;

/** Whether an option can be a button: words to read at a glance, and never a command of the message box. */
export const canPress = (option: string): boolean => {
  const o = plainChoice(option);
  return o !== "" && o.length <= 160 && !o.startsWith("/");
};

/** The same sentence, however it is dressed up: capitals, spaces, list marks and end marks aside. */
export const bare = (line: string): string =>
  plainChoice(line.normalize("NFKC"))
    .replace(/^[>\s]*(?:(?:[-*+]|\d{1,2}[.)])\s+)*/, "")
    .replace(/[\s.!?,;:]+$/, "")
    .toLowerCase();

/** Whether these words are, as a whole, a line of a message that offers choices. Any line of it counts, so nothing hangs on how the block was written. */
export function isOffered(words: string, messages: readonly string[]): boolean {
  const said = bare(words);
  return said !== "" && messages.some((m) => /choices/i.test(m) && [...m.split("\n"), ...m.split(/[\r\n\u2028\u2029]/)].some((l) => bare(l) === said));
}
