// A service an agent wants to use: the card where a person connects it. Which service, which boxes and where the key goes are read from the Vault, never from the message, because an agent writes the message.
// What is typed is kept like a missing key (needs.ts): in `secrets` and in the box itself, never in the drawn tree, a message or a log, and dropped when the card closes.
import { safeHref } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { withTask } from "./away.ts";
import { createFollows } from "./follow.ts";
import { both } from "./hold.ts";
import type { ConnectNeed, ConnectTold, Message } from "./queries.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

const slotOf = (request: string, field: string): string => `${request} ${field}`;
const OTHER = "other";
const CHOICE = "choice:";
const picks = (s: CardState, a: Ask): string[] => s.picked?.[a.id] ?? [];

/** The saved key is offered until another one is asked for. */
const withSaved = (s: CardState, a: Ask, n: ConnectNeed): boolean => n.state === "have" && !picks(s, a).includes(OTHER);

/** The option of a choice (a region) that is on: the one pressed, else the first. */
const optionOf = (s: CardState, a: Ask, n: ConnectNeed) => {
  const on = picks(s, a).find((k) => k.startsWith(CHOICE))?.slice(CHOICE.length);
  return n.choice?.options.find((o) => o.value === on) ?? n.choice?.options[0];
};

export interface Connects {
  read(ask: Ask): void;
  /** Reads it again now. */
  load(ask: Ask): Promise<void>;
  /** Connects it, asks an admin, or says not now. Returns the words to show when nothing was sent. */
  answer(ask: Ask, yes: boolean): Promise<string | null>;
  /** A choice, another key than the saved one, or `again` to open a card that was put off. Without a key it is Enter in a box. */
  pick(ask: Ask, key?: string): Promise<string | null>;
  stop(): void;
}

export function createConnects(ctx: SurfaceCtx, state: CardState, nameOf: (id: string) => string, repaint: () => void, alive: () => boolean): Connects {
  const follows = createFollows(ctx, "room.need.connect", alive);
  const forget = (id: string): void => {
    for (const k of state.secrets?.keys() ?? []) if (k.startsWith(id + " ")) state.secrets?.delete(k);
  };
  const close = (ask: Ask, result: string | undefined, again = false): void => {
    const id = ask.task ?? "";
    state.holds[id] = { question: ask.question, what: "", to: [], rows: [], closed: true, ...(result ? { result } : {}), ...(again ? { again: true } : {}) };
    forget(id);
    delete state.picked?.[ask.id];
    delete state.checking[id];
    repaint();
  };
  /** For somebody the card is not for: the line the Vault gives everybody in the chat. */
  const told = async (ask: Ask): Promise<void> => {
    const t = (await ctx.data.get("room.connect.told", { id: ask.task ?? "" }).catch(() => null)) as ConnectTold | null;
    if (!alive()) return;
    if (!t) return close(ask, ask.question);
    close(ask, t.state === "connected" ? `${t.title} is connected` : t.state === "asked" ? `Asked ${t.asker ? nameOf(t.asker) : "somebody"} to connect ${t.title}` : undefined);
  };
  const show = (ask: Ask, n: ConnectNeed | null): void => {
    const id = ask.task ?? "";
    if (!n) return void told(ask);
    if (n.state === "connected") return close(ask, `${n.title} is connected`);
    if (n.state === "later") return close(ask, `${n.title} is not connected`, n.again);
    if (n.state === "gone") return close(ask, undefined);
    state.holds[id] = withTask({ question: ask.question, what: "", to: [], rows: [], connect: n }, n, `connect ${n.title}`);
    if (n.aside) forget(id);
    delete state.checking[id];
    repaint();
  };
  const of = (ask: Ask) => follows.of<ConnectNeed>(ask.task ?? "", (n) => show(ask, n));
  /** Sends one press, and reads the card again whether it went or was refused: a refusal may mean the card is out of date. */
  const send = async (ask: Ask, act: "room.connect.give" | "room.connect.ask" | "room.connect.again" | "room.key.no", input: Record<string, unknown>): Promise<null> => {
    try {
      await ctx.data.act(act, { id: ask.task ?? "", ...input });
    } finally {
      await of(ask).load(true);
      const id = ask.task ?? "";
      const hold = state.holds[id];
      // it could not be read again: the card stays with what was typed, and can be pressed again
      if (alive() && hold?.connect?.trying) {
        const { trying: _trying, ...connect } = hold.connect;
        state.holds[id] = { ...hold, connect };
        repaint();
      }
    }
    return null;
  };
  const give = async (ask: Ask, n: ConnectNeed): Promise<string | null> => {
    const id = ask.task ?? "";
    const option = optionOf(state, ask, n);
    // where it goes is what this card says now, not what the Vault would say at the press
    const to = option ? { hosts: option.hosts, revision: option.revision, choice: option.value } : { hosts: n.hosts, revision: n.revision };
    const saved = withSaved(state, ask, n);
    const values = n.fields.map((f) => ({ key: f.name, value: (state.secrets?.get(slotOf(id, f.name)) ?? "").trim(), optional: f.optional }));
    if (!saved && values.some((v) => !v.value && !v.optional)) return "Type the value first.";
    state.holds[id] = { ...state.holds[id]!, connect: { ...n, trying: true } };
    repaint();
    return send(ask, "room.connect.give", { ...to, ...(saved ? { saved } : { values: values.filter((v) => v.value).map(({ key, value }) => ({ key, value })) }) });
  };
  return {
    load: (ask) => of(ask).load(),
    read(ask) {
      const id = ask.task ?? "";
      if (follows.has(id)) return;
      state.checking[id] = true;
      of(ask).start();
    },
    async answer(ask, yes) {
      const n = state.holds[ask.task ?? ""]?.connect;
      if (!n || n.trying) return null;
      if (!yes) return send(ask, "room.key.no", {});
      if (n.state === "admin") return send(ask, "room.connect.ask", n.admin ? { admin: n.admin } : {});
      return n.mine && n.state !== "asked" ? give(ask, n) : null;
    },
    async pick(ask, key) {
      const hold = state.holds[ask.task ?? ""];
      if (key === "again") return hold?.again ? send(ask, "room.connect.again", {}) : null;
      const n = hold?.connect;
      if (!n?.mine || n.trying) return null;
      if (key === undefined) return give(ask, n);
      (state.picked ??= {})[ask.id] = [...picks(state, ask).filter((k) => k === OTHER && key !== OTHER), key];
      repaint();
      return null;
    },
    stop: () => follows.stop(),
  };
}

/** A card that was put off is one line, with the button that opens it again: the agent can not do that. */
export const againLine = (id: string, text: string, kind: true | "away" = true): VNode =>
  h("div", { cls: "ref quiet" }, h("em", null, text), h("button", { cls: "undo", act: kind === "away" ? "qaback" : "qpick", data: { id, ...(kind === "away" ? {} : { key: "again" }) }, attrs: { type: "button" } }, kind === "away" ? "Bring back" : "Connect"));

/** What went wrong with the last try. */
function wrongOf(n: ConnectNeed): string | null {
  if (n.state === "offline") return `Couldn't reach ${n.title}.`;
  if (n.state !== "wrong") return n.notice ?? null;
  if (n.problem) return `This key can't read ${n.title}'s account. Give it the access it needs, or paste another.`;
  return n.fields.filter((f) => !f.optional).length > 1 ? `${n.title} didn't accept these.` : `${n.title} didn't accept this key.`;
}

const sentTo = (n: ConnectNeed, hosts: string[]): VNode | null => (hosts.length ? h("span", null, `Your key is sent only to ${both(hosts)}${n.keptIn ? `, and kept in ${n.keptIn}` : ""}.`) : null);

export function connectView(s: CardState, a: Ask, n: ConnectNeed, who: string, admin: string, face: VNode): VNode {
  const button = (cls: string, act: string, data: Record<string, string>, text: string): VNode =>
    h("button", { cls, act, data: { id: a.id, ...data }, attrs: { type: "button", ...(n.trying ? { disabled: "true" } : {}) } }, text);
  const no = button("undo", "answer", { answer: "no" }, "No");
  const yes = (text: string): VNode => button("do", "answer", { answer: "yes" }, n.trying ? "Checking the key" : text);
  const card = (...body: (VNode | null)[]): VNode => h("div", { cls: "askc", data: { ask: a.id } }, face, h("div", { cls: "qbody cn" }, h("b", null, `Connect ${n.title}`), n.reason ? h("span", null, n.reason) : null, body));
  if (n.state === "admin") return card(h("span", null, "Only admins can connect services in this Space."), h("div", { cls: "prb" }, yes(admin ? `Ask ${admin}` : "Ask an admin"), no));
  if (n.state === "asked" || !n.mine) return card(h("span", null, `Asked ${admin || "an admin"}. This finishes when they connect it.`), n.own ? h("div", { cls: "prb" }, no) : null);
  const bad = n.trying ? null : wrongOf(n);
  const alert = bad ? h("span", { cls: "rm-bad", attrs: { role: "alert" } }, bad) : null;
  if (withSaved(s, a, n))
    return card(alert, h("span", null, `${who} will use the ${n.title} key you saved${n.saved ? ` in ${n.saved}` : ""}.`), sentTo({ ...n, keptIn: "" }, n.hosts), h("div", { cls: "prb" }, yes("Connect"), button("undo", "qpick", { key: OTHER }, "Use a different key"), no));
  const option = optionOf(s, a, n);
  const box = (f: ConnectNeed["fields"][number]): VNode => {
    const label = f.label + (f.optional ? " (optional)" : "");
    return h("input", { cls: "qown", data: { secret: slotOf(a.task ?? "", f.name), ask: a.id }, attrs: { type: "password", id: `rm-key-${a.task ?? ""}-${f.name}`, autocomplete: "new-password", placeholder: label, "aria-label": label } });
  };
  // the page of an app that is not on Vyre's list was written by whoever added it: no link to it beside a box for a key
  const site = n.addedBy ? null : safeHref(n.site ?? "");
  return card(
    n.choice
      ? h("div", { cls: "qopts", attrs: { role: "group", "aria-label": n.choice.label } }, h("span", null, n.choice.label), n.choice.options.map((o) => h("button", { cls: "qopt" + (o === option ? " on" : ""), act: "qpick", data: { id: a.id, key: CHOICE + o.value }, attrs: { type: "button", "aria-pressed": String(o === option) } }, o.label)))
      : null,
    n.addedBy ? h("span", null, `${n.addedBy} added this app. It isn't on Vyre's list.`) : null,
    ...n.fields.map(box),
    alert,
    sentTo(n, option?.hosts ?? n.hosts),
    n.untested ? h("span", null, "Not tried yet. The first call may need a fix.") : null,
    site ? h("a", { attrs: { href: site, target: "_blank", rel: "noopener noreferrer nofollow" } }, "Where to find it") : null,
    h("div", { cls: "prb" }, yes(n.state === "offline" ? "Retry" : "Connect"), no),
  );
}
