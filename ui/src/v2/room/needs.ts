// A key an agent is missing: how its block becomes a card, and how the key is given. The name, the reason and who asks are read from the Vault, never from the message, because an agent writes the message.
// What is typed is kept in `secrets` and in the box itself. It is never in the drawn tree, a message or a log, and it is dropped once it is sent, refused or no longer asked for.
import type { SurfaceCtx } from "../surface.ts";
import { label } from "../vault/asks.ts";
import { withTask } from "./away.ts";
import { createFollows } from "./follow.ts";
import type { KeyNeed, Message } from "./queries.ts";
import { unseenLine } from "./unseen.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Base = { id: string; day: string; at: string; ts?: number };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const slotOf = (request: string, field: string): string => `${request} ${field}`;

/** The card a missing key adds. A whole service to connect has a card of its own (connect.ts). None for a block without a request. */
export function needMessage(block: { type: string; data?: unknown }, base: Base, by: string): Ask | null {
  const { requestId, service } = obj(block.data);
  if (block.type !== "vault_request" || typeof requestId !== "string" || !requestId) return null;
  const ask = { ...base, k: "ask" as const, id: "need:" + requestId, by, question: unseenLine(block) ?? "", what: "", task: requestId };
  return service ? { ...ask, yes: "Connect", no: "No", connect: true } : { ...ask, yes: "Save", no: "No", need: true };
}

/** A request that was posted again is one card, at its newest place. */
export function newestNeeds(messages: Message[]): Message[] {
  const last = new Map(messages.flatMap((m, i) => (m.k === "ask" && (m.need || m.connect || m.voice) ? [[m.id, i] as const] : [])));
  return messages.filter((m, i) => !(m.k === "ask" && (m.need || m.connect || m.voice)) || last.get(m.id) === i);
}

const keyName = (n: KeyNeed): string => {
  const name = n.name.replace(/_/g, " ");
  return /\bkey$/i.test(name) ? name : name + " key";
};
const plainOf = (ask: Ask) => ({ question: ask.question, what: "", to: [], rows: [] });

/** For somebody who may answer nothing here: each missing key, each service to connect and each ask for access is the quiet line, and the server is not asked. */
export function needLines(state: CardState, v: { messages: Message[] } | null): void {
  for (const m of v?.messages ?? []) if (m.k === "ask" && (m.need || m.connect || m.access || m.voice) && m.task) state.holds[m.task] = { ...plainOf(m), closed: true, result: m.question };
}

export interface Needs {
  read(ask: Ask): void;
  /** Reads it again now. */
  load(ask: Ask): Promise<void>;
  /** Gives the key, or says no. Returns the words to show when nothing was sent. */
  answer(ask: Ask, yes: boolean): Promise<string | null>;
  /** Who may use it, or `folder` to make the shared folder it can be kept in. */
  pick(ask: Ask, key?: string): Promise<string | null>;
  stop(): void;
}

export function createNeeds(ctx: SurfaceCtx, state: CardState, agentName: (id: string) => string, repaint: () => void, alive: () => boolean): Needs {
  const follows = createFollows(ctx, "room.need.key", alive);
  const forget = (id: string): void => {
    for (const k of state.secrets?.keys() ?? []) if (k.startsWith(id + " ")) state.secrets?.delete(k);
  };
  const show = (ask: Ask, n: KeyNeed | null): void => {
    const id = ask.task ?? "";
    const plain = plainOf(ask);
    if (n?.state === "waiting") {
      state.holds[id] = withTask({ ...plain, need: n }, n, `the ${keyName(n)}`);
      if (n.aside) forget(id);
    } else {
      const result = !n ? ask.question : n.state === "fulfilled" ? `Key added: ${n.name}` : n.state === "declined" ? `Key not given: ${n.name}` : undefined;
      state.holds[id] = { ...plain, closed: true, ...(result ? { result } : {}) };
      forget(id);
    }
    delete state.checking[id];
    repaint();
  };
  // a request this person may not read, or that cannot be read now, is the quiet line the chat has for it
  const of = (ask: Ask) => follows.of<KeyNeed>(ask.task ?? "", (n) => show(ask, n));
  const load = (ask: Ask): Promise<void> => of(ask).load();
  const give = async (ask: Ask, n: KeyNeed): Promise<string | null> => {
    const id = ask.task ?? "";
    const values = n.fields.map((key) => ({ key, value: (state.secrets?.get(slotOf(id, key)) ?? "").trim() }));
    if (values.some((v) => !v.value)) return "Type the value first.";
    const audience = audienceOf(state, ask, n);
    // for the one who was asked alone it goes into their own Vault, which needs no folder named
    const folder = n.own && audience === "asker" ? undefined : n.folder;
    await ctx.data.act("room.key.give", { id, values, audience, ...(folder ? { folder } : {}) });
    forget(id);
    await load(ask);
    return null;
  };
  return {
    load,
    read(ask) {
      const id = ask.task ?? "";
      if (follows.has(id)) return;
      state.checking[id] = true;
      of(ask).start();
    },
    async answer(ask, yes) {
      const id = ask.task ?? "";
      const n = state.holds[id]?.need;
      if (!n?.mine) return null;
      if (!yes) {
        await ctx.data.act("room.key.no", { id });
        forget(id);
        await load(ask);
        return null;
      }
      return give(ask, n);
    },
    async pick(ask, key) {
      const id = ask.task ?? "";
      const n = state.holds[id]?.need;
      if (!n?.mine) return null;
      // Enter in a box is Save
      if (key === undefined) return give(ask, n);
      if (key === "folder") {
        await ctx.data.act("room.key.folder", { id, name: `${agentName(n.by)} keys` });
        await load(ask);
      } else {
        (state.picked ??= {})[ask.id] = [key];
        repaint();
      }
      return null;
    },
    stop() {
      follows.stop();
      state.secrets?.clear();
    },
  };
}

const AUDIENCES = [["asker", "Only the person who asked"], ["anyone", "Anyone who asks this agent"]] as const;
const audienceOf = (s: CardState, a: Ask, n: KeyNeed): "asker" | "anyone" => (n.folder && s.picked?.[a.id]?.[0] === "anyone" ? "anyone" : "asker");

export function needView(s: CardState, a: Ask, n: KeyNeed, who: string, face: VNode): VNode {
  const title = `${who} needs the ${keyName(n)}`;
  const button = (cls: string, act: string, data: Record<string, string>, text: string): VNode => h("button", { cls, act, data: { id: a.id, ...data }, attrs: { type: "button" } }, text);
  const no = button("undo", "answer", { answer: "no" }, "No");
  const nowhere = !n.own && !n.folder;
  const chosen = audienceOf(s, a, n);
  const box = (f: string): VNode =>
    h("input", { cls: "qown", data: { secret: slotOf(a.task ?? "", f), ask: a.id }, attrs: { type: "password", id: `rm-key-${a.task ?? ""}-${f}`, autocomplete: "new-password", placeholder: n.fields.length > 1 ? label(f) : "Paste it, it stays in your Vault", "aria-label": n.fields.length > 1 ? label(f) : title } });
  const body = !n.mine
    ? [h("span", null, "Asked an admin to add it. It carries on when they do.")]
    : nowhere
      ? [
          h("span", null, "No shared folder is open to this agent yet. Make one, then add the key."),
          h("span", null, "Every agent in this Space can use keys kept in a shared folder."),
          h("div", { cls: "prb" }, button("do", "qpick", { key: "folder" }, "Make a shared folder"), no),
        ]
      : [
          ...n.fields.map(box),
          h("span", null, n.folder ? `Who can use it through ${who}?` : `Only you can use it through ${who}.`),
          n.folder
            ? h("div", { cls: "qopts", attrs: { role: "group", "aria-label": `Who can use it through ${who}?` } }, AUDIENCES.map(([key, text]) => h("button", { cls: "qopt" + (chosen === key ? " on" : ""), act: "qpick", data: { id: a.id, key }, attrs: { type: "button", "aria-pressed": String(chosen === key) } }, text)))
            : null,
          h("div", { cls: "prb" }, button("do", "answer", { answer: "yes" }, "Save"), no),
        ];
  return h("div", { cls: "askc", data: { ask: a.id } }, face, h("div", { cls: "qbody" }, h("b", null, title), n.reason ? h("span", null, n.reason) : null, body));
}

/** Puts what was typed back into the boxes after the card is drawn again: the drawn tree does not carry it. */
export function putSecrets(root: ParentNode, s: CardState): void {
  for (const box of Array.from(root.querySelectorAll<HTMLInputElement>("input[data-secret]"))) box.value = s.secrets?.get(box.dataset["secret"] ?? "") ?? "";
}

/** Keeps what is typed in a key's box. */
export function takeSecret(s: CardState, slot: string, value: string): void {
  if (value) (s.secrets ??= new Map()).set(slot, value);
  else s.secrets?.delete(slot);
}
