// The requests a chat is parked on: the words of each card, and whether it still asks. The message keeps its waiting mark after the request is decided, so only the request says it is over.
import { createCommands } from "./command.ts";
import { changes, versionOf } from "./mail-edit.ts";
import { wordsOf } from "../../../../lib/clean-mail.ts";
import { createPlanHolds, holdOf, withAway } from "./away.ts";
import { markChanged } from "./changed.ts";
import { loadHold, yoursOf } from "./hold.ts";
import type { HoldView, HoldWords } from "./hold.ts";
import type { RawHold, ThreadView } from "./queries.ts";
import type { Message } from "./queries.ts";
import type { CardState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createAccess } from "./access.ts";
import { createConnects } from "./connect.ts";
import { createNeeds } from "./needs.ts";
import { createSignins } from "./signin.ts";
import { createTalkKeys } from "./talk-key.ts";
import { createInstalls } from "./install.ts";
import { createChrome } from "./chrome-card.ts";
import { folderAsk, pressFolder } from "./folder.ts";

export interface Asks {
  read(v: Pick<ThreadView, "messages"> | null): void;
  /** Allow or Deny. The words to show when nothing was sent, null when it was; a refusal is thrown after the card is read again. */
  /** "Send by itself" or "Keep asking", on the offer made after a yes */
  offered(task: string, keep: boolean): Promise<void>;
  answer(thread: string, ask: Extract<Message, { k: "ask" }>, yes: boolean | "always"): Promise<string | null>;
  /** A press on a choice of a question (`key`), or on its Answer button. Returns like `answer`. */
  question(thread: string, ask: Extract<Message, { k: "ask" }>, key?: string): Promise<string | null>;
  /** The cross on a card: it is set aside unanswered. */
  putAway(thread: string, ask: Extract<Message, { k: "ask" }>): Promise<string | null>;
  /** Shows a card that was set aside again. */
  bringBack(ask: Extract<Message, { k: "ask" }>): Promise<string | null>;
  /** Words from the message box: an answer of one's own, or what to change in a plan. Returns like `answer`. */
  say(thread: string, ask: Extract<Message, { k: "ask" }>, text: string): Promise<string | null>;
  /** Opens the place to sign in for a sign-in card; `ended` runs once Done went through. */
  signin(thread: string, ask: Extract<Message, { k: "ask" }>, ended: () => void): void;
  /** Opens the live browser a line shows. */
  watch(thread: string, agentId: string): void;
  /** Which card the mouse is on. A card that ended under it leaves once it has moved away. */
  point(ask: string | undefined): void;
  stop(): void;
}

export function createAsks(ctx: SurfaceCtx, state: CardState, agentName: (id: string) => string, repaint: () => void, alive: () => boolean): Asks {
  const following = new Map<string, () => void>();
  /** the request each card was drawn from */
  const drawn = new Map<string, RawHold>();
  const load = new Map<string, () => Promise<void>>();
  const latest = new Map<string, number>();
  const busy = new Set<string>();
  /** requests whose words the person is changing themselves: nothing to tell them */
  const editing = new Set<string>();
  /** what a changed card said before, for as long as it waits */
  const marks = new Map<string, { before: HoldView; count: number }>();
  /** the card under the mouse, and the card each request is shown on */
  let pointed: string | undefined;
  const cardOfTask = new Map<string, string>();
  /** The request is over and nobody had to answer it: one quiet line with why. Under the mouse the card stays, dead, so nothing else moves under a press. */
  const gone = (task: string, m: Extract<Message, { k: "ask" }>, why: string): HoldView => {
    const shown = state.holds[task];
    if (shown && !shown.closed && (pointed === m.id || (!!shown.group && pointed === "grp:" + shown.group))) {
      const dead: HoldView = { ...shown, gone: why };
      delete dead.mine;
      return dead;
    }
    return { ...notHere(m), result: why };
  };
  const plans = createPlanHolds(ctx, state, repaint, alive);
  const commands = createCommands(ctx, state, repaint, alive);
  const installs = createInstalls(ctx, state, repaint, alive);
  const chrome = createChrome(ctx, state, repaint);
  if (ctx.folders) state.folders = { computer: ctx.folders.computer };
  const needs = createNeeds(ctx, state, agentName, repaint, alive);
  const connects = createConnects(ctx, state, (id) => state.people.get(id)?.name ?? "somebody", repaint, alive);
  const access = createAccess(ctx, state, repaint, alive);
  const signins = createSignins(ctx, state, repaint, alive);
  const voices = createTalkKeys(ctx, state, repaint, alive);
  /** One press at a time for a card: a second one while the first is away does nothing. */
  const once = async (id: string, run: () => Promise<string | null>): Promise<string | null> => {
    if (busy.has(id)) return null;
    busy.add(id);
    try {
      return await run();
    } finally {
      busy.delete(id);
    }
  };
  /** Reads the request again. False when the card no longer says what it says: it is drawn anew. */
  const same = async (task: string): Promise<boolean> => {
    const now = (await ctx.data.get("room.hold", { task }).catch(() => null)) as RawHold | null;
    if (!now || !changed(drawn.get(task), now)) return true;
    delete state.unfolded?.[task];
    await load.get(task)?.();
    return false;
  };
  /** Draws the request again, and says whether it is over. */
  const over = async (task: string): Promise<boolean> => {
    await load.get(task)?.();
    return state.holds[task]?.closed === true;
  };
  /** Sets a request aside, or brings it back, and draws the card from what the server then says. */
  const snooze = (ask: Extract<Message, { k: "ask" }>, until: boolean): Promise<string | null> => {
    const id = holdOf(ask);
    const hold = id ? state.holds[id] : undefined;
    if (!id || !hold?.mine) return Promise.resolve(null);
    return once(ask.id, async () => {
      await ctx.data.act(until ? "room.hold.put_away" : "room.hold.bring_back", { task: hold.asked ?? id });
      const own = ask.need ? needs : ask.connect ? connects : ask.access ? access : null;
      await (own ? own.load(ask) : (load.get(id) ?? plans.load(id))?.());
      return null;
    });
  };
  return {
    read(v) {
      for (const m of v?.messages ?? []) {
        if (m.k === "ask" || m.k === "line") signins.read(m);
        if (m.k === "ask") commands.read(m);
        const opened = m.k === "ask" && !m.answered ? (m.plan?.task ?? m.q?.task) : undefined;
        if (m.k === "ask" && opened) plans.follow(m, opened);
        if (m.k === "ask" && m.install) installs.read(m);
        if (m.k === "ask" && m.chrome) chrome.read(m);
        if (m.k !== "ask" || !m.task || m.install || m.chrome || following.has(m.task)) continue;
        if (m.need || m.connect || m.access || m.voice) {
          (m.need ? needs : m.connect ? connects : m.voice ? voices : access).read(m);
          continue;
        }
        const task = m.task;
        cardOfTask.set(task, m.id);
        state.checking[task] = true;
        const words: HoldWords = { agent: agentName(m.by), nameOf: (id) => state.people.get(id)?.name, yours: yoursOf(() => ctx.now()), now: () => ctx.now() };
        load.set(task, () => {
          const turn = (latest.get(task) ?? 0) + 1;
          latest.set(task, turn);
          return loadHold(ctx.data, task, words, (hv, raw) => {
            if (!alive() || latest.get(task) !== turn) return;
            const differs = !editing.has(task) && changed(drawn.get(task), raw);
            drawn.set(task, raw);
            const why = notNeeded(raw);
            if (why) {
              state.holds[task] = gone(task, m, why);
              delete state.checking[task];
              return repaint();
            }
            const said = !m.turnOn ? hv : raw.assigned === state.me ? { ...hv, question: raw.title, what: turnOnWords(raw), ...resultOf(m, raw) } : notHere(m);
            const was = state.holds[task];
            const now = was?.closed && was.again !== "away" ? { ...said, closed: true } : withAway(said, raw, m, state.me, ctx.now());
            if (differs && was && !was.closed) {
              marks.set(task, { before: was, count: (was.changed ?? 0) + 1 });
            }
            // every read of the same words is held against what stood before the last change
            const mark = now.closed ? undefined : marks.get(task);
            // a file edit's lines are read after the request itself: until then there is nothing to compare them with
            const before = mark && { ...mark.before };
            if (before && now.needsFile && !now.diff) delete before.diff;
            state.holds[task] = mark && before ? { ...markChanged(before, now), changed: mark.count } : now;
            delete state.checking[task];
            repaint();
          }).then((got) => {
            if (got !== "not yours" || !alive() || latest.get(task) !== turn) return;
            // closed here: there is nothing for this person to answer
            state.holds[task] = notHere(m);
            delete state.checking[task];
            repaint();
          });
        });
        // decided here or on another screen, or changed while the card waits
        following.set(task, ctx.data.watch("room.hold", { task }, (raw) => {
          const next = raw as RawHold | null;
          if (!alive() || !next) return;
          const shown = state.holds[task];
          const why = notNeeded(next);
          if (why) {
            if (shown?.closed && shown.again !== "away") return;
            state.holds[task] = gone(task, m, why);
            repaint();
          } else if (next.closed) {
            const away = shown?.again === "away";
            if (shown?.closed && !away) return;
            state.holds[task] = m.turnOn && next.assigned !== state.me ? notHere(m) : { ...(away ? notHere(m) : (shown ?? notHere(m))), closed: true, ...resultOf(m, next) };
            repaint();
          } else if (changed(drawn.get(task), next) || drawn.get(task)?.snoozedUntil !== next.snoozedUntil) {
            // new words are read from the start: a long text is opened again before Allow
            delete state.unfolded?.[task];
            void load.get(task)?.();
          } else if (shown && drawn.get(task)?.urgent !== next.urgent) {
            // only how pressing it is: the same words, so nothing has to be read again
            const { urgent: _, ...rest } = shown;
            state.holds[task] = next.urgent ? { ...rest, urgent: true } : rest;
            drawn.set(task, next);
            repaint();
          }
        }));
        void load.get(task)?.().finally(() => {
          // a read that failed leaves the plain card: it still asks
          if (!alive() || !state.checking[task]) return;
          delete state.checking[task];
          repaint();
        });
      }
    },
    signin: (thread, ask, ended) => signins.open(thread, ask, ended),
    watch: (thread, agentId) => signins.watch(thread, agentId),
    async question(thread, ask, key) {
      const { id, q } = ask;
      if (ask.voice) return once(id, () => voices.give(ask));
      if (ask.need || ask.connect) return once(id, () => (ask.need ? needs : connects).pick(ask, key));
      if (!q || busy.has(id)) return null;
      if (q.command) return commands.press(ask.in ?? thread, ask, key);
      if (ctx.folders && key !== undefined && folderAsk(q)) return once(id, async () => (await pressFolder(ctx, ask.in ?? thread, ask, key), null));
      if (key !== undefined && q.mode === "multi") {
        const now = state.picked?.[id] ?? [];
        (state.picked ??= {})[id] = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
        repaint();
        return null;
      }
      const text = key === undefined ? (state.typed?.[id] ?? "").trim() : "";
      const keys = key !== undefined ? [key] : q.mode === "multi" ? (state.picked?.[id] ?? []) : [];
      if (!keys.length && !text) return "Pick an answer or write one.";
      busy.add(id);
      try {
        await ctx.data.act("room.answer.question", { thread: ask.in ?? thread, block: q.block, keys, ...(text ? { text } : {}) });
        return null;
      } finally {
        busy.delete(id);
      }
    },
    async putAway(thread, ask) {
      const q = ask.q;
      if (!q || q.task) return snooze(ask, true);
      return once(ask.id, async () => (await ctx.data.act("room.question.put_away", { thread: ask.in ?? thread, block: q.block }), null));
    },
    bringBack: (ask) => snooze(ask, false),
    async say(thread, ask, text) {
      if (!ask.plan) {
        (state.typed ??= {})[ask.id] = text;
        return this.question(thread, ask);
      }
      const plan = ask.plan.id;
      return once(ask.id, async () => (await ctx.data.act("room.plan.reject", { thread: ask.in ?? thread, plan, note: text }), null));
    },
    async answer(thread, ask, yes) {
      const { id, task } = ask;
      if (ask.voice) return once(id, () => voices.give(ask));
      if (ask.install) return once(id, () => installs.press(ask, yes !== false));
      if (ask.chrome) return once(id, () => chrome.press(thread, ask, yes !== false));
      if (ask.need || ask.connect || ask.access) return once(id, () => (ask.need ? needs : ask.connect ? connects : access).answer(ask, yes !== false));
      // too late: nothing is sent, and it says why
      const late = task ? state.holds[task]?.gone : undefined;
      if (late) return late;
      // one answer at a time: a second press while the first is away does nothing
      if (busy.has(id)) return null;
      busy.add(id);
      try {
        if (ask.plan) {
          await ctx.data.act(yes ? "room.plan.approve" : "room.plan.reject", { thread: ask.in ?? thread, plan: ask.plan.id });
          return null;
        }
        // a yes is for words the person could read: a card whose first read failed is read now, and asks again
        if (yes && task && !drawn.has(task)) {
          await load.get(task)?.();
          if (state.holds[task]?.closed) return null;
          return drawn.has(task) ? "Read what it asks, then answer." : UNREAD;
        }
        // the tools question has no digest the server could check, so it must be readable at the press too
        if (yes && task && ask.turnOn) {
          const now = (await ctx.data.get("room.hold", { task }).catch(() => null)) as RawHold | null;
          if (!now) return UNREAD;
          if (now.closed) return await over(task), null;
        }
        // Allow goes only for the words on the card: a request that changed since is drawn anew and waits to be read
        if (yes && task && !(await same(task))) return "This changed. Read it again, then allow it.";
        if (ask.turnOn) {
          if (!yes || !task) return null;
          try {
            await ctx.data.act("room.turnon", { task });
          } catch (e) {
            // answered elsewhere while this press was away: the card says so, not the refusal
            if (!(await over(task))) throw e;
          }
          return null;
        }
        // what the person changed in the card is saved first, and the yes is for the words the server then holds
        const held = yes && task ? state.holds[task]?.mail : undefined;
        const edited = held && task ? changes(held, state.edits?.[task]) : null;
        if (held && task && edited) {
          // the change is the person's own: the card says nothing about it
          editing.add(task);
          let now: RawHold | null;
          try {
            await ctx.data.act("room.hold.edit", { task, holdId: held.holdId, body: wordsOf(edited.html ?? held.html), ...edited });
            now = (await ctx.data.get("room.hold", { task }).catch(() => null)) as RawHold | null;
            await load.get(task)?.();
          } finally {
            editing.delete(task);
          }
          const saved = state.holds[task]?.mail;
          if (!now || !saved || changes(saved, { ...held, ...edited, of: versionOf(saved) })) return "Your changes are saved. Read it again, then send it.";
          drawn.set(task, now);
          delete state.edits?.[task];
        }
        const digest = yes && task ? drawn.get(task)?.digest : undefined;
        // the rule is the one the card offered when it was pressed
        const rule = yes === "always" && task ? state.holds[task]?.always?.rule : undefined;
        try {
          const out = (await ctx.data.act("room.answer", { thread, ask: id, answer: yes ? "yes" : "no", ...(digest ? { digest } : {}) })) as { invited?: { link: string; email: string } } | undefined;
          if (task && out?.invited) (state.links ??= {})[task] = { ...out.invited, thread };
        } catch (e) {
          if (task) await same(task);
          // the card drawn again may already say this: never the same sentence twice
          if (task && e instanceof Error && state.holds[task]?.note === e.message) return null;
          throw e;
        }
        // the yes first: a refused one must leave no rule behind
        if (rule) {
          try {
            await ctx.data.act("room.allow.set", { thread: ask.in ?? thread, agent: ask.by, act: rule.act, target: rule.target, ...(rule.sender ? { sender: rule.sender } : {}), ...(rule.here ? { here: true } : {}) });
          } catch {
            return "Allowed this time. The rule could not be saved, so it will ask again.";
          }
        }
        // the card leaves with the yes: what the server offers after it stands by itself
        if (yes === true && task && !rule) {
          const now = (await ctx.data.get("room.hold", { task }).catch(() => null)) as RawHold | null;
          if (now?.offer) (state.sendOffers ??= {})[task] = { ...now.offer, thread, who: agentName(ask.by) };
        }
        return null;
      } finally {
        busy.delete(id);
      }
    },
    async offered(task, keep) {
      const o = state.sendOffers?.[task];
      if (!o || o.said || busy.has(task)) return;
      busy.add(task);
      try {
        await ctx.data.act("room.offer.answer", { thread: o.thread, agent: o.agentId, act: o.act, target: o.target, ...(o.sender ? { sender: o.sender } : {}), ...(keep ? { keep: true } : {}) });
        o.said = keep ? `It keeps asking before it sends to ${o.target}.` : `${o.who} now sends to ${o.target} without asking, in this chat.`;
      } finally {
        busy.delete(task);
      }
    },
    point(ask) {
      if (ask === pointed) return;
      pointed = ask;
      let left = false;
      for (const [task, id] of cardOfTask) {
        const v = state.holds[task];
        if (!v?.gone || id === ask || (!!v.group && ask === "grp:" + v.group)) continue;
        state.holds[task] = { question: v.question, what: "", to: [], rows: [], closed: true, result: v.gone };
        left = true;
      }
      if (left) repaint();
    },
    stop() {
      for (const u of following.values()) u();
      following.clear();
      plans.stop();
      needs.stop();
      connects.stop();
      access.stop();
      signins.stop();
      voices.stop();
    },
  };
}


const UNREAD = "This could not be read. Try again in a moment.";

/** What the tools question says, without its last line about the Done button of another screen. */
const turnOnWords = (raw: RawHold): string => (raw.summary ?? "").replace(/(^|\n)Pressing Done[^\n]*$/, "");

/** There is nothing here for this person to answer: no card, no result, and nothing of what was asked. */
const notHere = (m: Extract<Message, { k: "ask" }>): HoldView => ({ question: m.question, what: "", to: [], rows: [], closed: true });

/** The line that stays once the tools question is answered. */
const resultOf = (m: Extract<Message, { k: "ask" }>, raw: RawHold): { result?: string } => (m.turnOn && raw.closed ? { result: raw.done ? "Tools turned on" : "Tools left off" } : {});

/** Why nobody has to answer any more, as the one line that stays. */
const notNeeded = (raw: RawHold): string | null => {
  if (raw.ended !== "not_needed") return null;
  const why = (raw.endedWhy ?? "nobody answered in time").replace(/^Dropped: /, "").replace(/\.$/, "");
  return /^Not /.test(why) ? why : "Not needed: " + why;
};

/** Whether the request says something else than what was drawn. */
const changed = (was: RawHold | undefined, now: RawHold): boolean => !!was && !now.closed && JSON.stringify([was.title, was.summary, was.blocks, was.digest]) !== JSON.stringify([now.title, now.summary, now.blocks, now.digest]);
