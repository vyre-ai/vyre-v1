// The words of a held mail draft, as one mark. The Gate takes it from what the person read; while that held send goes out the mark is pinned, and mail.send compares it with the draft it is about to send.
// The look at Allow happens first and the draft is read for sending later: without this a change in between would send words nobody read.

export interface Words {
  key: string;
  mark: string;
}

type Obj = Record<string, unknown>;
const who = (list: unknown): unknown[] => (Array.isArray(list) ? (list as Obj[]) : []).map((p) => [p?.["address"] ?? "", p?.["name"] ?? ""]);

/** sha-256 over who it is from and goes to (hidden copies too), the subject, the body and the files, the same whoever reads the draft. */
export async function wordsMark(d: { from?: unknown; files?: unknown; to?: unknown; cc?: unknown; bcc?: unknown; subject?: unknown; text?: unknown; html?: unknown }): Promise<string> {
  const all = JSON.stringify([d.from ?? "", d.files ?? [], who(d.to), who(d.cc), who(d.bcc), d.subject ?? "", d.text ?? null, d.html ?? null]);
  const sum = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(all));
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, "0")).join("");
}

const pins = new Map<string, Words[]>();

/** Pin these words; call what it returns when the send is over. */
export function pinWords(list: readonly Words[]): () => void {
  for (const p of list) pins.set(p.key, [...(pins.get(p.key) ?? []), p]);
  return () => {
    for (const p of list) {
      const rest = (pins.get(p.key) ?? []).filter((x) => x !== p);
      if (rest.length) pins.set(p.key, rest);
      else pins.delete(p.key);
    }
  };
}

export const hasPinnedWords = (key: string): boolean => pins.has(key);
/** Is this what was read by everyone whose send is going out right now? Words nobody pinned are. */
export const asPinnedWords = (key: string, mark: string): boolean => (pins.get(key) ?? []).every((p) => p.mark === mark);
