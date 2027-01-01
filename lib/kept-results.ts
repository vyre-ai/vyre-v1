// The whole text of long tool results an agent was given cut short (agent/src/tools/short-result.ts), so the middle can be read without running the call again. Here, in the shared folder,
// because the server has to empty it: everything is forgotten when anyone may see less (host/src/daemon/access.ts narrowsAccess), so a person who lost access cannot read on through it.
// Memory only, never a file. The oldest goes when the total is over the limit.

const KEPT_CHARS = 4_000_000;
const kept = new Map<string, string>();
let size = 0;

/** False when the text is too large to keep at all. */
export function keepResult(key: string, text: string): boolean {
  if (text.length > KEPT_CHARS) return false;
  if (kept.has(key)) return true;
  kept.set(key, text);
  size += text.length;
  for (const [k, v] of kept) {
    if (size <= KEPT_CHARS) break;
    kept.delete(k);
    size -= v.length;
  }
  return true;
}

export const keptResult = (key: string): string | undefined => kept.get(key);

export function forgetKept(): void {
  kept.clear();
  size = 0;
}
