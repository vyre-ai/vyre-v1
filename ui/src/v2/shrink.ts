// A picture going into a chat is made smaller before it goes: a model reads no more than 2000 px, and a screenshot from a sharp screen is many times the bytes a slow line can carry at once. Files added to Files keep every byte.
const LONG_SIDE = 2000;
/** At or under this a picture of the right size goes as it is. */
const ENOUGH = 200 * 1024;
const KINDS = /^image\/(png|jpeg|webp)$/;
const ENDING: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg" };
/** The tries, best first. A device that cannot write WebP hands back another kind, and JPEG is next. */
const TRIES = [
  ["image/webp", 0.85],
  ["image/jpeg", 0.85],
  ["image/webp", 0.65],
  ["image/jpeg", 0.65],
] as const;

/** The same picture with its long side at most 2000 px, as a WebP or else a JPEG, named for what it now is. The file itself when it is no such picture, is small already, this device cannot redraw it, or redrawing would not save anything. */
export async function shrunk(file: File): Promise<File> {
  if (!KINDS.test(file.type) || typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return file;
  try {
    const picture = await createImageBitmap(file);
    const by = Math.min(1, LONG_SIDE / Math.max(picture.width, picture.height));
    if (by === 1 && file.size <= ENOUGH) {
      picture.close();
      return file;
    }
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(picture.width * by)), Math.max(1, Math.round(picture.height * by)));
    const pen = canvas.getContext("2d");
    if (!pen) return file;
    // JPEG has no see-through: what was clear becomes white, not black
    const draw = (white: boolean): void => {
      pen.clearRect(0, 0, canvas.width, canvas.height);
      if (white) {
        pen.fillStyle = "white";
        pen.fillRect(0, 0, canvas.width, canvas.height);
      }
      pen.imageSmoothingQuality = "high";
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    };
    let best: Blob | null = null;
    for (const [type, quality] of TRIES) {
      draw(type === "image/jpeg");
      const small = await canvas.convertToBlob({ type, quality });
      if (small.type !== type) continue;
      if (!best || small.size < best.size) best = small;
      if (best.size <= ENOUGH) break;
    }
    picture.close();
    if (!best || best.size >= file.size) return file;
    return new File([best], `${file.name.replace(/\.(png|jpe?g|webp)$/i, "")}.${ENDING[best.type]}`, { type: best.type });
  } catch {
    return file;
  }
}
