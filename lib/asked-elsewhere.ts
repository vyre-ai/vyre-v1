/** Why something was not done although nothing broke: another turn, here or in another chat, waits for a person's answer to the same request. Said to the agent and on a routine's run, which it does not count against. */
export const ASKED_ELSEWHERE_CODE = "asked_elsewhere";

/** What an agent hears of a call that waits for a person's yes. Told only that it waits, one wrote "I posted to everyone" under a post nobody had allowed yet. */
export const WAITS_FOR_YES =
  "Nothing was done yet: a person has to approve this first. Say what waits, and for whom. Do not write that it is done, sent or posted, or that anything was made or set up: say it is ready and waits. Never give the person a task number or any other id: they can not use it.";

/** What an agent whose engine runs its own tools hears after it asked a person something on a card (a question, a sign-in). Vyre can not park such a turn, so the agent has to end it. */
export const WAITS_FOR_ANSWER =
  "The card is in the chat now, and nobody has answered yet. End your turn here: make no more calls and do not check whether it is done. The answer comes to you as a new message and starts you again.";
