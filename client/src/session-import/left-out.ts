// The part of a chat that stayed on the computer, in words a person reads.
export interface LeftOut {
  /** oldest: older messages past a limit. long_line: a single message too long to read. packed_limit: a packed file too large once unpacked. side_work: the helpers' own messages past the limit. */
  reason: "oldest" | "long_line" | "packed_limit" | "side_work";
  count?: number;
  /** ISO times of the first and the last thing left out, as far as they are known. */
  from?: string;
  to?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string | undefined): string | undefined => {
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : undefined;
};
function when({ from, to }: LeftOut): string {
  const a = day(from);
  const b = day(to);
  if (a && b) return a === b ? ` on ${a}` : ` from ${a} to ${b}`;
  return b ? ` up to ${b}` : a ? ` from ${a}` : "";
}
const number = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const counted = (n: number, one: string): string => `${number(n)} ${one}${n === 1 ? "" : "s"}`;

function sentence(l: LeftOut): string {
  if (l.reason === "packed_limit") return `Part of a packed file${when(l)} did not come in: it is too large once unpacked.`;
  if (l.reason === "side_work") return `${l.count ? counted(l.count, "message") : "Messages"} from its helpers did not come in.`;
  if (l.reason === "long_line") return `${l.count ? counted(l.count, "very long message") : "Very long messages"}${when(l)} did not come in.`;
  return `${l.count ? counted(l.count, "older message") : "Older messages"}${when(l)} did not come in.`;
}

export const leftOutSentences = (left: readonly LeftOut[] | undefined): string[] => (left ?? []).map(sentence);

/** The line for one chat that came in but not whole: its name, then what stayed behind. */
export const leftOutLine = (name: string, left: readonly LeftOut[]): string => `${name}: ${leftOutSentences(left).join(" ")}`;
