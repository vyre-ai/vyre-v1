// What comes back to the sign-in, read safely: a pasted code, a page to open, and what a refusal is called.
export type Refusal = { code?: string; message?: string; sentence?: string } | null | undefined;

/** The code a person copies from the provider's page, as one word. Null when it is not that. */
export function pastedCode(text: string): string | null {
  const t = text.trim();
  return /^[A-Za-z0-9_.~%+=/#-]{6,600}$/.test(t) ? t : null;
}
/** Only an https address is opened. */
export function safeLink(url: unknown): string | null {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "https:" && u.username === "" && u.password === "" ? u.href : null;
  } catch {
    return null;
  }
}
/** The server's own plain sentence; anything that looks like a code is not shown. */
export function plain(e: unknown, fallback: string): string {
  const x = e as Refusal;
  const m = x?.sentence || x?.message || "";
  return m && m.length < 240 && !/^[a-z0-9_.]+$/.test(m) ? m : fallback;
}
export const codeOf = (e: unknown): string => (e as Refusal)?.code ?? "";
/** The line between this device and Vyre broke, so nothing was heard: the app's caller throws a plain TypeError, the other pages call it "network". */
export const lost = (e: unknown): boolean => e instanceof TypeError || ["network", "unreachable"].includes(codeOf(e));
export const NOT_REACHED = "Couldn\u2019t reach Vyre. Try again.";

/** What a refused or unsaved key is called. Never the server's words: they could repeat the key. */
export const refused = (e: unknown, who: string): string =>
  lost(e) ? NOT_REACHED
    : codeOf(e) === "provider.auth_failed" ? `${who} did not accept that key. Check it and paste it again.`
      : codeOf(e) === "provider.unavailable" ? `Vyre could not reach ${who} to check the key, so it was not saved. Try again.`
        : "Could not save this key. Check it and paste it again.";
