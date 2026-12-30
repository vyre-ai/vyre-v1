// Reading a long file a part at a time: the text of a big file from its pieces, and the places in it that hold a word. Only one piece is open at a time, so nothing holds the whole file.
import { PART_BYTES } from "../../../lib/file-limits.ts";

/** How much comes back when a big file is read with no length. */
export const DEFAULT_LENGTH = 25_000;
const AROUND = 300;
const PLACES = 10;

/** Lower case for A to Z only, so every place in the result is the same place in the original. */
const lower = (s: string): string => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());

export interface Part {
  text: string;
  truncated: boolean;
}

export function sliceText(text: string, offset: number, length: number | undefined): Part {
  const end = length === undefined ? text.length : Math.min(text.length, offset + length);
  return { text: text.slice(Math.min(offset, text.length), end), truncated: offset > 0 || end < text.length };
}

function report(word: string, places: string[], more: boolean): Part {
  if (places.length === 0) return { text: `Nothing in this file holds "${word}".`, truncated: false };
  const head = more ? `The first ${PLACES} places with "${word}"` : `Every place with "${word}" (${places.length})`;
  return { text: `${head}. The number is the offset to read from.\n\n${places.join("\n\n")}`, truncated: more };
}

const passage = (at: number, words: string): string => `[offset ${at}] ${words}`;

/** The places in a text that hold `word`. */
export function findText(text: string, word: string): Part {
  const hay = lower(text);
  const needle = lower(word);
  const places: string[] = [];
  let at = hay.indexOf(needle);
  while (at >= 0 && places.length < PLACES) {
    const from = Math.max(0, at - AROUND);
    places.push(passage(from, text.slice(from, at + needle.length + AROUND)));
    at = hay.indexOf(needle, at + needle.length + AROUND);
  }
  return report(word, places, at >= 0);
}

/** The places in a file of `size` bytes that hold `word`, read piece by piece; `read` gives the bytes at an offset. */
export function findInPieces(size: number, read: (offset: number, length: number) => Uint8Array, word: string): Part {
  const needle = Buffer.from(lower(word), "utf8");
  const places: string[] = [];
  let tail = Buffer.alloc(0);
  let next = 0; // the first file offset a new place may start at
  let more = false;
  for (let at = 0; at < size && !more; at += PART_BYTES) {
    const piece = read(at, PART_BYTES);
    const window = Buffer.concat([tail, piece]);
    const start = at - tail.length;
    const last = at + piece.length >= size;
    const hay = Buffer.from(window);
    for (let i = 0; i < hay.length; i++) if (hay[i]! >= 65 && hay[i]! <= 90) hay[i]! += 32;
    // a place too near the end of the window is found again with what follows it
    const until = last ? window.length : window.length - AROUND - needle.length;
    for (let i = hay.indexOf(needle, Math.max(0, next - start)); i >= 0 && i < until; i = hay.indexOf(needle, next - start)) {
      if (places.length === PLACES) {
        more = true;
        break;
      }
      const from = Math.max(0, i - AROUND);
      places.push(passage(start + from, window.subarray(from, i + needle.length + AROUND).toString("utf8")));
      next = start + i + needle.length + AROUND;
    }
    tail = window.subarray(Math.max(0, window.length - 2 * (AROUND + needle.length)));
  }
  return report(word, places, more);
}
