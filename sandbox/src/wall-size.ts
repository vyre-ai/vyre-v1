// A wall takes only so many places: bubblewrap refuses more than 9000 arguments, and a command line has its own end. An agent can make folders and git projects without end, so in a folder that holds too
// many places to close (self-run.ts) nothing is left half open and no turn is stopped: the whole folder is read only.
import path from "node:path";
import type { EngineAccess } from "./engine-access.ts";
import { closedOf, keptPlaces, opensAt } from "./self-run.ts";
import type { Keep } from "./self-run.ts";

/** Each place, and each folder above it, is three arguments of bubblewrap; everything else a turn needs is about 350. `chars` is the length of all these paths together. */
const MOST = { places: 2600, chars: 200_000 };

/** What the wall has to hold: each closed place in an open folder and the folders above it, by the open folder they are in. */
function held(a: EngineAccess): Map<string, string[]> {
  const { mounts, keep, links } = closedOf(a);
  const seen = new Set<string>();
  const by = new Map<string, string[]>();
  for (const from of [...keep.map((k) => k.path), ...links])
    for (let p = from; !seen.has(p); p = path.posix.dirname(p)) {
      const m = opensAt(mounts, p);
      if (m === undefined || !m.rw || m.path === p) break;
      seen.add(p);
      const there = by.get(m.from);
      if (there) there.push(p);
      else by.set(m.from, [p]);
    }
  return by;
}

const sizeOf = (paths: readonly string[]): { places: number; chars: number } => ({ places: paths.length, chars: paths.reduce((n, p) => n + p.length, 0) });

/** The same access, with what is too much for a wall read only. The person's added folders go first, the one with the most in it before the others. */
export function fitWall(access: EngineAccess, most = MOST): EngineAccess {
  let a = access;
  while (a.rw.length > 0) {
    const by = held(a);
    const all = sizeOf([...by.values()].flat());
    if (all.places <= most.places && all.chars <= most.chars) return a;
    const count = (f: string): number => by.get(f)?.length ?? 0;
    const added = a.added.filter((f) => count(f) > 0);
    const full = (added.length > 0 ? added : a.rw).reduce((x, y) => (count(y) > count(x) ? y : x));
    const next = { ...a, rw: a.rw.filter((f) => f !== full), added: a.added.filter((f) => f !== full), ro: [...(a.ro ?? []), full] };
    a = { ...next, keep: next.keep.filter(stillOpen(next)) };
  }
  return a;
}

/** Is any of it, by its name, on its way or where it leads, in a folder that is still open? What is read only as a whole needs no rule of its own. */
function stillOpen(a: EngineAccess): (k: Keep) => boolean {
  const { mounts, stops } = closedOf({ ...a, keep: [] });
  return (k) => {
    const { places, links } = keptPlaces([k], stops);
    return [k.path, ...places.map((p) => p.path), ...links].some((p) => opensAt(mounts, p)?.rw);
  };
}
