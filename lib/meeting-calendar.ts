// Which calendar a new meeting goes in when the caller named none. One answer for the handler that plans it and for the door, which checks an agent may write there before anyone is asked.
export interface PickableCalendar {
  id: string;
  provider?: string;
  personal?: boolean;
}

export type CalendarPick = { id: string } | { why: string };

/** A Meet or Teams link comes from that company's calendar; anything else goes in the person's own. */
export function meetingCalendar(cals: PickableCalendar[], provider: string): CalendarPick {
  if (provider === "meet" || provider === "teams") {
    const [company, call] = provider === "meet" ? ["google", "Google Meet"] : ["microsoft", "Teams"];
    const fit = cals.filter((c) => c.provider === company);
    const id = (fit.find((c) => c.personal === true) ?? fit[0])?.id;
    if (id) return { id };
    return {
      why: `No ${company === "google" ? "Google" : "Microsoft"} calendar is connected, so there is no ${call} link and nothing was planned. Connect one in your calendar, or meet in a Vyre huddle started from a chat.`,
    };
  }
  const id = (cals.find((c) => c.personal === true) ?? cals[0])?.id;
  return id ? { id } : { why: "You have no calendar to put the meeting in. Connect one first." };
}
