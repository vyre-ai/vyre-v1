// The names a face is made of, and how a seed becomes a face. The drawings are in ui/src/v2/faces/shapes.ts; the server uses this to keep two agents from looking the same and to keep a team in one colour.
export const SHAPE_NAMES: readonly string[] = ["pebble", "drop", "square", "dome", "bean", "cloud", "wavy", "hex"];
export const COLOUR_NAMES: readonly string[] = ["coral", "tangerine", "honey", "peach", "lime", "moss", "mint", "lagoon", "rose", "berry", "cocoa", "stone", "sky"];
export const FEATURE_NAMES: readonly string[] = ["antenna", "ears", "horns", "sprout", "glasses", "monocle", "headphones", "cap", "cheeks", "freckles"];
/** Cocoa (brown) stays out of the made faces: a brown body with a round shape reads as a joke. */
export const MADE_COLOURS: readonly string[] = COLOUR_NAMES.filter((n) => n !== "cocoa");

export interface Recipe {
  shape: string;
  colour: string;
  feature: string;
}
/** The faces with a fixed look: the default Assistant and three helpers. No agent name ships with the product. */
export const CAST: Readonly<Record<string, Recipe>> = {
  h1: { shape: "pebble", colour: "peach", feature: "cheeks" },
  h2: { shape: "bean", colour: "lime", feature: "horns" },
  h3: { shape: "cloud", colour: "rose", feature: "ears" },
  assistant: { shape: "dome", colour: "sky", feature: "cheeks" },
};

export const hashOf = (s: string): number => {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

/** A stored face is `f.<shape>.<colour>.<feature>`; any other seed is read by hash, so faces made before this stay as they were. */
export const faceSeed = (r: Recipe): string => `f.${r.shape}.${r.colour}.${r.feature}`;

export function recipeOf(seed: string): Recipe {
  const k = String(seed).toLowerCase();
  const [tag, shape, colour, feature] = k.split(".");
  if (tag === "f" && shape && colour && feature && SHAPE_NAMES.includes(shape) && COLOUR_NAMES.includes(colour) && FEATURE_NAMES.includes(feature))
    return { shape, colour, feature };
  const known = CAST[k];
  if (known) return known;
  const h = hashOf(k);
  return { shape: SHAPE_NAMES[h % SHAPE_NAMES.length]!, colour: MADE_COLOURS[(h >>> 3) % MADE_COLOURS.length]!, feature: FEATURE_NAMES[(h >>> 7) % FEATURE_NAMES.length]! };
}

const same = (a: Recipe, b: Recipe): boolean => a.shape === b.shape && a.colour === b.colour && a.feature === b.feature;

/** The face for a new agent: made from its name, in `colour` when its team has one (else a colour fewest wear), and unlike every face in `taken`. Once all of a colour are used, the next colour is used. */
export function newFace(name: string, taken: readonly string[], colour?: string): Recipe {
  const seen = taken.map(recipeOf);
  const h = hashOf(name.trim().toLowerCase());
  const from = (h >>> 3) % MADE_COLOURS.length;
  const wearers = (c: string): number => seen.filter((s) => s.colour === c).length;
  // the name's own colour first, then the others in order; the sort keeps that order among colours worn equally often
  const fewest = [...MADE_COLOURS.slice(from), ...MADE_COLOURS.slice(0, from)].sort((a, b) => wearers(a) - wearers(b))[0]!;
  const want = colour !== undefined && COLOUR_NAMES.includes(colour) ? colour : fewest;
  const colours = [want, ...MADE_COLOURS.filter((c) => c !== want)];
  const pairs = SHAPE_NAMES.length * FEATURE_NAMES.length;
  for (const c of colours)
    for (let i = 0; i < pairs; i++) {
      const at = (h + i) % pairs;
      const r: Recipe = { shape: SHAPE_NAMES[at % SHAPE_NAMES.length]!, colour: c, feature: FEATURE_NAMES[Math.floor(at / SHAPE_NAMES.length)]! };
      if (!seen.some((s) => same(s, r))) return r;
    }
  return recipeOf(name); // more than nine hundred agents: a repeat is all that is left
}
