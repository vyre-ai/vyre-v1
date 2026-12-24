// Start tokens of the prototype (ctl=me, tab=2, term, closed, still ...) and the old ones older screens used.
/** The prototype's own start tokens that older screens used, mapped to today's. */
const OLD_OPEN: Record<string, string> = { sf: "tab=1", sa: "tab=3", mt: "term", mc: "tab=1", op: "tab=1", om: "tab=1" };
export function normalizeStart(start: string[] | undefined): string[] {
  const out: string[] = [];
  for (const x of (start ?? []).map(String)) {
    if (x === "control") out.push("ctl=me");
    else if (x.startsWith("open=")) {
      const m = OLD_OPEN[x.slice(5)];
      if (m) out.push(m);
    } else out.push(x);
  }
  return out;
}
export const token = (start: string[], k: string): string | true | null => {
  const a = start.find((x) => x === k || x.startsWith(k + "="));
  return a == null ? null : a.includes("=") ? a.slice(k.length + 1) : true;
};

export const still = (start: string[]): boolean => start.includes("still") || document.documentElement.hasAttribute("data-vf-still") || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
