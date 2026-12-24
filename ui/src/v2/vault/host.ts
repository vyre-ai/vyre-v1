// The one host a paste may suggest, and the one check a host must pass, in the page and again in live.ts (an action's input is untrusted).
// What the server refuses at connect time (private, loopback and metadata addresses: lib/net-guard.ts) does not depend on this list; this only keeps a typo or a trick out of the allow-list.

/** A host name (optionally with a port) the allow-list may hold: letters, digits and dashes in labels, a real last label, a port 1 to 65535. */
export function checkHost(h: string): boolean {
  const m = h.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?::(\d{1,5}))?$/);
  if (!m) return false;
  return m[2] === undefined || (Number(m[2]) >= 1 && Number(m[2]) <= 65535);
}

/**
 * Only a host the person can confirm. It is read the way a browser reads it (new URL), and refused when the address as typed
 * (the part after the last @ in the authority, cut at a slash or a backslash) names a different host than the browser would go to.
 * Never a user name. The port is kept when one is given, so the person sees exactly what would be allowed.
 */
export function suggestHost(paste: string): string | undefined {
  const text = paste.trim();
  if (!/^https?:\/\//i.test(text) || text.includes("\\")) return undefined;
  let u: URL;
  try { u = new URL(text); } catch { return undefined; } // standard-ok: an unparsable paste simply suggests nothing
  const auth = text.replace(/^https?:\/\//i, "").split(/[\/\\?#]/)[0] ?? "";
  const typed = auth.slice(auth.lastIndexOf("@") + 1).toLowerCase().replace(/:\d+$/, "");
  if (typed !== u.hostname.toLowerCase()) return undefined;
  const h = u.host.toLowerCase();
  return checkHost(h) ? h : undefined;
}
