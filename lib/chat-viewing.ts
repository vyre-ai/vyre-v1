// Which chat a person has open right now, as their app last said (read by sites, for a published page, and by chat, for a tab an agent opens). The app says it when it opens a chat and again every half minute while the chat stays open (sites.chat_viewing). An
// artifact an agent publishes in a turn that person asked is opened for them only while this says the chat is open; otherwise the card in the chat says Open. Memory only: a restart
// forgets, and then a card is all that happens. Nothing here is kept, shown to anyone else, or about where the person is beyond "this chat is open for them".

/** How long a report counts. The app repeats it every 30 seconds. */
export const VIEWING_MS = 75_000;
const MAX = 2000;
/** One thing open beside a chat, as the app said it. byAgent: an agent working in this chat opened it, so it may put it away. */
export type Beside = { targetType: string; targetId: string; title?: string; byAgent?: boolean };
const seen = new Map<string, { until: number; beside: Beside[] }>();

const keyOf = (person: string, thread: string): string => `${person}|${thread}`;

/** The person's app has this chat open at `now`. A report without a list keeps the list it said last. */
export function noteViewing(person: string, thread: string, now: number, beside?: Beside[]): void {
  if (seen.size >= MAX) for (const [k, v] of seen) if (v.until <= now) seen.delete(k);
  if (seen.size >= MAX) seen.delete(seen.keys().next().value as string);
  const key = keyOf(person, thread);
  seen.set(key, { until: now + VIEWING_MS, beside: beside ?? seen.get(key)?.beside ?? [] });
}

/** Whether that person's app reported this chat open within the last VIEWING_MS. */
export function isViewing(person: string, thread: string, now: number): boolean {
  return besideOf(person, thread, now) !== null;
}

/** What that person has open beside the chat, or null when the chat is not on their screen. */
export function besideOf(person: string, thread: string, now: number): Beside[] | null {
  const v = seen.get(keyOf(person, thread));
  if (v === undefined) return null;
  if (v.until <= now) {
    seen.delete(keyOf(person, thread));
    return null;
  }
  return v.beside;
}

/** How long an agent waits for the screen to say it opened what was asked for. */
export const OPEN_WAIT_MS = 8_000;
let openWait = OPEN_WAIT_MS;
const waiting = new Map<string, Set<(opened: boolean) => void>>();

/** Waits for that person\x27s screen to report this thing open. Ask before the line that opens it is written, so a quick screen is not missed. */
export function awaitOpened(person: string, target: string): { done: () => Promise<boolean>; cancel: () => void } {
  const key = keyOf(person, target);
  let answer: (opened: boolean) => void = () => undefined;
  const said = new Promise<boolean>((res) => (answer = res));
  const all = waiting.get(key) ?? new Set();
  waiting.set(key, all.add(answer));
  const cancel = (): void => {
    all.delete(answer);
    if (!all.size && waiting.get(key) === all) waiting.delete(key);
    answer(false);
  };
  return {
    cancel,
    done: async () => {
      AbortSignal.timeout(openWait).addEventListener("abort", cancel, { once: true });
      const opened = await said;
      cancel();
      return opened;
    },
  };
}

/** That person\x27s screen has opened this thing. */
export function noteOpened(person: string, target: string): void {
  for (const answer of waiting.get(keyOf(person, target)) ?? []) answer(true);
}

/** Tests only: how long a wait lasts. */
export function setOpenWait(ms: number = OPEN_WAIT_MS): void {
  openWait = ms;
}

/** Tests only: forget everything. */
export function forgetViewing(): void {
  seen.clear();
  waiting.clear();
  openWait = OPEN_WAIT_MS;
}
