// While a folder's Trust card is unanswered, a turn there says so and runs nothing: without the yes it would work without the folder's tools and say it cannot find them.
// The answer wakes the agent (chat thread.ts), which then takes up the waiting message.
import type { EngineSession } from "../../agent/src/turn-engine/types.ts";

export const WAITING_LINE = "This folder brings its own tools. Choose on the card first, and I will answer right after.";

export const waitingSession = (): EngineSession => ({
  async *send() {
    yield { type: "text", text: WAITING_LINE };
    yield { type: "done" };
  },
  sendToolResult() {},
  inject() {},
  cancel: async () => {},
  close: async () => {},
  warm: false,
});
