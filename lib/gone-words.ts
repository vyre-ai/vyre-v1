// A held delete of one thing: which field says which one, and the question with its name in it. The name comes from the server's own look (modules/gate/handlers/hold-gone.ts), never from the call.
import { HOLD_PHRASES } from "./hold-phrases.ts";

/** One thing is deleted, and this field of the call is its id. `with` are the other fields the call may carry and still be about that one thing only. */
export const GONE: Readonly<Record<string, { type: string; id: string; with?: readonly string[] }>> = {
  "agents.delete": { type: "agent", id: "agentId" },
  "agents.delete_for_good": { type: "agent", id: "agentId" },
  "files.delete": { type: "file", id: "fileId" },
  "files.folder.delete": { type: "folder", id: "folderId" },
  "files.folder.purge": { type: "folder", id: "folderId" },
  "files.purge": { type: "file", id: "fileId" },
  "notes.delete": { type: "note", id: "noteId" },
  "records.delete": { type: "record", id: "recordId", with: ["type"] },
  "records.purge": { type: "record", id: "recordId", with: ["type"] },
  "vault.item.delete": { type: "vault_item", id: "itemId" },
};

/** The id of the one thing a call deletes, or undefined when it is not such a call or does not say. */
export function goneId(cap: string, input: Readonly<Record<string, unknown>>): string | undefined {
  const field = GONE[cap]?.id;
  const id = field ? input[field] : undefined;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** "delete a file for good" with its name in it: "delete the file \u201cplan.pdf\u201d for good". */
export const goneWords = (cap: string, name: string): string =>
  (HOLD_PHRASES[cap] ?? "delete").replace(/\ban? (vault item|\w+)/, (_all, kind: string) => `the ${kind} \u201c${name}\u201d`);

/** The call says nothing but which one: what else is in it was written by whoever asked. */
export const onlyWhich = (cap: string, input: Readonly<Record<string, unknown>>): boolean => {
  const of = GONE[cap];
  return !!of && Object.keys(input).every((k) => k === of.id || k === "idempotencyKey" || !!of.with?.includes(k));
};
