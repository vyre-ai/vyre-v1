// Talk has no voice key: the card takes it in one hidden field and gives it to the call that keeps it in the Vault. The typed value is never part of the drawn tree.
import type { SurfaceCtx } from "../surface.ts";
import { createFollows } from "./follow.ts";
import type { Message, VoiceNeed } from "./queries.ts";
import { takeSecret } from "./needs.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Base = { id: string; day: string; at: string; ts?: number };
type Scope = "mine" | "space";

const NAMES: Record<string, string> = { deepgram: "Deepgram", elevenlabs: "ElevenLabs" };
const slotOf = (id: string): string => id + " api_key";

/** The card a `talk_key` block adds, or none for any other block. Posted again, it is the same card. */
export function talkKeyMessage(block: { type: string; data?: unknown }, base: Base, by: string): Ask | null {
  const data = block.data as { provider?: unknown; scope?: unknown } | undefined;
  const provider = data?.provider;
  if (block.type !== "talk_key" || typeof provider !== "string" || !NAMES[provider]) return null;
  const scope: Scope = data?.scope === "space" ? "space" : "mine";
  const task = `voice:${scope}:${provider}`;
  return { ...base, k: "ask", id: task, by, question: "Talk needs a key", what: "", yes: "Turn on Talk", no: "", task, voice: { provider, scope } };
}

export function createTalkKeys(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const follows = createFollows(ctx, "room.voice", alive);
  const show = (ask: Ask) => (n: VoiceNeed | null): void => {
    const id = ask.task ?? "";
    const plain = { question: ask.question, what: "", to: [], rows: [] };
    const voice = ask.voice!;
    if (n && !(voice.scope === "space" ? n.spaceOn : n.source !== "none")) state.holds[id] = { ...plain, voice: { ...voice, canAdd: voice.scope === "mine" || n.mayManage } };
    else {
      state.holds[id] = { ...plain, closed: true, result: n ? "Talk is on" : ask.question };
      takeSecret(state, slotOf(id), "");
    }
    delete state.checking[id];
    repaint();
  };
  const of = (ask: Ask) => follows.of<VoiceNeed>(ask.task ?? "", show(ask));
  const give = async (ask: Ask): Promise<string | null> => {
    const id = ask.task ?? "";
    const voice = state.holds[id]?.voice;
    if (!voice?.canAdd) return null;
    const key = (state.secrets?.get(slotOf(id)) ?? "").trim();
    if (!key) return "Paste the key first.";
    await ctx.data.act(voice.scope === "space" ? "room.voice.space" : "room.voice.mine", { provider: voice.provider, key });
    takeSecret(state, slotOf(id), "");
    await of(ask).load(true);
    return null;
  };
  return {
    read(ask: Ask): void {
      const id = ask.task ?? "";
      if (follows.has(id)) return;
      state.checking[id] = true;
      of(ask).start();
    },
    /** The button, and Enter in the box. There is nothing to say no to. */
    give,
    stop: follows.stop,
  };
}

export function talkKeyView(a: Ask, v: NonNullable<CardState["holds"][string]["voice"]>, who: string, face: VNode): VNode {
  const name = NAMES[v.provider]!;
  const title = `${who} needs an ${name} key to talk`.replace("an Deepgram", "a Deepgram");
  const space = v.scope === "space";
  const body = !v.canAdd
    ? [h("span", null, "Ask an admin to add it. Talk then works for everyone.")]
    : [
        h("input", { cls: "qown", data: { secret: slotOf(a.task ?? ""), ask: a.id }, attrs: { type: "password", id: `rm-key-${a.task ?? ""}`, autocomplete: "new-password", placeholder: "Paste it, it stays in your Vault", "aria-label": title } }),
        h("span", null, space ? "Everyone here can then talk by voice." : "You can then talk by voice."),
        h("div", { cls: "prb" }, h("button", { cls: "do", act: "answer", data: { id: a.id, answer: "yes" }, attrs: { type: "button" } }, space ? "Turn on for everyone" : "Turn on Talk")),
      ];
  return h("div", { cls: "askc", data: { ask: a.id } }, face, h("div", { cls: "qbody" }, h("b", null, title), body));
}
