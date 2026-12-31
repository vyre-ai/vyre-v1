// The one maker of "how long ago", for every screen that says it. Within a day it counts minutes and hours; from then on it is days on this device's calendar.
// `short` is for a row with no room for "ago".
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ago(at: number, now: number, o: { short?: boolean } = {}): string {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  const past = o.short ? "" : " ago";
  if (m < 1) return o.short ? "Now" : "Just now";
  if (m < 60) return `${m} min${past}`;
  if (m < 1440) return `${Math.round(m / 60)} h${past}`;
  const d = new Date(at);
  const today = new Date(now);
  if (d.toDateString() === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString()) return "Yesterday";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === today.getFullYear() ? "" : ` ${d.getFullYear()}`}`;
}
