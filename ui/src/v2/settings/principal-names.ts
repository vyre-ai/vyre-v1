// The names behind ids, for the lines of the audit log and the requests for access. access.principals.list answers `ids` only inside a goal, so the list is read page by page until each id is found.
import type { LiveCall } from "../provider/types.ts";

export async function principalNames(call: LiveCall | undefined, ids: readonly string[]): Promise<Map<string, string>> {
  const want = new Set(ids.filter(Boolean)), found = new Map<string, string>();
  let cursor = "";
  for (let n = 0; call && want.size > 0 && n < 20; n++) {
    const page = ((await call("access.principals.list", { limit: 500, ...(cursor ? { cursor } : {}) })) ?? {}) as { principals?: { id: string; name: string }[]; next?: string };
    for (const p of page.principals ?? []) if (want.delete(p.id) && p.name && p.name !== p.id) found.set(p.id, p.name);
    if (!page.next) break;
    cursor = page.next;
  }
  return found;
}
