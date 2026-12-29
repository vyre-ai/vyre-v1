// The card for an agent that needs a folder it cannot see: its question offers "mount:<source>" choices. A press opens the host app's own connect sheet, the folder is shared with that agent, and the question is answered so it goes on.
import type { Message, Question } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

const SOURCES: Record<string, string> = { "mount:google_drive": "Google Drive", "mount:onedrive": "OneDrive", "mount:sharepoint": "SharePoint", "mount:github": "GitHub" };
const LOCAL = "mount:local";
const SKIP = "skip";
const NOT_NOW = "Not now. Carry on without it.";

/** Every choice is a place a folder comes from. One other choice makes it an ordinary question. */
export const folderAsk = (q: Question): boolean => q.options.length > 0 && q.options.every((o) => SOURCES[o.key] !== undefined);

export function folderView(s: CardState, a: Ask, q: Question, face: VNode | string | null): VNode {
  const computer = s.folders?.computer === true;
  const button = (key: string, label: string): VNode => h("button", { cls: "qopt", act: "qpick", data: { id: a.id, key }, attrs: { type: "button" } }, label);
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    face,
    h(
      "div",
      { cls: "qbody" },
      h("b", null, a.question),
      h("div", { cls: "qopts", attrs: { role: "group", "aria-label": "Connect a folder from" } }, q.options.map((o) => button(o.key, SOURCES[o.key] as string)), computer ? button(LOCAL, "This computer") : null),
      computer ? null : h("span", null, "A folder on your computer is connected from the Vyre app on that computer."),
      h("div", { cls: "prb" }, h("button", { cls: "undo", act: "qpick", data: { id: a.id, key: SKIP }, attrs: { type: "button" } }, "Not now")),
    ),
  );
}

/** A press on the card. Closing the sheet leaves the card as it was. */
export async function pressFolder(ctx: SurfaceCtx, thread: string, ask: Ask, key: string): Promise<void> {
  const q = ask.q as Question;
  const say = (text: string) => ctx.data.act("room.answer.question", { thread, block: q.block, keys: [], text });
  if (key === SKIP) return void (await say(NOT_NOW));
  const got = await ctx.folders?.connect(key.slice("mount:".length), ask.by);
  if (!got) return;
  await say(got.shared
    ? `Mounted "${got.name}" (folder ${got.folderId}). It is shared with you: list and read it with the file tools.`
    : `Mounted "${got.name}" (folder ${got.folderId}), but it could not be shared with you. Ask the person to share it.`);
}

/** The person reads one line, not what the agent was told. */
export const folderLine = (text: string): string => {
  const m = /^Answered: (?:Other: )?Mounted "(.*)" \(folder [^)]*\)(, but it could not be shared)?/.exec(text);
  return m ? (m[2] ? `Connected ${m[1]}. Not shared yet: share it in Files.` : `Connected ${m[1]}`) : text;
};
