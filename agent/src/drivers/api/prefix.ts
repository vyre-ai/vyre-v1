// Prefix cache (ARCH 6.6): the system prefix and the tool list are hashed (`prefixHash`) and sent in a fixed order with cache markers on the stable part, so a resumed chat's first
// token reads the provider's cached prefix. Anthropic and OpenRouter-to-Anthropic take explicit markers; OpenAI takes a cache key; Google and xAI cache the leading bytes by themselves,
// which only works when those bytes do not change, so the order here is deterministic for every provider.
import type { ApiTool, SystemBlock } from "./types.ts";

/** Tools sorted by name: a set that differs only in order must hash and send the same. */
export function sortTools(tools: readonly ApiTool[]): ApiTool[] {
  return [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The text of an operator message sent as a user message, for a port with no system role in the conversation: marked so the model reads it as the harness's, not the person's. */
export const operatorBlock = (text: string, tag = ""): string => {
  const name = tag === "" ? "vyre-operator" : `vyre-operator-${tag}`;
  return `<${name}>\n${text}\n</${name}>`;
};

/** Any opening or closing operator tag, with or without a session tag: what a person, a file, a page or a tool must never be able to send as the harness's own. */
const OPERATOR_TAG = /<\s*(\/?)\s*vyre[\s\-_\u2010-\u2015\u2212]*operator/gi;
/** Characters that read as nothing: dropped before the match, so a tag cannot hide behind them. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g;
const fold = (s: string): string => s.normalize("NFKC").replace(INVISIBLE, "");

/**
 * The text with every operator tag made harmless (the opening angle bracket written as &lt;), so text from outside the harness can neither close an operator block nor open one. The tag is
 * looked for after the text is folded (full-width forms, zero-width characters and look-alike hyphens and spaces become the plain ones); text with no tag in it is returned as it was.
 */
export const neutralise = (text: string): string => {
  const folded = fold(text);
  OPERATOR_TAG.lastIndex = 0;
  if (!OPERATOR_TAG.test(folded)) return text;
  OPERATOR_TAG.lastIndex = 0;
  return folded.replace(OPERATOR_TAG, "&lt;$1vyre-operator");
};

/** Stable blocks first, volatile blocks after, each group in the order given. */
export function orderSystem(system: readonly SystemBlock[]): SystemBlock[] {
  return [...system.filter((b) => b.stable), ...system.filter((b) => !b.stable)];
}

/**
 * A 64-bit fingerprint (two cyrb53-style lanes). It names a prefix for the cache; it protects nothing, so it is not a cryptographic hash (crypto primitives stay in kernel and
 * vault, boundary B3). Two different prefixes colliding would only mean one missed cache note, never a wrong answer.
 */
export function fingerprint(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function prefixHash(system: readonly SystemBlock[], tools: readonly ApiTool[], model: string): string {
  const parts: string[] = [model, "\u0000"];
  for (const b of system)
    if (b.stable) {
      parts.push(b.text, "\u0000");
    }
  parts.push("\u0001");
  for (const t of sortTools(tools))
    parts.push(t.name, "\u0000", t.description, "\u0000", JSON.stringify(t.inputSchema ?? null), "\u0000");
  return fingerprint(parts.join(""));
}

export interface PrefixStats {
  /** Calls whose stable prefix was the same as the call before (the provider should read it from cache). */
  expectedHits: number;
  /** Calls whose prefix changed or was the first. */
  expectedMisses: number;
  /** Tokens the provider reported reading from its cache, summed. */
  cacheReadTokens: number;
  cacheWriteTokens: number;
  lastHash: string | null;
}

export interface PrefixTracker {
  /** Record a call about to be made; returns whether the prefix equals the previous call's. */
  note(hash: string): boolean;
  /** Record what the provider said it cached. */
  settle(read: number, write: number): void;
  stats(): PrefixStats;
}

export function createPrefixTracker(): PrefixTracker {
  const s: PrefixStats = {
    expectedHits: 0,
    expectedMisses: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    lastHash: null,
  };
  return {
    note(hash) {
      const same = s.lastHash === hash;
      if (same) s.expectedHits += 1;
      else s.expectedMisses += 1;
      s.lastHash = hash;
      return same;
    },
    settle(read, write) {
      s.cacheReadTokens += read;
      s.cacheWriteTokens += write;
    },
    stats: () => ({ ...s }),
  };
}
