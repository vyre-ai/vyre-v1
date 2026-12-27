// Lights the found words where they stand, without touching what is drawn: ranges handed to the browser's highlighter.

/** Where `q` stands in the pieces of one message, as [piece, offset] pairs for both ends. Words may run across pieces (a link, bold). */
export function spans(pieces: readonly string[], q: string): { from: [number, number]; to: [number, number] }[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const all = pieces.join("");
  const low = all.toLowerCase();
  // a few letters lower-case to more than one: offsets would slide, so such a text is matched as written
  const hay = low.length === all.length ? low : all;
  const place = (at: number, end: boolean): [number, number] => {
    let i = 0;
    let rest = at;
    while (i < pieces.length - 1 && (end ? rest > (pieces[i] as string).length : rest >= (pieces[i] as string).length)) rest -= (pieces[i++] as string).length;
    return [i, rest];
  };
  const out: { from: [number, number]; to: [number, number] }[] = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) out.push({ from: place(at, false), to: place(at + needle.length, true) });
  return out;
}

type Registry = { set(name: string, h: unknown): void; delete(name: string): void };
const ALL = "rm-find";
const NOW = "rm-find-now";
const SPOT = "rm-spot";

/** The words of one message, without its name, time and buttons. */
function textNodes(message: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = message.ownerDocument.createTreeWalker(message, 4 /* text */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(".hd, .tm, .rm-bar, .rm-mmenu, .rm-mark, .rm-editrow, .rm-editwhy, .rm-undo")) nodes.push(n as Text);
  return nodes;
}

/** Where to mark a message a search found: the words as typed; else each of them; else (found by another form of a word) all of it. */
export function spotSpans(pieces: readonly string[], q: string): ReturnType<typeof spans> {
  const whole = spans(pieces, q);
  if (whole.length) return whole;
  const each = q.split(/\s+/).filter((w) => w.length > 1).flatMap((w) => spans(pieces, w));
  if (each.length) return each.sort((a, b) => a.from[0] - b.from[0] || a.from[1] - b.from[1]);
  const last = pieces.length - 1;
  return last < 0 ? [] : [{ from: [0, 0], to: [last, (pieces[last] as string).length] }];
}

export function createMarks(win: Window & typeof globalThis) {
  const registry = (win.CSS as unknown as { highlights?: Registry } | undefined)?.highlights;
  const Light = (win as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

  const clear = (): void => {
    registry?.delete(ALL);
    registry?.delete(NOW);
  };

  const rangeOf = (nodes: Text[], s: { from: [number, number]; to: [number, number] }, doc: Document): Range => {
    const r = doc.createRange();
    r.setStart(nodes[s.from[0]] as Text, s.from[1]);
    r.setEnd(nodes[s.to[0]] as Text, s.to[1]);
    return r;
  };

  return {
    clear,
    unspot(): void {
      registry?.delete(SPOT);
    },
    /** Marks one message a search found; hands back the first marked place, to be brought into view. */
    spot(message: HTMLElement, q: string): Range | null {
      const nodes = textNodes(message);
      const found = spotSpans(nodes.map((n) => n.data), q).map((s) => rangeOf(nodes, s, message.ownerDocument));
      if (registry && Light) registry.set(SPOT, new Light(...found));
      return found[0] ?? null;
    },
    /** Lights every match under `root` and one of them more: the one named `on` if it is still there, else the one at `at` (0 is the newest). */
    light(root: HTMLElement, q: string, at: number, on?: string): { total: number; shown: number; on?: string; range: Range | null } {
      const doc = root.ownerDocument;
      const found: Range[] = [];
      const names: string[] = [];
      // under two letters nearly everything matches: nothing is lit yet
      if (q.trim().length < 2) q = "";
      for (const message of Array.from(root.querySelectorAll<HTMLElement>("[data-mk], .note"))) {
        const nodes = textNodes(message);
        const who = message.dataset["mk"] ?? "note:" + message.dataset["id"];
        for (const [k, s] of spans(nodes.map((n) => n.data), q).entries()) {
          names.push(who + "#" + k);
          found.push(rangeOf(nodes, s, doc));
        }
      }
      clear();
      const total = found.length;
      if (!total) return { total, shown: 0, range: null };
      const kept = on === undefined ? -1 : names.indexOf(on);
      const shown = kept >= 0 ? total - 1 - kept : ((at % total) + total) % total;
      const range = found[total - 1 - shown] as Range;
      if (registry && Light) {
        registry.set(ALL, new Light(...found.filter((r) => r !== range)));
        registry.set(NOW, new Light(range));
      }
      return { total, shown, on: names[total - 1 - shown] as string, range };
    },
  };
}
