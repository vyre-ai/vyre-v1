// files.share gives access, which an agent never does on its own, and "You have not been given this" sent it to ask for Manage on its own page, which shared nothing. access.share on the same file is held for
// the person's press, so a refused agent is sent there. A file has no outside link at all, so that is said instead of making anyone ask for one. No ids in the words: what an agent reads has them taken out.
export function shareInstead(input: unknown): string {
  if ((input as { subject?: { kind?: unknown } } | null | undefined)?.subject?.kind === "link")
    return "A file has no outside link, so nothing was shared and nobody was asked. For somebody outside the Space, attach the file to an email to them. For somebody in the Space, call access_share with this file and that person: your person presses once.";
  return 'Nothing was shared yet. Call access_share now with resource {"type":"file","id": your fileId} and the same subject and level: it asks your person, who shares it with one press. Do not ask for access for yourself.';
}
