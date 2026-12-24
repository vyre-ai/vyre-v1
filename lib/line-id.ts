// The same request and answer always give the same message id, so a repeat writes one line. Chat writes the lines; the engine has to know them again.
/** A message id (`msg_` and 32 hex digits) that is the same for the same request and answer: four seeded 32-bit mixes of the text. */
export function lineId(requestId: string, answer: string): string {
  const text = `${requestId}|${answer}`;
  let out = "";
  for (const seed of [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca6b]) {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    out += h.toString(16).padStart(8, "0");
  }
  return `msg_${out}`;
}
