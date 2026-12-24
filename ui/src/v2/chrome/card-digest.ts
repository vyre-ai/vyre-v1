// A copy of lib/chrome-card-digest.ts (the Space recomputes this fingerprint from the extension's live card, so both must count the same). card-digest.test.ts compares the two where the lib file exists.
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
