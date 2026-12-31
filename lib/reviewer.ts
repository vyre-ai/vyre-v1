// What the server and the screen both know about the built-in reviewer's job.
export const REVIEW_TITLE = "Reviewer: check the work";

/** The reviewer ends its answer with this line only when everything asked was done: then there is nothing to send back. */
export const ALL_DONE = "All done.";
export const foundNothing = (answer: string): boolean => /(^|\n)\s*All done\.?\s*$/i.test(answer.trim());

/** What one press of "Send it back" posts. Fixed words: nothing the reviewer wrote goes into the person's message; the agent reads the findings where they already are, in the chat. */
export const sendBackWords = (agentName: string): string =>
  `${agentName ? `@${agentName} ` : ""}fix what the reviewer found, then say what you changed.`;

/** "Get a reviewer for this": the whole message is the ask, so a sentence that only talks about reviewers, or a task that ends with one, starts nothing. The group is the model, when one is named. */
export const PLAIN_ASK = /^\s*(?:(?:ok(?:ay)?|and|now|please|can you|could you)[ ,]+)*(?:get|have|ask) +(?:a|the) +reviewer(?: +(?:to +)?(?:check|review|look at|look)(?: +(?:this|it|that))?| +(?:for|on) +(?:this|it|that))?(?: +(?:on|using|with) +(?:the +)?([^\n?!,]+?))??(?:[ ,]+(?:please|thanks))? *[.!?]*\s*$/i;
