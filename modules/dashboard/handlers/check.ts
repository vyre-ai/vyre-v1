// A page has to hold together: every number once, and every link between two numbers that are on it.
import { raise } from "../projections.ts";
import type { DashboardCtx, Page } from "../projections.ts";

/** One number, however it was typed: "Booked  call" and "booked call" are the same. */
const keyOf = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The page as it is stored: names trimmed, and each link's ends written as the number's own name, so a screen can match them exactly. */
export function checkPage(ctx: DashboardCtx, page: Page): Page {
  const bad = (why: string): never => raise(ctx, "validation.precondition_failed", why);
  const names = new Map<string, string>();
  const items = page.items.map(({ name, x, y, size }) => {
    const key = keyOf(name);
    if (!key) return bad("Every number on the page needs a name.");
    if (names.has(key)) return bad(`"${name.trim()}" is on the page twice. Put each number on it once.`);
    names.set(key, name.trim());
    return { name: name.trim(), x, y, size };
  });
  const end = (name: string): string =>
    names.get(keyOf(name)) ?? bad(`A link points to "${name.trim()}", which is not on the page.`);
  const link = ({ from, to, verb }: Page["links"][number]) =>
    keyOf(from) === keyOf(to) ? bad("A number cannot be joined to itself.") : { from: end(from), to: end(to), verb };
  const lists = new Set<string>();
  const places = (page.places ?? []).map(({ list, x, y }) => {
    if (lists.has(list)) return bad("A thing is on the map twice. Put each one on it once.");
    lists.add(list);
    return { list, x, y };
  });
  return { items, links: page.links.map(link), ...(places.length ? { places } : {}) };
}
