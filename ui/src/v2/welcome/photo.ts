// A camera picture is far bigger than a face needs and than the profile takes, so it is made small on this device first. The original can hold the place where it was taken, so where it can not be made small there is no picture.
export const PHOTO_SIDE = 512;

export async function shrink(file: Blob, max = PHOTO_SIDE, type = "image/jpeg"): Promise<Blob | null> {
  const g = globalThis as unknown as {
    createImageBitmap?(b: Blob): Promise<{ width: number; height: number; close(): void }>;
    OffscreenCanvas?: new (w: number, h: number) => { getContext(k: "2d"): { drawImage(...a: unknown[]): void } | null; convertToBlob(o: { type: string; quality: number }): Promise<Blob> };
  };
  if (!g.createImageBitmap || !g.OffscreenCanvas) return null;
  try {
    const img = await g.createImageBitmap(file);
    const side = Math.min(img.width, img.height), out = Math.min(max, side);
    const canvas = new g.OffscreenCanvas(out, out), draw = canvas.getContext("2d");
    if (!draw) { img.close(); return null; }
    draw.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, out, out);
    img.close();
    return await canvas.convertToBlob({ type, quality: 0.86 });
  } catch (e) {
    globalThis.reportError?.(e);
    return null;
  }
}
