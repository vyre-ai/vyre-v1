// The words of a mail the person wrote and has not sent. An agent's card is not kept: it may be cleared.
import { keptWords } from "../kept-words.ts";
import type { Draft } from "./queries.ts";

const HAND = "new";
const reply = (id: string): string => "reply:" + id;

export interface KeptMail {
  hand(): Draft | null;
  /** only a mail written by hand is kept; a card with nothing in it is nothing to keep */
  keepHand(d: Draft | null | undefined): void;
  dropHand(): void;
  reply(id: string): string | null;
  /** `drafted` is the draft as it came: words that are still the agent's are not the person's to keep */
  keepReply(id: string, words: string | undefined, drafted: string | undefined): void;
  dropReply(id: string): void;
}

export function keptMail(): KeptMail {
  const box = keptWords("mail");
  const read = <T,>(at: string): T | null => {
    try {
      const v = box.get(at);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null; // not readable: nothing was kept
    }
  };
  return {
    hand: () => read<Draft>(HAND),
    keepHand: (d) => { if (d?.hand) box.set(HAND, d.addr || d.subj || d.body ? JSON.stringify(d) : ""); },
    dropHand: () => { box.delete(HAND); },
    reply: (id) => read<string>(reply(id)),
    keepReply: (id, words, drafted) => { if (words !== undefined && drafted !== undefined) box.set(reply(id), words === drafted ? "" : JSON.stringify(words)); },
    dropReply: (id) => { box.delete(reply(id)); },
  };
}
