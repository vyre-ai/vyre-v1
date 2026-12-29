// The title of a waiting request, as a question the person can answer with the two buttons under it. The stored words stay: lists and the answered line still read them.
export function asQuestion(line: string): string {
  const m = /^(.+?) wants to (.+?)[.?]?$/s.exec(line);
  return m ? `Let ${m[1]} ${m[2]}?` : line;
}

/** What the yes button says: the verb of what the agent wants to do. Null where the sentence has none, and then the buttons stay as they were. */
export function askVerb(line: string): string | null {
  const verb = / wants to ([a-z]+)\b/.exec(line)?.[1];
  return verb && verb !== "do" ? verb[0]!.toUpperCase() + verb.slice(1) : null;
}
