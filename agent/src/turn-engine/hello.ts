// A new agent's first turn (engine.hello). It talks and can use no tool: the person has seen nothing of how it works yet.

/** What such a wake is for (QueueItem.about). */
export const HELLO = "hello";

/** Said to the model for that turn. */
export const HELLO_NOTE =
  "This is your first message to the person who just made you. You have no tools in this turn. In a few short lines, say what you understood your job to be, what you can and cannot reach yet, and the first thing you would do. Then stop and wait for them.";
