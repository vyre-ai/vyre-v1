// When a chat was last used. The app's finder sends milliseconds as text; other sources send ISO text or seconds.
/** Epoch milliseconds from an ISO string, epoch seconds or epoch milliseconds (as text or number); 0 when unknown. */
export function modifiedAt(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const text = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    return n < 1e11 ? n * 1000 : n;
  }
  const t = Date.parse(text);
  return Number.isNaN(t) ? 0 : t;
}
