// How hard a model thinks in this chat: only the levels the engine accepts (agent/src/turn-engine/types.ts), named for people.

/** The levels the engine runs, in order from the least to the most thinking. */
export const EFFORTS = ["low", "medium", "high", "max"] as const;
export type EffortLevel = (typeof EFFORTS)[number];

export const isEffort = (v: unknown): v is EffortLevel => typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

const WORDS: Record<EffortLevel, string> = { low: "Low", medium: "Medium", high: "High", max: "Max" };

/** One word for a level, to show on the button and the menu. */
export const effortWord = (v: string): string => (isEffort(v) ? WORDS[v] : "");

/** The levels this model knows, only those the engine runs; none means no effort choice is shown. */
export const levelsOf = (m: { efforts?: string[] } | undefined): EffortLevel[] => {
  const listed = m?.efforts ?? [];
  return EFFORTS.filter((e) => listed.includes(e));
};

/** The level in use for this model: the saved one when the model knows it, else the model's own default when the engine runs it, else none. */
export const chosenEffort = (saved: string | undefined, m: { efforts?: string[]; defaultEffort?: string } | undefined): string => {
  const levels = levelsOf(m);
  if (!levels.length) return "";
  if (isEffort(saved) && levels.includes(saved)) return saved;
  return isEffort(m?.defaultEffort) && levels.includes(m.defaultEffort) ? m.defaultEffort : "";
};
