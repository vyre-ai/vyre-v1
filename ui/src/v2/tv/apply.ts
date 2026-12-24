// Carries out what a sentence asked, and says how to take it back.
import { nameOf } from "./slides.ts";
import { fieldsOf } from "./say.ts";
import type { Ask } from "./say.ts";
import type { Slide } from "./queries.ts";

export type Act = (name: string, input: unknown) => Promise<unknown>;
export type Undo = () => Promise<void>;

export interface Done {
  /** what to tell the person, "" for nothing */
  note: string;
  /** what "Undo" does now */
  undo: Undo | null;
  /** the slide to put up */
  show?: string;
  /** ask what the new slide should show */
  adding?: true;
}

export interface Here {
  slides: Slide[];
  at: string | null;
  act: Act;
  /** the undo that is waiting */
  last: Undo | null;
}

const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : (l[0] ?? ""));
const idOf = (made: unknown): string => (made as { id: string }).id;

export async function apply(ask: Ask, { slides, at, act, last }: Here): Promise<Done> {
  const place = (id: string): number => slides.findIndex((s) => s.id === id);
  const send = async (name: string, inputs: unknown[]): Promise<void> => {
    for (const input of inputs) await act(name, input);
  };

  if (ask.do === "tell") return { note: ask.note, undo: last };
  if (ask.do === "show") return { note: ask.note, undo: last, show: ask.id };
  if (ask.do === "ask") return { note: "", undo: last, adding: true };
  if (ask.do === "undo") {
    if (!last) return { note: "Nothing to undo.", undo: null };
    await last();
    return { note: "", undo: null };
  }
  if (ask.do === "add") {
    const id = idOf(await act("tv.add", { slide: ask.slide }));
    // it goes after the slide that is up; the server puts a new one at the end
    const to = place(at ?? "") + 1;
    if (to > 0 && to < slides.length) await act("tv.move", { id, to });
    return { note: `${nameOf(ask.slide)}: added.`, undo: () => send("tv.remove", [{ id }]), show: id };
  }
  if (ask.do === "change") {
    const back = ask.changes.map(({ id }) => ({ id, slide: fieldsOf(slides[place(id)]!) }));
    await send("tv.change", ask.changes);
    return { note: ask.note, undo: () => send("tv.change", back), show: ask.show };
  }
  if (ask.do === "move") {
    const from = place(ask.id);
    await act("tv.move", { id: ask.id, to: ask.to });
    return { note: ask.note, undo: () => send("tv.move", [{ id: ask.id, to: from }]), show: ask.id };
  }
  // in the order they stand, so each one finds its old place again
  const gone = slides.flatMap((s, i) => (ask.ids.includes(s.id) ? [{ s, i }] : []));
  await send("tv.remove", gone.map(({ s }) => ({ id: s.id })));
  return {
    note: `${list(gone.map(({ s }) => nameOf(s)))}: removed.`,
    undo: async () => {
      for (const { s, i } of gone) await act("tv.move", { id: idOf(await act("tv.add", { slide: fieldsOf(s) })), to: i });
    },
  };
}
