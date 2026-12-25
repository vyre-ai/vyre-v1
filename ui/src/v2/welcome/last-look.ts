// The last look: what stands in the person's folders is shown before any of it is sent. Passwords Vyre knows are cut out by then and marked. A line pressed is left out, pressed again it comes along.
import type { FolderFinder, FoundFolder } from "../../../../client/src/session-import/folders.ts";
import { esc as E } from "../esc.ts";
import { filesOf } from "./bring-folders.ts";
import type { FolderFile, Looked } from "./bring-folders.ts";

const CUT = "[REDACTED]";

export interface LastLook {
  /** Nothing to show and nothing to say. */
  empty: boolean;
  html(): string;
  /** One file of it, drawn anew after a press. */
  file(i: number): string;
  /** What was pressed: "2" folds the third file, "2.7" is its eighth line. */
  press(at: string): void;
  /** What the person saw, and which lines stay here. */
  looked(): Looked;
}

export async function lastLook(finder: { folders?: FolderFinder | undefined; now(): number }, folders: readonly FoundFolder[]): Promise<LastLook> {
  const files: (FolderFile & { place: string; open: boolean; out: Set<number> })[] = [];
  const big: string[] = [];
  let failed = 0;
  for (const folder of folders) {
    const got = await filesOf(finder.folders!, folder);
    failed += got.failed;
    big.push(...got.big);
    for (const f of got.files) files.push({ ...f, place: f.kind === "skill" ? "A skill you use everywhere" : folder.kind === "you" ? "Used everywhere" : folder.name, open: true, out: new Set() });
  }
  const at = finder.now();

  const line = (words: string, id: string, out: boolean): string => words.trim()
    ? `<button type="button" class="wl-ll-l" data-a="line" data-i="${id}" aria-pressed="${out}">${E(words).replaceAll(CUT, `<mark>${CUT}</mark>`)}</button>`
    : '<div class="wl-ll-l"></div>';
  const file = (f: (typeof files)[number], i: number): string => {
    const says = [f.place, f.cut ? "something was cut out" : "", f.out.size ? `${f.out.size} ${f.out.size === 1 ? "line stays" : "lines stay"} here` : ""].filter(Boolean).join(", ");
    return `<button type="button" class="wl-ll-f" data-a="fold" data-i="${i}" aria-expanded="${f.open}"><b>${E(f.name)}</b><span>${E(says)}</span></button>` +
      (f.open ? `<div class="wl-ll-t">${f.text.split("\n").map((l, n) => line(l, `${i}.${n}`, f.out.has(n))).join("")}</div>` : "");
  };

  return {
    empty: !files.length && !failed && !big.length,
    html() {
      const says = files.length ? `Vyre ${files.some((f) => f.cut) ? "cut out the passwords it knows" : "found no passwords"}. It can miss one, so have a look.` : "";
      const stays = failed ? `<p class="hint" role="status">${failed === 1 ? "One file could not be read and stays" : `${failed} files could not be read and stay`} here.</p>` : "";
      const tooBig = big.length ? `<p class="hint" role="status">${E(big.join(", "))} ${big.length === 1 ? "is too big for a skill and stays" : "are too big for skills and stay"} here.</p>` : "";
      return `<div class="wl-ll-top"><p class="left">${says}</p>${stays}${tooBig}</div>${files.length ? `<div class="wl-ll">${files.map((f, i) => `<div data-f="${i}">${file(f, i)}</div>`).join("")}</div>` : ""}<div class="act wl-ll-act"><button type="button" class="go" data-a="send-all">${files.length ? "Bring them" : "Bring the chats"}</button>` +
        `${files.length ? '<button type="button" class="lk" data-a="send-chats">Leave these here</button>' : ""}</div>`;
    },
    file: (i) => file(files[i]!, i),
    press(id) {
      const [i, n] = id.split(".").map(Number) as [number, number | undefined];
      const f = files[i];
      if (!f) return;
      if (n === undefined) f.open = !f.open;
      else if (!f.out.delete(n)) f.out.add(n);
    },
    looked: () => {
      const skills = new Map<string, string[]>();
      for (const f of files) if (f.kind === "skill") skills.set(f.item, [...(skills.get(f.item) ?? []), f.sum]);
      // Two copies can say the same under one name: a line left out of one stays out of both.
      const out: Record<string, number[]> = {};
      for (const f of files) out[f.sum] = [...new Set([...(out[f.sum] ?? []), ...f.out])];
      return { at, files: out, skills: [...skills.values()] };
    },
  };
}
