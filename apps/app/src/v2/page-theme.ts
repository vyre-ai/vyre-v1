/** The theme the page is in: the page's own attribute first, then the system's. */
export function pageTheme(): "light" | "dark" {
  const d = (globalThis as { document?: { documentElement?: { getAttribute(n: string): string | null } } }).document;
  const a = d?.documentElement?.getAttribute("data-theme");
  if (a === "dark" || a === "light") return a;
  const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  return mm?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
