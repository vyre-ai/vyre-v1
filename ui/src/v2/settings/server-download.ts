// Saves a private file the main computer made for the person who asked (a log export, a support bundle): read in pieces, then handed to the browser.
import type { Part } from "./own-parts.ts";
import { fromBase64 } from "../base64.ts";
import { PART_BYTES } from "../../../../lib/file-limits.ts";

interface Anchor { href: string; download: string; click(): void }

// the address of the last saved file is freed when the next one is made, so no timer is needed
let last = "";

/** False when the file could not be read whole or the browser would not take it. */
export async function saveMade(c: Part, fileId: string): Promise<boolean> {
  const file = (await c.ask("settings.export-file", { fileId }))?.file;
  const size = file?.size;
  if (typeof size !== "number") return false;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  while (got < size) {
    const piece = await c.ask("settings.export-bytes", { fileId, offset: got, length: PART_BYTES });
    if (typeof piece?.base64 !== "string") return false;
    const bytes = fromBase64(piece.base64);
    if (!bytes.length) return false;
    parts.push(bytes);
    got += bytes.length;
  }
  const page = (globalThis as unknown as { document?: { createElement(tag: "a"): Anchor } }).document;
  if (!page) return false;
  if (last) URL.revokeObjectURL(last);
  last = URL.createObjectURL(new Blob(parts));
  const a = page.createElement("a");
  a.href = last;
  a.download = String(file.name ?? "download");
  a.click();
  return true;
}
