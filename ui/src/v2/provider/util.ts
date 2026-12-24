// Small shared helpers of the two providers.

let unique = 0;

/** A string that is equal for equal data, so a watch can tell whether an answer changed. Data that cannot be written as JSON counts as always changed. */
export function fingerprint(v: unknown): string {
  try {
    return JSON.stringify(v) ?? "undefined";
  } catch {
    return `unwritable:${unique++}`;
  }
}
