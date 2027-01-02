// Screens a person looks for by name. The product's search reads what people made, never its own screens, so search offers these beside its answer, on the computer and the phone.
import type { Hit } from "./shell/types.ts";

const SCREENS: Array<[id: string, title: string, icon: string]> = [["apps", "Apps", "apps"], ["sites", "Websites", "apps"], ["forms", "Forms", "apps"]];

/** The screens whose name, or a word of it, starts with what was typed. Nothing under two letters. */
export const screensNamed = (typed: string, more: ReadonlyArray<[id: string, title: string, icon: string]> = []): Hit[] => {
  const n = typed.trim().toLowerCase();
  if (n.length < 2) return [];
  return [...SCREENS, ...more]
    .filter(([, title]) => title.toLowerCase().split(" ").some((w) => w.startsWith(n)) || title.toLowerCase().startsWith(n))
    .map(([id, title, icon]): Hit => ({ kind: "place", id, title, sub: "Place", icon, open: { kind: id, id: "" } }));
};
