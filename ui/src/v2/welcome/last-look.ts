// The last look: what stands in the person's folders is shown before any of it is sent. Passwords Vyre knows are cut out by then and marked. A line pressed is left out, pressed again it comes along.
import type { FolderFinder, FoundFolder } from "../../../../client/src/session-import/folders.ts";
import { esc as E } from "../esc.ts";
import { filesOf } from "./bring-folders.ts";
import type { FolderFile, Looked, StaysBehind } from "./bring-folders.ts";
import { skillName } from "./bring-skills.ts";

const CUT = "[REDACTED]";

export interface LastLook {
  /** Nothing to show and nothing to say. */
  empty: boolean;
  /** There are lines to press. */
  lines: boolean;
  html(): string;
  /** One file of it, drawn anew after a press. */
  file(i: number): string;
  /** What was pressed: "2" folds the third file, "2.7" is its eighth line. */
  press(at: string): void;
  /** What the person saw, and which lines stay here. */
  looked(): Looked;
}

/** Vyre keeps one skill of a name, so of two accounts with the same one the first comes. The other is named, unless it says the same. */
function oneOfEach(files: readonly FolderFile[]): { files: FolderFile[]; twins: string[] } {
  const taken = new Map<string, string>();
  const stays = new Set<string>();
  const twins: string[] = [];
  for (const main of files.filter((f) => f.kind === "skill" && f.path === "SKILL.md")) {
    const all = files.filter((f) => f.kind === "skill" && f.item === main.item);
    const name = skillName(main.name, all)!;
    const words = JSON.stringify(all.map((f) => [f.path, f.text]).sort());
    const first = taken.get(name);
    if (first === undefined) taken.set(name, words);
    else {
      stays.add(main.item);
      if (first !== words) twins.push(main.account ? `${main.name} from ${main.account}` : main.name);
    }
  }
  return { files: files.filter((f) => !stays.has(f.item)), twins };
}

/** One sentence for what stays behind, or nothing. */
function behindWords({ skills, inner }: StaysBehind): string {
  const of = [
    skills ? `${skills} ${skills === 1 ? "skill saved in a project" : "skills saved in your projects"}` : "",
    inner ? `${inner} ${inner === 1 ? "instruction file in a folder inside" : "instruction files in folders inside"} ${!skills ? (inner === 1 ? "a project" : "your projects") : skills === 1 ? "one" : "them"}` : "",
  ].filter(Boolean);
  return of.length ? `${of.join(" and ")} ${skills + inner === 1 ? "stays" : "stay"} on this computer.` : "";
}

export async function lastLook(finder: { folders?: FolderFinder | undefined; now(): number }, folders: readonly FoundFolder[], behind: StaysBehind = { skills: 0, inner: 0 }): Promise<LastLook> {
  const files: (FolderFile & { place: string; open: boolean; out: Set<number> })[] = [];
  const big: string[] = [], twins: string[] = [];
  let failed = 0;
  for (const folder of folders) {
    const got = await filesOf(finder.folders!, folder);
    failed += got.failed;
    big.push(...got.big);
    const come = oneOfEach(got.files);
    twins.push(...come.twins);
    for (const f of come.files) files.push({ ...f, place: f.kind === "skill" ? `A skill you use everywhere${f.account ? `, from ${f.account}` : ""}` : folder.kind === "you" ? "Used everywhere" : folder.name, open: true, out: new Set() });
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

  const left = behindWords(behind);
  return {
    empty: !files.length && !failed && !big.length && !left,
    lines: files.length > 0,
    html() {
      const says = files.length ? `Vyre ${files.some((f) => f.cut) ? "cut out the passwords it knows" : "found no passwords"}. It can miss one, so have a look.` : "";
      const stays = failed ? `<p class="hint" role="status">${failed === 1 ? "One file could not be read and stays" : `${failed} files could not be read and stay`} here.</p>` : "";
      const tooBig = big.length ? `<p class="hint" role="status">${E(big.join(", "))} ${big.length === 1 ? "is too big for a skill and stays" : "are too big for skills and stay"} here.</p>` : "";
      const same = twins.length ? `<p class="hint" role="status">${E(twins.join(", "))} ${twins.length === 1 ? "stays here: another skill has that name" : "stay here: other skills have those names"}.</p>` : "";
      const kept = left ? `<p class="hint" role="status">${left}</p>` : "";
      return `<div class="wl-ll-top"><p class="left">${says}</p>${kept}${stays}${tooBig}${same}</div>${files.length ? `<div class="wl-ll">${files.map((f, i) => `<div data-f="${i}">${file(f, i)}</div>`).join("")}</div>` : ""}<div class="act wl-ll-act"><button type="button" class="go" data-a="send-all">${files.length ? "Bring them" : "Bring the chats"}</button>` +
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
