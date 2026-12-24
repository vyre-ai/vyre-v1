// What a person reads for a model and an account (owner, 5 Nov 2026): "Opus 5.5" and "Maya Claude", never a vendor slug ("claude-opus-5-5"), an engine ("claude-code") or a vault handle ("Maya_Claude").

const CAP = (w: string): string => (w === "" ? w : w[0]!.toUpperCase() + w.slice(1));

const words = (rest: string): string[] => rest.split(/[-_/]/).filter((w) => w !== "").map((w) => (/^\d/.test(w) ? w : CAP(w)));

// The known families: how a slug starts, and what a person reads for that start. Whatever follows is kept, so gpt-4o-mini never reads as gpt-4o.
const FAMILIES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(?:claude-)?(opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2})(?!\d))?/i, (m) => `${CAP(m[1]!.toLowerCase())} ${m[2]}${m[3] ? `.${m[3]}` : ""}`],
  [/^gpt-?(\d+(?:\.\d+)?[a-z]*)/i, (m) => `GPT-${m[1]}`],
  [/^glm-?(\d+(?:\.\d+)?[a-z]*)/i, (m) => `GLM ${m[1]}`],
  [/^deepseek-?v?(\d+(?:\.\d+)?)/i, (m) => `DeepSeek V${m[1]}`],
];

/** claude-opus-5-5 becomes Opus 5.5, gpt-6 GPT-6, glm-5.3-flash GLM 5.3 Flash, deepseek-v4.1-flash DeepSeek V4.1 Flash. A release date is not part of the name. An unknown slug is read as words. */
export function modelName(slug: string | undefined): string {
  if (!slug) return "";
  const s = slug
    .replace(/^(?:anthropic|openai|z-ai|zai)\//i, "")
    .replace(/[-@](?:20\d{6}|20\d\d-\d\d-\d\d)(?=$|-)/, "")
    .trim();
  for (const [start, name] of FAMILIES) {
    const m = start.exec(s);
    if (m) return [name(m), ...words(s.slice(m[0].length))].join(" ");
  }
  return words(s).join(" ");
}

/** "claude-code · Maya_Claude" becomes "Maya Claude": the engine is dropped, a handle's underscores are spaces. */
export function accountName(label: string | undefined): string {
  if (!label) return "";
  const parts = label
    .split("·")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const named = parts.filter((p) => !/^(claude-code|codex|claude|chatgpt|opencode-go|anthropic|openai)$/i.test(p));
  return (named.length > 0 ? named[named.length - 1]! : (parts[parts.length - 1] ?? ""))
    .replace(/^#/, "")
    .replace(/_/g, " ")
    .trim();
}
