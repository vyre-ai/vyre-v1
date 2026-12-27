// Messages that have left the box and that the server does not have yet. Each one is kept on this device until the server answers, so a weak line, a reload or a
// closed tab loses nothing: it is shown as "Sending" and sent again with the same key, which the server uses to post it once.
import { isGoAhead } from "../../../lib/asked.ts";
import { PICKED } from "../../../lib/choices.ts";
import { refused } from "./forum/outbox.ts";

export interface Unsent {
  key: string;
  /** who wrote it: nobody else signed in on this device ever sends it */
  me: string;
  thread: string;
  text: string;
  at: number;
  /** for a new chat in a project, until the chat exists and `thread` is filled in */
  project?: string;
  /** how many messages of mine with these words the chat already had, so the one that arrives is not shown twice */
  had?: number;
  /** it did not get through and is back in the box: never sent by itself */
  held?: boolean;
  /** the box it was typed in, when that is not the chat it goes to (Home, a new chat in a project): one message, waiting in both */
  from?: string;
  /** the names of files that went with it: files cannot be kept, so the person is asked to choose them again */
  files?: string;
  /** those files by name and size, so the same ones chosen again are the same message */
  mark?: string;
  /** the message this one answers */
  replyTo?: string;
  /** the words in it that came from a pressed option: the agent's, whatever is written beside them */
  picked?: string;
}
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };

const NAME = "vyre.unsent";
/** After this it is not sent by itself any more: the person may no longer mean it. It goes back to the box. */
export const FRESH_MS = 10 * 60_000;
/** Said when this browser cannot keep the words (no storage, or it is full). */
export const CANNOT_KEEP = "This browser can\u2019t keep this if you leave. Stay here until it\u2019s sent.";

const going = new Set<string>();
const hearing = new Set<(e: Unsent) => void>();
/** Told when a message has arrived, so a box still showing those words can be emptied: pressing Send there would say them twice. */
export const onArrived = (f: (e: Unsent) => void): (() => void) => (hearing.add(f), () => void hearing.delete(f));
const arrivedNow = (e: Unsent): void => hearing.forEach((f) => f(e));
let leaving = false;
const memory = (): Disk => {
  const held = new Map<string, string>();
  return { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) };
};
let disk: Disk | null = memory();
/** What the disk would not take: held here for as long as the page is open. */
let only: Unsent[] | null = null;

// a request cut off because the page is closing is not a refusal
const page = globalThis as { addEventListener?: (n: string, f: () => void) => void };
page.addEventListener?.("pagehide", () => (leaving = true));
page.addEventListener?.("pageshow", () => (leaving = false));

/** The app says where this person's words are kept on this device (apps/app unsent-box.ts). Null: this browser cannot keep them. */
export function keepIn(d: Disk | null): void {
  disk = d;
  only = null;
  leaving = false;
  going.clear();
}

function all(): Unsent[] {
  if (only) return only;
  try {
    const v = JSON.parse(disk?.getItem(NAME) ?? "[]") as unknown;
    // a device may still hold the two lists of this file mixed in one: only words are words
    return Array.isArray(v) ? (v as Unsent[]).filter((e) => typeof e?.key === "string" && typeof e.text === "string") : [];
  } catch {
    return [];
  }
}

/** False when it could not be written down: it would not survive a reload. */
function save(list: Unsent[]): boolean {
  try {
    if (!disk) throw new Error("no storage");
    disk.setItem(NAME, JSON.stringify(list));
    only = null;
    return true;
  } catch {
    only = list;
    return false;
  }
}

export const unsent = (thread: string, me: string): Unsent[] => all().filter((e) => e.thread === thread && e.me === me && !e.held);
/** The words on their way to a chat, for a window drawn before anything is known of it. This device holds one person's box only. */
export const pending = (thread: string): Unsent[] => {
  const sent = justSent.get(thread);
  justSent.delete(thread);
  return [...(sent ? [sent] : []), ...all().filter((e) => e.thread === thread && !e.held)];
};
/** Gone from the box and not yet read back: the chat that is drawn next still shows it, once. */
const justSent = new Map<string, Unsent>();
/** Your chat with the Assistant, as last found: Enter opens it at once, with nothing asked first. */
export interface MainChat { me: string; thread: string; name: string; agent: string }
const MAIN = "vyre.main";
export function mainChat(me: string): MainChat | null {
  try {
    const v = JSON.parse(disk?.getItem(MAIN) ?? "null") as MainChat | null;
    return v && v.me === me && typeof v.thread === "string" && v.thread ? v : null;
  } catch {
    return null;
  }
}
/** False when there is nowhere to keep it: the next Enter then asks again. */
export function setMainChat(v: MainChat | null): boolean {
  try {
    disk?.setItem(MAIN, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}
const stopped = new Set<(e: Unsent) => void>();
/** Told when a message did not get through, so an open chat can put the words back where they can be sent. */
export const onHeld = (f: (e: Unsent) => void): (() => void) => (stopped.add(f), () => void stopped.delete(f));
export const forget = (key: string): void => void save(all().filter((e) => e.key !== key));

/** The words for the box: one message that did not get through, or waited too long to send by itself. It stays kept. */
export function takeOld(thread: string, me: string, now: number): string[] {
  for (const e of unsent(thread, me)) if (!going.has(e.key) && now - e.at > FRESH_MS) keep({ ...e, held: true });
  const text = shown(thread, me)?.text;
  return text ? [text] : [];
}

/** Saves it, or saves what is now known about it (the chat it goes to). */
export const keep = (e: Unsent): boolean => save([...all().filter((x) => x.key !== e.key), marked(e)]);
/** A press remembers which words were the option's, also when it takes the place of one that did not get through. */
const marked = (e: Unsent): Unsent =>
  e.picked || !e.key.startsWith(PICKED) ? e : { ...e, picked: all().find((x) => x.me === e.me && x.thread === e.thread && x.picked && e.text.includes(x.picked))?.picked ?? e.text };

/** True while the same words to the same chat are still on their way: with the words left in the box, a second press must not say them twice. */
export const onItsWay = (e: Unsent): boolean =>
  all().some((x) => x.key !== e.key && going.has(x.key) && x.me === e.me && x.text === e.text && (!e.thread || x.thread === e.thread));

export const newKey = (): string => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** words that did not get through: they are in the box, and stay on this device until they are sent or deleted */
const waiting = (box: string, me: string): Unsent[] => all().filter((e) => (e.thread === box || e.from === box) && e.me === me && e.held);
/** What a box holds: one waiting message, its own before one from elsewhere. Two joined would be sent as a new third, and one of them may already have arrived. */
const shown = (box: string, me: string): Unsent | undefined => {
  const all = waiting(box, me);
  return all.find((e) => (e.from ?? e.thread) === box) ?? all[0];
};
/** The same words waiting in this box: sending them again is the same message. */
export const again = (me: string, box: string, text: string): Unsent | undefined => waiting(box, me).find((e) => e.text === text);
/** Words that also wait in another box (typed on Home, sent from the chat) stay one message there, so that box hears when it arrives. */
export const alsoIn = (me: string, box: string, text: string): Pick<Unsent, "from"> => {
  const from = again(me, box, text)?.from;
  return from === undefined ? {} : { from };
};
/** The files that could not be kept with the words this box holds. */
export const lostFiles = (box: string, me: string): string => shown(box, me)?.files ?? "";
/** Lets go of what the box holds. Another message waiting behind it stays, and comes into the box later. */
export const letGo = (box: string, me: string): void => {
  const gone = shown(box, me);
  if (gone) forget(gone.key);
};

/** Writes words down in place of older ones waiting for the same box: those had come back into it, so what is sent from it now replaces them. */
export const replace = (e: Unsent): boolean => {
  const m = marked(e);
  letGo(e.from ?? e.thread, e.me);
  return keep(m);
};

/** Whether these words hold an option that was pressed and came back into this box: then they are not the person's own order, whatever is written beside them. */
export const isPress = (me: string, box: string, text: string): boolean => waiting(box, me).some((e) => !!e.picked && text.includes(e.picked));

/** The key to send these words with: the old one when they are words that did not get through, because only the answer may have been lost and the server then still posts them once. The key of a pressed option says that it was pressed: the words are the agent's. */
export const keyFor = (me: string, thread: string, text: string, pressed = false): string =>
  again(me, thread, text)?.key ?? (pressed || isPress(me, thread, text) ? PICKED : "") + newKey();

/** Keeps the message, sends it, and forgets it once the server has answered (a refusal too: then the words go back to the box). */
export async function deliver(e: Unsent, post: (e: Unsent) => Promise<boolean>): Promise<boolean> {
  replace(e);
  going.add(e.key);
  const box = e.from ?? e.thread; // a new chat gets its number while it is sent; the box it was typed in does not
  try {
    const ok = await post(e);
    forget(e.key);
    if (ok) justSent.set(e.thread, e);
    if (ok) arrivedNow({ ...e, from: box });
    return ok;
  } catch (err) {
    if (refused(err)) {
      const m = marked(e);
      forget(e.key);
      // back in the box they are still the agent's words: written down as a press that has not been sent
      if (m.picked) keep({ ...m, key: PICKED + newKey(), held: true });
    } else if (!leaving) keep({ ...e, ...(e.thread === box ? {} : { from: box }), held: true });
    stopped.forEach((f) => f(e));
    throw err;
  } finally {
    going.delete(e.key);
  }
}

/** What a reload cut off goes out again. One that fails stays for the next try. */
export async function resend(me: string, now: number, post: (e: Unsent) => Promise<boolean>): Promise<void> {
  if (!me) return;
  for (const e of all()) {
    if (e.me !== me || e.held || going.has(e.key) || now - e.at > FRESH_MS) continue;
    // a late "yes" could press a card that came up meanwhile: it goes back to the box, to be sent after looking
    if (isGoAhead(e.text)) {
      keep({ ...e, held: true });
      continue;
    }
    going.add(e.key);
    // one that is still not through stays written down for the next try
    const arrived = await post(e).then(
      (ok) => ok,
      () => false,
    );
    if (arrived) forget(e.key), arrivedNow(e);
    going.delete(e.key);
  }
}

/** A message deleted here that the server has not answered for yet. Kept like unsent words: closing the page during Undo must not bring it back. */
export interface Doomed {
  me: string;
  thread: string;
  id: string;
}
const DOOMED = "vyre.deleting";
export function doomed(me: string): Doomed[] {
  try {
    const v = JSON.parse(disk?.getItem(DOOMED) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Doomed[]).filter((x) => x?.me === me && typeof x.id === "string") : [];
  } catch {
    return [];
  }
}
function writeDoomed(change: (list: Doomed[]) => Doomed[]): boolean {
  try {
    const v = JSON.parse(disk?.getItem(DOOMED) ?? "[]") as unknown;
    disk?.setItem(DOOMED, JSON.stringify(change(Array.isArray(v) ? (v as Doomed[]) : [])));
    return true;
  } catch {
    // nowhere to keep it: the delete still goes after Undo, and at once when the page closes
    return false;
  }
}
export const doom = (d: Doomed): boolean => writeDoomed((l) => [...l.filter((x) => x.id !== d.id), d]);
export const spare = (id: string): boolean => writeDoomed((l) => l.filter((x) => x.id !== id));

/** How many messages of mine in this chat are exactly these words. */
export const said = (v: { messages: readonly unknown[] }, me: string, text: string): number =>
  v.messages.filter((m) => {
    const x = m as { k?: string; by?: string; text?: string };
    return x.k === "m" && x.by === me && x.text === text;
  }).length;
