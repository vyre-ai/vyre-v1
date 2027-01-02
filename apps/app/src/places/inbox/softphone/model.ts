// Inbox > softphone wiring (spec 2.18, ARCH 7.3): what the shared ui/Softphone needs from the Inbox's data. The numbers come from telephony.number.list, a caller's name from the calls the
// Space already holds, and the phone hooks run the telephony capabilities (dial, hangup, hold, transfer, record). Pure, so the tests read them without drawing anything.
import type { CapMap } from "../../../../../../generated/types.ts";
import type { SoftphoneCaller } from "../../../../../../ui/src/Softphone/index.tsx";
import type { ContactRow } from "../sidebar/model.ts";
import { numbersOf, phoneHooks, prettyNumber, type CallOut, type NumbersOut, type PhoneIds } from "../../../../../../ui/src/Softphone/hooks.ts";

export { numbersOf, phoneHooks, prettyNumber, type CallOut, type NumbersOut, type PhoneIds };

export type CallsOut = CapMap["telephony.call.list"]["out"];

export const digitsOf = (n: string): string => n.replace(/\D/g, "");
/** Two numbers are the same when their digits are (the ten-digit form counts as a US number). */
export const sameNumber = (a: string, b: string): boolean => {
  const x = digitsOf(a),
    y = digitsOf(b);
  const tail = (d: string): string => (d.length === 11 && d.startsWith("1") ? d.slice(1) : d);
  return x.length > 0 && tail(x) === tail(y);
};

/** Who is on the line, from the calls already in the replica: the contact of the last call that came from or went to this number. */
export function callerOf(number: string, calls: CallsOut | null, rows: readonly ContactRow[]): SoftphoneCaller {
  const call = [...(calls?.calls ?? [])]
    .sort((a, b) => b.startedAt - a.startedAt)
    .find((c) => c.contactId !== undefined && (sameNumber(c.from, number) || sameNumber(c.to, number)));
  const row = call ? rows.find((r) => r.contactId === call.contactId) : undefined;
  return { number: prettyNumber(number), ...(row ? { name: row.displayName, recordId: row.contactId as string } : {}) };
}

/** Dial-pad suggestions: people whose last call used the number typed so far. */
export function suggestionsFor(
  typed: string,
  calls: CallsOut | null,
  rows: readonly ContactRow[],
): { name: string; number: string }[] {
  const d = digitsOf(typed);
  if (d.length < 2) return [];
  const seen = new Map<string, { name: string; number: string }>();
  for (const c of calls?.calls ?? []) {
    if (c.contactId === undefined) continue;
    const other = c.direction === "in" ? c.from : c.to;
    const row = rows.find((r) => r.contactId === c.contactId);
    if (row && digitsOf(other).includes(d) && !seen.has(row.id))
      seen.set(row.id, { name: row.displayName, number: prettyNumber(other) });
  }
  return [...seen.values()].slice(0, 3);
}

/** The line under an ended call: where it was saved. */
export function savedLine(name: string | undefined): string {
  return name ? `Saved to ${name}'s conversation` : "Saved to the Inbox as a call from an unmatched number";
}
