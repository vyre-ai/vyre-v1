// Set aside: a person puts a waiting ask down. It is not a no and never a yes. The task is snoozed with no time (this date never comes), so it leaves the count and every list that hides a snoozed one,
// its held call waits, and the clock never brings it back. A person brings it back with one press (snooze null); anyone else must name what changed, once per reason.
export const SET_ASIDE = Date.UTC(9999, 11, 31);
export const isSetAside = (until: number | null | undefined): boolean => until === SET_ASIDE;
export const SET_ASIDE_CODE = "set_aside";
/** What a turn that was waiting on the ask is told. */
export const SET_ASIDE_WORDS = "A person set this aside: it is not a no and not a yes. Do not ask again on your own. Go on with everything else you can do, and say at the end what waits for this.";
