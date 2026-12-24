// A task sits on a record. When that record is a project's own, this is the project. One place for the lookup: the Forum and the finished-work report both need it.
type Call = (cap: string, input: unknown) => Promise<unknown>;

export async function projectOfRecord(call: Call, recordId: string): Promise<string | null> {
  let cursor: string | undefined;
  do {
    const page = (await call("projects.list", { limit: 100, ...(cursor ? { cursor } : {}) })) as {
      projects?: Array<{ projectId: string; recordId: string }>;
      next?: string;
    };
    const found = page.projects?.find((p) => p.recordId === recordId);
    if (found) return found.projectId;
    cursor = page.next;
  } while (cursor);
  return null;
}
