// The title of a waiting request, as a question the person can answer with the two buttons under it. The stored words stay: lists and the answered line still read them.
export function asQuestion(line: string): string {
  const m = /^(.+?) wants to (.+?)[.?]?$/s.exec(line);
  return m ? `Let ${m[1]} ${m[2]}?` : line;
}
