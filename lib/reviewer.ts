// What the server and the screen both know about the built-in reviewer's job.
export const REVIEW_TITLE = "Reviewer: check the work";

/** The reviewer ends its answer with this line only when everything asked was done: then there is nothing to send back. */
export const ALL_DONE = "All done.";
export const foundNothing = (answer: string): boolean => /(^|\n)\s*All done\.?\s*$/i.test(answer.trim());

/** The automatic reviewer ends with this line only when the waiting plan or send should not get a yes as it is. Vyre then sends it back itself. Only this line does it: an answer that is empty, unsure or cut off changes nothing. */
export const SEND_BACK = "Send it back.";
export const asksSendBack = (answer: string): boolean => /(^|\n)\s*Send it back\.?\s*$/i.test(answer.trim());
/** Fixed words for the send back: nothing the reviewer wrote rides in them. */
export const SENT_BACK_REASON = "The reviewer found a problem. Read what it wrote in the chat, fix it, then ask again.";

/** Said in the chat, so a card that turns itself down never does so silently. */
export const SENT_BACK_SAID = "The reviewer sent this back to be fixed. Nothing went out, and you do not need to press anything.";
export const YOURS_NOW_SAID = "The reviewer still finds a problem after sending it back twice. This one is yours to decide.";

/** What one press of "Send it back" posts. Fixed words: nothing the reviewer wrote goes into the person's message; the agent reads the findings where they already are, in the chat. */
export const sendBackWords = (agentName: string): string =>
  `${agentName ? `@${agentName} ` : ""}fix what the reviewer found, then say what you changed.`;

/** "Get a reviewer for this": the whole message is the ask, so a sentence that only talks about reviewers, or a task that ends with one, starts nothing. The group is the model, when one is named. */
export const PLAIN_ASK = /^\s*(?:(?:ok(?:ay)?|and|now|please|can you|could you)[ ,]+)*(?:get|have|ask) +(?:a|the) +reviewer(?: +(?:to +)?(?:check|review|look at|look)(?: +(?:this|it|that))?| +(?:for|on) +(?:this|it|that))?(?: +(?:on|using|with) +(?:the +)?([^\n?!,]+?))??(?:[ ,]+(?:please|thanks))? *[.!?]*\s*$/i;

// "Have a reviewer check plans and anything going out": the chat then gets a fresh reviewer by itself whenever a plan or a send waits for a yes. Like PLAIN_ASK, the whole message is the ask.
const THINGS = "(?:every |all |each |my |the )?(?:plans?|sends?|posts?|messages?)|(?:any|every)thing (?:going|that goes|before it goes) out|what(?:ever)? goes out|outgoing (?:messages|mail)";
export const AUTO_ON = new RegExp(`^\\s*(?:(?:ok(?:ay)?|and|now|also|please|can you|could you|from now on|always)[ ,]+)*(?:get|have|ask) +(?:a|the) +reviewer +(?:always +)?(?:(?:to +)?(?:check|review|look at) +)(?:${THINGS})(?:(?:,| and| or|, and|, or) +(?:${THINGS}))*(?: +(?:first|before (?:i say yes|i approve(?: it| them)?|it goes|they go(?: out)?)|from now on))?(?:[ ,]+(?:please|thanks))? *[.!?]*\\s*$`, "i");
export const AUTO_OFF = /^\s*(?:(?:ok(?:ay)?|and|now|please|can you|could you)[ ,]+)*(?:stop|turn off|switch off) +(?:the |my )?reviewer(?: +checking(?: +(?:plans|sends|plans and sends|anything going out))?)?(?:[ ,]+(?:please|thanks))? *[.!]*\s*$/i;
export const AUTO_ON_SAID = "A reviewer now checks each plan and each send that waits for your yes in this chat. If one is wrong, it sends it back to the agent, at most twice in a row, then it is yours to decide. It never says yes. It runs on your AI account. Say \"stop the reviewer\" to switch it off.";
export const AUTO_OFF_SAID = "The reviewer no longer starts by itself in this chat.";
