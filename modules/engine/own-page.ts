// How much of an agent's own page (AGENT.md) a chat reads. The page ends with what matters most and grows over time: its safety lines, and Learned, where the agent writes what people corrected
// (lib/agent-md.ts). So a page that is too long loses its middle, never its end, and the agent is told so.

/** What files.read is asked for: far more than a chat shows, so the end of a long page is there to be kept. */
export const PAGE_READ = 60_000;
export const PAGE_MAX = 12_000;
const END = 6_000;
const GAP = "\n\n[The middle of this page is left out here, because the page is long. Read the file for the rest.]\n\n";

/** The page as a chat reads it: whole when it fits, else its start and its end, each cut between two lines. */
export function pageShown(text: string): string {
  if (text.length <= PAGE_MAX) return text;
  const start = text.slice(0, PAGE_MAX - END - GAP.length);
  const end = text.slice(-END);
  const lastLine = start.lastIndexOf("\n");
  const firstLine = end.indexOf("\n");
  return `${lastLine > 0 ? start.slice(0, lastLine) : start}${GAP}${firstLine >= 0 && firstLine < END - 1 ? end.slice(firstLine + 1) : end}`;
}
