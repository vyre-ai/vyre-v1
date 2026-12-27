// The question a person answers before an agent's Forum post is read by others: the place comes first and then how many read it, so a list that cuts the line still shows both.
import { visibleText } from "../../../lib/visible-text.ts";

export interface WiderPost {
  input: Record<string, unknown>;
  readers: string[] | null;
  topic?: { name: string; isNew: boolean };
  project?: string;
}

/** In a project, where the whole team may read, the rest is counted. People chosen for a topic are all named. */
const MOST = 12;
/** A name inside quotes can not close them and go on in Vyre's voice, and a line break or a hidden sign in it shows as its code. */
const quoted = (s: string): string => `"${visibleText(s, s.length).replace(/["\u201c\u201d]/g, "'")}"`;

function people(ids: readonly string[], person: string, nameOf: (id: string) => string, most: number): string {
  const others = ids.filter((p) => p !== person).map(nameOf).sort((a, b) => a.localeCompare(b));
  if (others.length === 0) return "only you so far";
  if (others.length <= 3) return `${others.join(", ")} and you`;
  const rest = others.length - most;
  return `you and ${others.length} others: ${others.slice(0, most).join(", ")}${rest > 0 ? `, ${rest} more` : ""}`;
}

/** "Post this in the Forum topic "News", for everyone who works here". */
export function forumAsk(w: WiderPost, person: string, nameOf: (id: string) => string): string {
  const who = w.readers === null ? "everyone who works here" : people(w.readers, person, nameOf, w.topic ? Infinity : MOST);
  const at = w.topic ? `in the ${w.topic.isNew ? "new " : ""}Forum topic ${quoted(w.topic.name)}` : w.project !== undefined ? `in the Forum of the project ${quoted(w.project)}` : "in the Forum";
  return `Post this ${w.input["postId"] === undefined ? "" : "reply "}${at}, for ${who}`;
}
