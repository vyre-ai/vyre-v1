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

export function createMarks(win: Window & typeof globalThis) {
  const registry = (win.CSS as unknown as { highlights?: Registry } | undefined)?.highlights;
  const Light = (win as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

  const clear = (): void => {
    registry?.delete(ALL);
    registry?.delete(NOW);
  };

  return {
    clear,
    /** Lights every match under `root` and one of them more: the one named `on` if it is still there, else the one at `at` (0 is the newest). */
    light(root: HTMLElement, q: string, at: number, on?: string): { total: number; shown: number; on?: string; range: Range | null } {
      const doc = root.ownerDocument;
      const found: Range[] = [];
      const names: string[] = [];
      // under two letters nearly everything matches: nothing is lit yet
      if (q.trim().length < 2) q = "";
      for (const message of Array.from(root.querySelectorAll<HTMLElement>("[data-mk], .note"))) {
        const nodes: Text[] = [];
        const walker = doc.createTreeWalker(message, 4 /* text */);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(".hd, .tm, .rm-bar, .rm-mmenu, .rm-mark, .rm-editrow, .rm-editwhy, .rm-undo")) nodes.push(n as Text);
        const who = message.dataset["mk"] ?? "note:" + message.dataset["id"];
        for (const [k, s] of spans(nodes.map((n) => n.data), q).entries()) {
          names.push(who + "#" + k);
          const r = doc.createRange();
          r.setStart(nodes[s.from[0]] as Text, s.from[1]);
          r.setEnd(nodes[s.to[0]] as Text, s.to[1]);
          found.push(r);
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
