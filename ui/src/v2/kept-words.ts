// Words typed and not sent, kept on this device so a reload or a closed app loses nothing. One person's per Space: the host says where, and signing out removes them.
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };
type All = Record<string, Record<string, unknown>>;

const NAME = "vyre.drafts";
let disk: Disk | null = null;
/** Bumped when the box changes hands: a map kept from before writes nothing into the next person's drafts. */
let era = 0;
export function keepDraftsIn(d: Disk | null): void {
  era += 1;
  disk = d;
}
/** The person signed out (apps/app unsent-box.ts): nothing still holding an old map writes or deletes after this. */
export function signedOut(): void {
  keepDraftsIn(null);
}

const readAll = (d: Disk): All => {
  try {
    const all: unknown = JSON.parse(d.getItem(NAME) ?? "{}");
    return all !== null && typeof all === "object" ? (all as All) : {};
  } catch {
    return {}; // unreadable: nothing was kept
  }
};

/** The unsent words of one box (the room, Home, the phone), by the place they were typed for. An empty string is no words. */
export function keptWords(box: string): Map<string, string> {
  const d = disk;
  const mine = era;
  const words = new Map<string, string>();
  if (!d) return words;
  for (const [at, text] of Object.entries(readAll(d)[box] ?? {})) if (typeof text === "string") words.set(at, text);
  // only the place that changed is written: another chat open beside this one keeps its own words
  const write = (place: string, text: string | undefined): void => {
    if (mine !== era) return;
    try {
      const all = readAll(d);
      const kept = { ...all[box] };
      if (text === undefined) delete kept[place];
      else kept[place] = text;
      d.setItem(NAME, JSON.stringify({ ...all, [box]: kept }));
    } catch {
      return; // storage that is full: the words stay on the screen, only a reload would lose them
    }
  };
  const set = words.set.bind(words);
  const drop = words.delete.bind(words);
  words.delete = (at) => {
    if (mine !== era) return false;
    const had = drop(at);
    if (had) write(at, undefined);
    return had;
  };
  words.set = (at, text) => {
    if (mine !== era) return words;
    if (!text) words.delete(at);
    else if (words.get(at) !== text) {
      set(at, text);
      write(at, text);
    }
    return words;
  };
  return words;
}

/** One half-made thing of a box (a form, a draft), kept the same way. null forgets it. Never one that holds a secret. */
export function keptThing<T extends object>(box: string): { get(): T | null; set(thing: T | null): void } {
  const words = keptWords(box);
  return {
    get() {
      try {
        const kept: unknown = JSON.parse(words.get("it") ?? "null");
        return kept !== null && typeof kept === "object" ? (kept as T) : null;
      } catch {
        return null; // unreadable: nothing was kept
      }
    },
    set: (thing) => void words.set("it", thing ? JSON.stringify(thing) : ""),
  };
}
