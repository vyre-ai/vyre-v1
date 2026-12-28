// A tool result that carries a picture names the saved file in `pictures`: the engine reads its bytes for the model and keeps only the id in the log. files_read strips the base64
// bytes from the result the model reads, since they travel as the picture itself, whether the read kept, cut or went over the inline limit; a read that explicitly asks as: "base64" keeps
// its bytes (MCP resources/read asks this way to return a picture's blob); a screenshot already returns its saved file id.
import { IMAGE_TYPES } from "../../../lib/images.ts";

/** The tools whose result is a saved PNG in Files (keepShot, modules/computers/handlers/tools). */
const SHOT_CAPS: ReadonlySet<string> = new Set([
  "computers.chrome.screenshot",
  "computers.screen.screenshot",
  "computers.screenshot",
]);

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export interface SplitContent {
  /** The content without the internal picture marker. */
  value: unknown;
  /** The file ids to read as pictures for the model, newest order kept. */
  pictures: string[];
}

/** Take the internal `pictures` marker off a result content object, if present. */
export function splitPictures(content: unknown): SplitContent {
  if (!isRecord(content) || !("pictures" in content)) return { value: content, pictures: [] };
  const { pictures: marker, ...rest } = content;
  const ids = Array.isArray(marker) ? marker.filter((id): id is string => typeof id === "string" && id !== "") : [];
  return { value: rest, pictures: ids };
}

/**
 * Whether a tool result is a picture for the model, and the content the model should read instead. `body` is the filled input, `output` what the capability returned.
 */
export function resultPictures(cap: string, body: unknown, output: unknown): SplitContent {
  if (cap === "files.read") {
    if (!isRecord(output) || !isRecord(body)) return { value: output, pictures: [] };
    const fileId = body["fileId"];
    const mime = typeof output["mime"] === "string" ? (output["mime"].split(";")[0]?.trim().toLowerCase() ?? "") : "";
    const base64 = output["base64"];
    if (typeof fileId !== "string" || fileId === "" || !IMAGE_TYPES.has(mime)) return { value: output, pictures: [] };
    // an explicit request for the bytes (MCP resources/read of a picture) keeps them in the result
    if (body["as"] === "base64") return { value: output, pictures: [] };
    // the picture's bytes never stay in the text the model reads: a read that is over the inline limit or cut names the file instead, and the engine either gives the model the picture or says it was not seen
    const { base64: _bytes, ...rest } = output;
    return { value: rest, pictures: [fileId] };
  }
  if (SHOT_CAPS.has(cap)) {
    if (!isRecord(output)) return { value: output, pictures: [] };
    const fileId = output["fileId"];
    if (typeof fileId === "string" && fileId !== "") return { value: output, pictures: [fileId] };
  }
  return { value: output, pictures: [] };
}
