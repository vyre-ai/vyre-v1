// Which records are being turned into projects right now, in this process. projects.create writes its record first and the folder a moment later; the job that gives every project record a folder
// (ensureFolder) sees that record in between, without a folder, and made a second one. So whoever is at work on a record is written down here, and nobody else makes a folder for it meanwhile.
// It holds nothing over a restart: a record that a stop left without its folder is found by the sweep at the next start (backfill).
interface Work {
  recordId?: string;
  /** settles when the record has its id, or when there will be none */
  named: Promise<void>;
}
const working = new Map<string, Set<Work>>();

async function during<T>(space: string, w: Work, work: () => Promise<T>): Promise<T> {
  const all = working.get(space) ?? new Set<Work>();
  working.set(space, all.add(w));
  try {
    return await work();
  } finally {
    all.delete(w);
    if (all.size === 0) working.delete(space);
  }
}

/** Make a project whose record does not exist yet. `named` is told the id as soon as there is one. */
export async function makingNew<T>(space: string, work: (named: (recordId: string) => void) => Promise<T>): Promise<T> {
  let known!: () => void;
  const w: Work = { named: new Promise<void>((r) => (known = r)) };
  try {
    return await during(space, w, () =>
      work((recordId) => {
        w.recordId = recordId;
        known();
      }),
    );
  } finally {
    known();
  }
}

/** Work on the folder of a record that exists; undefined, and nothing done, when somebody else is at it. It waits only for records that have no id yet: one of them may be this one. */
export async function ifNobodyElse<T>(space: string, recordId: string, work: () => Promise<T>): Promise<T | undefined> {
  await Promise.all([...(working.get(space) ?? [])].map((w) => w.named));
  if ([...(working.get(space) ?? [])].some((w) => w.recordId === recordId)) return undefined;
  return during(space, { recordId, named: Promise.resolve() }, work);
}
