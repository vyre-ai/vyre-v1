// How Vyre's line about a step it did not take begins. The daemon writes it; a chat shows such a line whole, since a "yes" under it sends the step.
export const STOPPED_LEAD = "I did not go ahead with this: ";

/** A command that can not be shown whole gets a line with no "yes" to give, ending in these words. */
export const NO_YES_END = "Run it yourself if you want it.";

/** Why a stopped step was not asked for, as it ends the line a yes could stand for. */
export const NOT_ASKED = "You did not ask for this. The idea may come from something the agent read, like an email or a web page.";

/** The same line for a step that could not be read whole: it says that in place of why it was not asked for. The last one is ours: the words above it may be a stranger's. */
export const notChecked = (line: string, why: string): string => {
  const at = line.lastIndexOf(NOT_ASKED);
  return at < 0 ? line : `${line.slice(0, at)}It could not be checked: ${why}.`;
};
