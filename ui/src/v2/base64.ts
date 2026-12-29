// Bytes to base64 and back, for files that travel inside a call.
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  // in pieces: all at once is more arguments than a call takes
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
