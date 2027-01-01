// The named files of a zip, as text, in a browser and in node. Only the wanted ones are read from the file, so a large export with pictures stays on disk.
const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number): number => u16(b, o) + u16(b, o + 2) * 65536;
const bytes = async (file: Blob, from: number, to: number): Promise<Uint8Array> => new Uint8Array(await file.slice(from, to).arrayBuffer());

export async function zipEntries(file: Blob, wanted: (name: string) => boolean): Promise<string[]> {
  const tail = await bytes(file, Math.max(0, file.size - 22 - 65535), file.size);
  let end = tail.length - 22;
  while (end >= 0 && u32(tail, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  const size = u32(tail, end + 12), start = u32(tail, end + 16);
  if (size === 0xffffffff || start === 0xffffffff) throw new Error("too large a zip"); // zip64: over 4 GB
  const dir = await bytes(file, start, start + size);
  const out: string[] = [];
  for (let p = 0, i = 0; i < u16(tail, end + 10) && u32(dir, p) === 0x02014b50; i++) {
    const method = u16(dir, p + 10), packed = u32(dir, p + 20), nameLen = u16(dir, p + 28), local = u32(dir, p + 42);
    const name = new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + u16(dir, p + 30) + u16(dir, p + 32);
    if (!wanted(name)) continue;
    const head = await bytes(file, local, local + 30);
    const from = local + 30 + u16(head, 26) + u16(head, 28);
    const raw = file.slice(from, from + packed);
    if (method === 0) out.push(await raw.text());
    else if (method === 8) out.push(await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
    else throw new Error("a packing this app cannot open");
  }
  return out;
}
