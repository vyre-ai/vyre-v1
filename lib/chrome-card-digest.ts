// What a held card says, as one short fingerprint, so an Allow can be tied to the card the person actually saw (review 9, D-1). The host puts it on each card it lists (computers.chrome.held); the Allow
// carries it back; the Space (lib/chrome-socket.ts decideOwn) works it out again from the extension's live card and refuses when they differ. Both sides call this one function on the extension's own
// card, so what is counted is the same: the kind, the words, and every request line (method, host, path, another-site mark). No body and no header is ever part of a card.
const KINDS = new Set(["send", "payment", "delete", "script"]);
const cut = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");

/** The lines of a card as the person reads them. */
export function cardLines(card: { requests?: unknown }): string[] {
  const rows = Array.isArray(card.requests) ? (card.requests as unknown[]).slice(0, 50) : [];
  return rows.flatMap((q) => {
    if (typeof q !== "object" || q === null) return [];
    const x = q as Record<string, unknown>;
    return [`${cut(x["method"], 10)} ${cut(x["host"], 200)}${cut(x["path"], 300)}${x["other"] === true ? " (another site)" : ""}`];
  });
}

export async function cardDigest(card: { kind?: unknown; summary?: unknown; requests?: unknown }): Promise<string> {
  const lines = cardLines(card);
  const kind = typeof card.kind === "string" && KINDS.has(card.kind) ? card.kind : "send";
  const text = JSON.stringify([kind, cut(card.summary, 300), lines.length, lines]);
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
