// What one opened item says beyond its field names (ticket 329): the masked ending of a key, and what uses it.
// The ending goes only to a person who could show the whole value anyway, is worked out when the item is opened and is never stored.
import type { Field } from "./crypto.ts";

/** A short key gives away too much of itself in four characters. */
const MIN_HINTED = 20;
const PREFIX = /^(?:[A-Za-z]{1,8}[_-]){1,3}/;

/** "sk_live_••••58fd": the words a key starts with and its last four. Only for a key with one secret value. */
export function keyHint(fields: Field[]): string | undefined {
  const secrets = fields.filter((f) => f.secret !== false);
  const value = secrets.length === 1 ? secrets[0]!.value : "";
  if (value.length < MIN_HINTED || /\s/.test(value)) return undefined;
  return `${PREFIX.exec(value)?.[0] ?? ""}••••${value.slice(-4)}`;
}
