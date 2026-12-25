// Which of a provider's models can hold a chat, so embeddings, speech, image and reranking models never reach a model list. What the provider says about a model decides; the name is read only when it says nothing.

/** Names of models that are not for chat: embeddings, speech, images, video, moderation, reranking and legacy completion. */
export const NOT_CHAT =
  /embed|(?:^|[/_-])bge[-_]|tts|whisper|dall-?e|imagen|image|sora|(?:^|[/_-])veo[-_]|audio|realtime|moderation|transcri|speech|rerank|computer-use|search-preview|turbo-instruct|colbert|kokoro|stable-diffusion|sdxl|(?:^|[/_-])(?:gte|e5)[-_]|(?:^|[/_-])flux(?:[._-]|$)|voyage|minilm|ideogram|recraft|orpheus|lyria|(?:^|[/_-])aqa$|guard(?:[-_.]|$)|(?:^|[/_-])(?:babbage|davinci)(?:[-_]|$)/i;

const NOT_CHAT_KIND = /embed|rerank|image|audio|speech|tts|stt|transcri|moderation|video/i;
const CHAT_KIND = /^(?:chat|llm|language|text-generation)$/i;

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** The provider's own word on one row of its list: yes, no, or nothing said. */
function providerSays(row: unknown): boolean | undefined {
  const r = rec(row);
  const methods = r["supportedGenerationMethods"];
  // Google says its speech and picture models can write text too, so for it a name can still say no
  if (Array.isArray(methods)) return methods.includes("generateContent") ? undefined : false;
  const out = rec(r["architecture"])["output_modalities"] ?? r["output_modalities"];
  if (Array.isArray(out) && out.length > 0) return out.includes("text") && !out.includes("image");
  const chat = rec(r["capabilities"])["completion_chat"];
  if (typeof chat === "boolean") return chat;
  for (const kind of [r["type"], r["mode"], r["task"]]) {
    if (typeof kind !== "string") continue;
    if (CHAT_KIND.test(kind)) return true;
    if (NOT_CHAT_KIND.test(kind)) return false;
  }
  return undefined;
}

export const isChatModel = (id: string, row?: unknown): boolean => providerSays(row) ?? !NOT_CHAT.test(id);
