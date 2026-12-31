// The one press under Home's greeting: the person's own words go to their Assistant, and their chat opens.
import { askOf } from "../begin.ts";
import { notice } from "./ask.ts";
import type { App } from "./app.ts";

const NOT_SENT = "That was not sent. Press it again.";

export async function sayHello(app: App, pressed: HTMLElement): Promise<void> {
  const hello = app.S.hello;
  if (!hello) return;
  pressed.setAttribute("disabled", "");
  try {
    const who = await app.get("shell.assistant");
    if (!who) throw new Error("no assistant");
    const { threadId } = (await app.ctx.data.act("shell.chat.main", { agentId: who.agentId })) as { threadId: string };
    /* one key for one chat: pressed again, or on another device, the server posts it once */
    await app.ctx.data.act("shell.chat.post", { threadId, text: askOf(hello), key: `hello:${threadId}` });
    app.go({ kind: "chat", id: threadId });
  } catch (e) {
    pressed.removeAttribute("disabled");
    notice(app, (e as { sentence?: string }).sentence ?? NOT_SENT);
  }
}
