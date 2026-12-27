// Chats a person brought from another app, found by name or words in the command bar. They are not threads, so neither the replica nor search.query has them; sessions.list gives the person their own (a Personal Space only).
import type { Hit } from "./model.ts";

const IMPORTED = "isc_";
const MOST = 20;

/** The address that opens one of them (places/chats/mounts/route.ts), else null for any other hit. */
export function importedHash(hit: Hit): string | null {
  return hit.kind === "chat" && hit.id.startsWith(IMPORTED) ? `subject=imported:${hit.id}` : null;
}

type Row = { conversationId: string; title: string };
type Call = (cap: string, input: unknown) => Promise<unknown>;

/** The server looks in their names and in what was said (sessions.list with `q`). A search that fails hides these rows only. */
export async function findImported(call: Call, text: string): Promise<Hit[]> {
  if (text.trim() === "") return [];
  const page = (await call("sessions.list", { q: text, limit: MOST }).catch(() => ({}))) as { sessions?: Row[] };
  return (page.sessions ?? []).map((r): Hit => ({ kind: "chat", id: r.conversationId, title: r.title, link: `vyre://chat/${r.conversationId}`, score: 0.8 }));
}
