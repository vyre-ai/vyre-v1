// A picture attached to a chat, read for the model (issue #976): the file's bytes as the person the turn runs for may read them (files.read as base64), when the file is a picture
// every key provider takes (PNG, JPEG, GIF, WebP) and small enough to send inline. Anything else is not a picture to the model: it keeps its attachment line and the files tool.
import type { ImagePart } from "../../agent/src/drivers/api/types.ts";

/** The picture types Anthropic, OpenAI and Gemini all take inline. */
export const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The largest picture sent inline: 5 MB of base64, under Anthropic's 10 MB a picture (platform.claude.com/docs/en/build-with-claude/vision). A request's pictures together stay under engine/loop.ts IMAGE_BUDGET_BASE64. */
export const IMAGE_MAX_BASE64 = 5 * 1024 * 1024;

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;

export async function readImage(call: Call, asker: string, fileId: string): Promise<ImagePart | null> {
  let got: { base64?: unknown; mime?: unknown; truncated?: unknown };
  try {
    got = (await call("files.read", { fileId, as: "base64" }, asker)) as typeof got;
  } catch {
    return null; // gone, not theirs, or too large to read: the model has the line and the files tool
  }
  const mediaType = typeof got?.mime === "string" ? (got.mime.split(";")[0]?.trim().toLowerCase() ?? "") : "";
  if (!IMAGE_TYPES.has(mediaType)) return null;
  if (typeof got.base64 !== "string" || got.base64 === "" || got.truncated === true) return null;
  if (got.base64.length > IMAGE_MAX_BASE64) return null;
  return { mediaType, data: got.base64 };
}
