// The picture types Anthropic, OpenAI and Gemini all take inline, and the largest picture sent inline: shared by the engine's picture reader and the tools that hand a picture to it.
export const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The largest picture sent inline: 5 MB of base64, under Anthropic's 10 MB a picture (platform.claude.com/docs/en/build-with-claude/vision). A request's pictures together stay under engine/loop.ts IMAGE_BUDGET_BASE64. */
export const IMAGE_MAX_BASE64 = 5 * 1024 * 1024;
