// The chats a Team page opens: a new agent saying hello, words sent from an agent page, and a huddle.
import type { SurfaceCtx } from "../surface.ts";

export type Page = {
  ctx(): SurfaceCtx;
  /** the agent on the page now, and its name */
  at(): string;
  name(): string;
  /** a sentence under the page; an empty one only forgets the last */
  note(words: string): void;
};

export function talk(page: Page) {
  let sends = 0;
  const main = async (id: string): Promise<string> => ((await page.ctx().data.act("team.main", { id })) as { threadId: string }).threadId;
  const why = (e: unknown, or: string): string => (e as { sentence?: string }).sentence ?? or;
  return {
    /** A new agent says hello in its own chat, which opens. The agent is already made, so a hello that fails only leaves the person on its page. */
    async hello(id: string, title: string, still: () => boolean, leave: () => void): Promise<void> {
      let threadId: string;
      try {
        ({ threadId } = (await page.ctx().data.act("team.hello", { id })) as { threadId: string });
      } catch {
        threadId = ""; // no chat to open: the agent page, which `leave` shows, is the way in
      }
      if (!still()) return;
      // the window leaves the form either way, so coming back from the chat finds the agent
      leave();
      if (threadId) page.ctx().onOpen({ kind: "chat", id: threadId, title });
    },

    /** Words from the box on an agent page go into the person\x27s main chat with it, which then opens. */
    async send(text: string): Promise<void> {
      const id = page.at();
      const title = page.name();
      page.note("");
      try {
        const threadId = await main(id);
        await page.ctx().data.act("team.post", { threadId, text, key: `team:${id}:${page.ctx().now()}:${++sends}` });
        page.ctx().onOpen({ kind: "chat", id: threadId, title });
      } catch (e) {
        page.ctx().onAction({ type: "unsent", text });
        page.note(why(e, "That did not send. Try again."));
      }
    },

    /** A huddle is held in a chat: here, the main one. */
    async huddle(): Promise<void> {
      page.note("");
      try {
        const threadId = await main(page.at());
        page.ctx().onOpen({ kind: "huddle", id: threadId, view: "huddle" });
      } catch (e) {
        page.note(why(e, "The huddle did not start. Try again."));
      }
    },
  };
}
