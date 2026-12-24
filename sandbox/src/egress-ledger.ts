// The seam where a filled request becomes a ledger entry (K5, K6, K9). The egress proxy calls `recordKeyUse` for every request it fills or withholds; the door (kernel, host/src/invoke.ts) installs the sink
// that writes the entry. Until it does, nothing is written: a filled request is only an egress event (sandbox/src/egress.ts), which is not a ledger entry. The known-gap test names this.
// Item ids, host and method only: never a value, a placeholder, a path or a query.
export interface KeyUseEntry {
  itemId: string;
  host: string;
  method: string;
  action: "filled" | "withheld" | "answer_withheld";
}

let sink: ((e: KeyUseEntry) => void | Promise<void>) | null = null;
let isLedger = false;

/**
 * Install what records a filled request. The proxy does not fill a key while none is installed, and does not fill it when recording fails. `ledger`: it writes a kernel ledger entry (the door); without it the
 * record is only a log line. Null takes it away.
 */
export function setKeyUseSink(
  f: ((e: KeyUseEntry) => void | Promise<void>) | null,
  o: { ledger?: boolean } = {},
): void {
  sink = f;
  isLedger = f !== null && o.ledger === true;
}

/** Is the sink a ledger entry (the door), not just a log line? */
export const keyUseIsLedger = (): boolean => isLedger;

/** Record one request that carried a placeholder. Rejects when there is no sink or the write fails: a request that is to be filled waits for this and is refused when it rejects. */
export async function recordKeyUse(e: KeyUseEntry): Promise<void> {
  if (sink === null) throw new Error("nothing records the use of a key");
  await sink(e);
}

/** Is a sink installed (the door slice has landed)? */
export const keyUseRecorded = (): boolean => sink !== null;
