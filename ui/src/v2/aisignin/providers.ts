// The providers the one sign-in offers: the name, who makes it, where a key is made, and the mark. Each is let in only the way its maker allows (team/v1/BETA-26.md).
import { BRAND_MARKS } from "../brand-marks.ts";
import { BRANDS } from "../../AppIcon/brands.ts";
import { LMSTUDIO_PATH, OLLAMA_PATH } from "./marks.ts";

export type ProviderId = "claude" | "gpt" | "gemini" | "grok" | "openrouter" | "ollama" | "lmstudio" | "key";
/** The first line, and what stands behind More. */
export const FIRST: readonly ProviderId[] = ["claude", "gpt", "gemini", "grok"];
export const MORE: readonly ProviderId[] = ["openrouter", "ollama", "lmstudio", "key"];

export interface Provider {
  name: string;
  /** Whose key it is. */
  maker: string;
  /** The server's provider key, for an API key or a local model. */
  key: string;
  /** Where a key is made. */
  keys?: string;
  /** A model on the computer itself: its usual address. */
  address?: string;
}
export const PROVIDERS: Record<ProviderId, Provider> = {
  claude: { name: "Claude", maker: "Anthropic", key: "anthropic", keys: "https://console.anthropic.com/settings/keys" },
  gpt: { name: "ChatGPT", maker: "OpenAI", key: "openai", keys: "https://platform.openai.com/api-keys" },
  gemini: { name: "Gemini", maker: "Google", key: "google", keys: "https://aistudio.google.com/apikey" },
  grok: { name: "Grok", maker: "xAI", key: "xai", keys: "https://console.x.ai/" },
  openrouter: { name: "OpenRouter", maker: "OpenRouter", key: "openrouter", keys: "https://openrouter.ai/settings/keys" },
  ollama: { name: "Ollama", maker: "", key: "local", address: "http://localhost:11434" },
  lmstudio: { name: "LM Studio", maker: "", key: "local", address: "http://localhost:1234" },
  key: { name: "Your key", maker: "", key: "" },
};

/** The line over the row, before anything is pressed. Only a Claude plan can be used: the other makers do not allow theirs here yet (team/v1/BETA-26.md). */
export const firstLine = (found: boolean, company: boolean): string =>
  company ? "Use a key your company pays for." : found ? "You already pay for one. It works here too." : "A Claude plan works here. ChatGPT, Gemini and Grok need a key.";

const path = (d: string, fill: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="${fill}"/></svg>`;
const picture = (kind: string): string => `<b class="si-mk ${kind}" aria-hidden="true"></b>`;
const line = (body: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const ICONS: Record<ProviderId | "more", string> = {
  claude: path(...BRAND_MARKS.claude),
  gpt: path(...BRAND_MARKS.openai),
  gemini: path(BRANDS.googlegemini!.p!, BRANDS.googlegemini!.c!),
  grok: picture("si-mk-grok"),
  openrouter: picture("si-mk-openrouter si-inv"),
  ollama: path(OLLAMA_PATH, "currentColor"),
  lmstudio: path(LMSTUDIO_PATH, "currentColor"),
  key: line('<circle cx="8" cy="15.500" r="4"/><path d="M11 12.500L19.500 4M16 7.500l2.500 2.500"/>'),
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.900"/><circle cx="12" cy="12" r="1.900"/><circle cx="19" cy="12" r="1.900"/></svg>',
};

/** What a key's first letters say it is, the most telling first. */
const PREFIX: readonly [string, ProviderId | "groq"][] = [["sk-ant-", "claude"], ["sk-or-", "openrouter"], ["xai-", "grok"], ["AIza", "gemini"], ["gsk_", "groq"], ["sk-", "gpt"]];
export function madeBy(key: string): { id: ProviderId; maker: string } | null {
  const hit = PREFIX.find(([p]) => key.startsWith(p))?.[1];
  if (!hit) return null;
  // Groq has no button of its own: it goes in as "Your key", with its address
  return hit === "groq" ? { id: "key", maker: "Groq" } : { id: hit, maker: PROVIDERS[hit].maker };
}
