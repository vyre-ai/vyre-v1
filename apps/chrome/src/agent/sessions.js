// @ts-check
// Who is driving which tab, for how long, and what is waiting for a person. One entry per driven tab: the agent's named frame is on the tab while the entry exists,
// the debugger is attached while it exists, and it goes (frame off, debugger detached, buffers dropped) when the agent is idle, is stopped, or the tab closes.
// A held item is a send, post or payment the agent reached but did not press: it waits here under an id until the person approves it through the Gate and chrome_send names it.

import { createTabList } from "./tablist.js";
import { overlayCursor, overlayHide, overlayShow } from "./overlay.js";
import { HELD_TTL_MS, IDLE_MS, OVERLAY_PORT, fail } from "./protocol.js";

/** After the last act of an agent in a tab, a real event is still its own for this long (events arrive a little after the command). */
const TOUCH_GRACE_MS = 600;
/** A real event the page reports is the agent's own only if it matches input the agent sent in the last second (same kind, same place or key), and each sent input is matched once. */
const OWN_INPUT_MS = 1000;

export const BEACON = "●";
/** Chrome's tab group colours, without grey (grey reads as "no agent"). */
export const GROUP_COLORS = Object.freeze(["blue", "purple", "cyan", "green", "orange", "pink", "yellow", "red"]);
/** Chrome's own tab group colours, so the frame matches the group. */
export const GROUP_HEX = Object.freeze({
  blue: "#1a73e8",
  purple: "#9334e6",
  cyan: "#12b5cb",
  green: "#188038",
  orange: "#fa7b17",
  pink: "#d01884",
  yellow: "#f9ab00",
  red: "#d93025",
});
/** The same agent always gets the same colour. @param {string} agentId */
export function groupColor(agentId) {
  let h = 7;
  for (const c of String(agentId)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return GROUP_COLORS[h % GROUP_COLORS.length];
}
/** @param {string} name */
export const groupTitle = (name) => `Vyre · ${String(name).slice(0, 24)}`;
const BEACON_COLOR = "#4f46e5";

/** @param {string} prefix */
function randomId(prefix) {
  const bytes = new Uint8Array(9);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** How strong a pause is: the agent's own stop gives way to a person's Stop or Esc, and those give way to a take-over, never the other way. */
const PAUSE_RANK = Object.freeze({ tool: 1, person: 2, esc: 2, takeover: 3 });

/**
 * @typedef {{ id: string, name: string }} AgentRef
 * @typedef {{ agent: AgentRef, space: string, since: number, timer: any, goal: string }} Driver
 * @typedef {{ to?: string, from?: string, subject?: string, message?: string, site?: string }} Card
 * @typedef {{ id: string, agentId: string, name?: string, space: string, tabId: number, kind: string, why: string, summary: string, card?: Card, selector: import("./selector.js").Selector | null, action: { type: "click", button: "left" | "right" | "middle", double: boolean } | { type: "press", key: string } | { type: "replay", tool: string, input: Record<string, any> } | { type: "request", tabId: number }, onDrop?: () => void, expires: number }} Held
 * @param {{
 *   ext: { scripting: { executeScript(o: any): Promise<any> }, tabs?: any, tabGroups?: any, action?: { setBadgeText(o: any): any, setBadgeBackgroundColor(o: any): any, setTitle?(o: any): any } },
 *   cdp: { detach(tabId: number): Promise<void> },
 *   traffic: { forget(tabId: number): void },
 *   emit: (event: Record<string, any>) => void,
 *   now?: () => number, setTimer?: (f: () => void, ms: number) => any, clearTimer?: (t: any) => void, idleMs?: number,
 *   grouping?: () => boolean,
 *   keep?: ReturnType<typeof import("./pausekeep.js").createPauseKeep>,
 *   list?: ReturnType<typeof createTabList>,
 * }} deps
 */
export function createSessions({
  ext,
  cdp,
  traffic,
  emit,
  now = Date.now,
  setTimer = (f, ms) => setTimeout(f, ms),
  clearTimer = (t) => clearTimeout(t),
  idleMs = IDLE_MS,
  grouping = () => true,
  keep,
  list = createTabList({ now }),
}) {
  /** @type {Map<number, Driver>} */
  const drivers = new Map();
  const { owned, borrowed, current } = list;
  /** @type {Map<string, Set<number>>} the person's tabs the agent's last find returned */
  const offered = new Map();
  /** @type {Map<string, Held>} */
  const held = new Map();
  /** The one place a held item leaves: the panel withdraws its card (why: the tab went, it ran out, the person answered, or it was dropped). @param {string} id @param {string} why */
  const forget = (id, why) => {
    if (held.delete(id)) emit({ event: "held_gone", id, why });
  };
  /** @type {Map<string, { by: "person" | "esc" | "tool" | "takeover", at: number }>} agents the person (or the agent itself) stopped or whose tab the person took over, until chrome_resume */
  const paused = new Map();
  /** @type {Map<number, Map<string, import("./selector.js").Selector>>} refs the agent last read, by tab */
  const refs = new Map();
  /** @type {Map<string, { total: number, done: number, steps: string[] }>} how far each agent is in the plan it gave */
  const plans = new Map();
  /** @type {Map<number, AgentRef>} tabs that wear a Take over or Stopped bar, and whose agent it is */
  const shown = new Map();
  /** @type {Map<number, { n: number, last: number }>} tabs an agent is acting in right now (a tool call in flight), and when its last act ended */
  const acts = new Map();
  /** Agents whose tab the person touched while a call was running: they pause before their next step. @type {Set<string>} */
  const pausing = new Set();
  /** Told when the person (not the agent) touches a tab an agent drives: the request hold lets what follows go (reqhold.js). @type {(tabId: number) => void} */
  let onPerson = () => undefined;
  /** What the agent sent to each tab in the last moments: its kind (pointer, wheel, key) and, for a pointer, where. @type {Map<number, Array<{ at: number, kind: string, x: number, y: number, code: string }>>} */
  const ownAt = new Map();
  /**
   * Is this report from the page the agent's own input, sent a moment ago? Same kind and place or key; a match uses up the entry it matched.
   * @param {number} tabId @param {{ kind?: string, x?: number, y?: number, code?: string } | undefined} info
   */
  function matchOwn(tabId, info) {
    const t = now();
    const kind = info?.kind === "key" || info?.kind === "wheel" ? info.kind : "pointer";
    const sent = (ownAt.get(tabId) ?? []).filter((o) => t - o.at < OWN_INPUT_MS);
    const at = sent.findIndex(
      (o) =>
        o.kind === kind &&
        (kind === "wheel" ||
          (kind === "key"
            ? o.code === String(info?.code ?? "")
            : Math.abs(o.x - Number(info?.x)) <= 3 && Math.abs(o.y - Number(info?.y)) <= 3)),
    );
    if (at >= 0) sent.splice(at, 1);
    ownAt.set(tabId, sent);
    return at >= 0;
  }
  /** @type {Map<string, string>} what each agent said it is doing (chrome_plan) */
  const goals = new Map();

  /** Tabs being put into their agent's group right now: Chrome's group-changed event for these is our own doing, not the person's. @type {Set<number>} */
  const grouping_ = new Set();
  const groupIds = list.groups;

  /** @param {() => Promise<any>} f */
  const quiet = async (f) => {
    try {
      await f();
    } catch {
      /* a restricted or closed tab: nothing to draw on */
    }
  };

  /** Is something an agent reached waiting for the person on this tab? @param {number} tabId */
  const waitingOn = (tabId) => {
    for (const h of held.values()) if (h.tabId === tabId && h.expires >= now()) return true;
    return false;
  };

  /** Put a tab in its agent's group, "Vyre · <agent>", made on first use and found again by id. The group is the person's view of which tabs an agent has. @param {AgentRef} agent @param {number} tabId */
  async function group(agent, tabId) {
    grouping_.add(tabId);
    try {
      await groupInner(agent, tabId);
    } finally {
      grouping_.delete(tabId);
    }
  }
  /** @param {AgentRef} agent @param {number} tabId */
  async function groupInner(agent, tabId) {
    if (!grouping() || !ext.tabs || typeof ext.tabs.group !== "function" || !ext.tabGroups) return;
    await quiet(async () => {
      let gid = groupIds.get(agent.id);
      if (gid !== undefined) {
        try {
          const t = await ext.tabs.get(tabId);
          if (t && t.groupId === gid) return;
        } catch {
          return;
        }
      }
      /** @type {number} */
      let made;
      try {
        made = await ext.tabs.group(gid !== undefined ? { tabIds: [tabId], groupId: gid } : { tabIds: [tabId] });
      } catch {
        if (gid === undefined) return;
        groupIds.delete(agent.id);
        made = await ext.tabs.group({ tabIds: [tabId] });
        gid = undefined;
      }
      if (gid === undefined || gid !== made) {
        groupIds.set(agent.id, made);
        void list.save();
        await ext.tabGroups.update(made, {
          title: groupTitle(agent.name),
          color: groupColor(agent.id),
          collapsed: false,
        });
      }
    });
  }

  /** @param {string} agentId */
  const goalText = (agentId) => {
    if (pausing.has(agentId)) return "Pausing after this step";
    const g = goals.get(agentId) ?? "";
    const p = plans.get(agentId);
    return g && p && p.total > 0 ? `${g} · ${p.done} of ${p.total}` : g;
  };

  /** @param {number} tabId @param {AgentRef} agent @param {boolean | "takeover" | "stopped"} [mode] true: Esc paused */
  async function draw(tabId, agent, mode = false) {
    const isPaused = mode === true;
    const state = mode === "takeover" || mode === "stopped" ? mode : undefined;
    if (state) shown.set(tabId, agent);
    else shown.delete(tabId);
    await quiet(() =>
      ext.scripting.executeScript({
        target: { tabId },
        func: overlayShow,
        args: [
          {
            name: agent.name,
            agent: agent.id,
            goal: goalText(agent.id),
            paused: isPaused,
            ...(state ? { state } : {}),
            waiting: !isPaused && waitingOn(tabId),
            color: GROUP_HEX[/** @type {keyof typeof GROUP_HEX} */ (groupColor(agent.id))],
            port: OVERLAY_PORT,
          },
        ],
      }),
    );
    if (ext.action) {
      const a = ext.action;
      await quiet(async () => {
        await a.setBadgeText({ tabId, text: BEACON });
        await a.setBadgeBackgroundColor({ tabId, color: BEACON_COLOR });
        if (a.setTitle) await a.setTitle({ tabId, title: `Vyre: ${agent.name} is using this tab` });
      });
    }
  }

  let loaded = !keep;
  /** The record on disk was read and cannot be understood: a live pause may replace it. */
  let overwritable = false;
  /** Write the pauses and the bars that show them where the next worker finds them (pausekeep.js). */
  function persist() {
    // nothing is written until the saved pauses have been read back: a write made from a partial picture would erase the rest
    if (!keep || !(loaded || overwritable)) return Promise.resolve();
    return keep.save({
      pauses: [...paused].map(([agent, p]) => ({ agent, by: p.by, at: p.at })),
      bars: [...shown].map(([tab, a]) => ({ tab, id: a.id, name: a.name })),
    });
  }

  /** @param {number} tabId */
  async function undraw(tabId) {
    shown.delete(tabId);
    await quiet(() => ext.scripting.executeScript({ target: { tabId }, func: overlayHide, args: [] }));
    if (ext.action) {
      const a = ext.action;
      await quiet(async () => {
        await a.setBadgeText({ tabId, text: "" });
        if (a.setTitle) await a.setTitle({ tabId, title: "Vyre" });
      });
    }
  }

  /** @param {number} tabId */
  function arm(tabId) {
    const d = drivers.get(tabId);
    if (!d) return;
    clearTimer(d.timer);
    d.timer = setTimer(() => {
      // never while a call is working in the tab, nor while something there waits for the person's yes (letting go would drop the card)
      if ((acts.get(tabId)?.n ?? 0) > 0 || waitingOn(tabId)) arm(tabId);
      else void release(tabId, "idle");
    }, idleMs);
  }

  /** Stop driving a tab: frame off, debugger detached, buffers dropped. @param {number} tabId @param {string} why */
  async function release(tabId, why) {
    const d = drivers.get(tabId);
    if (!d) return;
    clearTimer(d.timer);
    drivers.delete(tabId);
    ownAt.delete(tabId);
    refs.delete(tabId);
    acts.delete(tabId);
    // a touch that queued a pause belongs to the task it happened in: when the agent lets go of the tab, it does not carry over to the next task
    pausing.delete(d.agent.id);
    for (const [id, h] of held) if (h.tabId === tabId) forget(id, "tab");
    await undraw(tabId);
    // The person's own tab goes back out of the agent's group when the agent lets go of it.
    if (borrowed.get(d.agent.id)?.has(tabId) && ext.tabs && typeof ext.tabs.ungroup === "function")
      await quiet(() => ext.tabs.ungroup([tabId]));
    await cdp.detach(tabId);
    traffic.forget(tabId);
    emit({ event: "driving", on: false, agent: d.agent.id, tab: tabId, why });
  }

  return {
    /** Start (or keep) driving a tab as this agent: frame, beacon, idle timer. @param {{ agent: AgentRef, space: string }} call @param {number} tabId */
    async begin(call, tabId) {
      const d = drivers.get(tabId);
      if (d && d.agent.id !== call.agent.id) fail("busy");
      if (!d) {
        pausing.delete(call.agent.id);
        drivers.set(tabId, { agent: call.agent, space: call.space, since: now(), timer: null, goal: "" });
        /** @type {string} */
        let site = "";
        try {
          site = new URL(String((await ext.tabs.get(tabId)).url ?? "")).hostname.replace(/^www\./, "");
        } catch {
          /* no address to name */
        }
        emit({
          event: "driving",
          on: true,
          agent: call.agent.id,
          name: call.agent.name,
          tab: tabId,
          space: call.space,
          ...(site ? { site } : {}),
        });
        await draw(tabId, call.agent);
      }
      await group(call.agent, tabId);
      arm(tabId);
    },
    /** A person's Stop or Take over from a bar whose agent no longer drives the tab: pause that agent and draw the bar in the pause's state. @param {number} tabId @param {AgentRef} agent @param {"person" | "takeover"} by */
    async pauseBar(tabId, agent, by) {
      await this.pause(agent.id, by);
      // pause() drew the bar only for a tab the agent drives; this one it let go of, so the bar says the person has it
      if (!drivers.has(tabId)) {
        const held = paused.get(agent.id)?.by ?? by; // a take-over already held stays a take-over
        await draw(tabId, agent, held === "takeover" ? "takeover" : "stopped");
      }
    },
    /** The agent is done with an act in this tab. @param {number} tabId */
    touch(tabId) {
      arm(tabId);
      list.use(tabId);
    },
    /** The agent opened this tab itself. @param {string} agentId @param {number} tabId */
    opened: (agentId, tabId) => list.open(agentId, tabId),
    /** Is the agent at work here, or is something here waiting for the person? Then nothing closes it. @param {number} tabId */
    busy: (tabId) => drivers.has(tabId) || shown.has(tabId) || waitingOn(tabId),
    /** Which of those keeps it. @param {number} tabId */
    why: (tabId) => (drivers.has(tabId) ? "busy" : shown.has(tabId) || waitingOn(tabId) ? "held" : null),
    /** A press on one of the bar's buttons, at this place: was it the agent's own click (a person's hand is not)? A match uses up the agent's input. @param {number} tabId @param {number} x @param {number} y */
    ownPress: (tabId, x, y) => matchOwn(tabId, { kind: "pointer", x, y }),
    /** A keyboard click on one of the bar's buttons: did the agent send Enter or Space a moment ago? A match uses up that key. @param {number} tabId */
    ownKeyPress: (tabId) =>
      matchOwn(tabId, { kind: "key", code: "Enter" }) || matchOwn(tabId, { kind: "key", code: "Space" }),
    /** The agent sent input to this tab just now (or is about to): the page will report it as a real event. @param {number} tabId @param {string} method @param {any} params */
    ownInput(tabId, method, params) {
      if (method !== "Input.dispatchMouseEvent" && method !== "Input.dispatchKeyEvent") return;
      let kind = "";
      // only what the page reports as a real event: a press (not a move or a release), a wheel, a key going down; Input.insertText reports no key at all
      if (method === "Input.dispatchMouseEvent")
        kind = params?.type === "mousePressed" ? "pointer" : params?.type === "mouseWheel" ? "wheel" : "";
      else kind = params?.type === "keyDown" || params?.type === "rawKeyDown" ? "key" : "";
      if (!kind) return;
      const t = now();
      const list = (ownAt.get(tabId) ?? []).filter((o) => t - o.at < OWN_INPUT_MS);
      list.push({
        at: t,
        kind,
        x: Number(params?.x ?? 0),
        y: Number(params?.y ?? 0),
        code: String(params?.code ?? ""),
      });
      ownAt.set(tabId, list.slice(-40));
    },
    /** The page loaded again (a navigation, a reload): the frame went with the old document, so draw it again. @param {number} tabId */
    async redraw(tabId) {
      const d = drivers.get(tabId);
      if (d) await draw(tabId, d.agent);
    },
    release,
    group,
    /** Before an agent's next step: did the person touch the tab during the last one? Then it stops here, the tab is theirs, and the answer is true. @param {string} agentId */
    async takePausing(agentId) {
      if (!pausing.delete(agentId)) return false;
      await this.pause(agentId, "takeover");
      return true;
    },
    /** A tool call starts acting in a tab, or ends. The agent's own clicks and keys reach the page as real events, so a person's touch counts only outside these moments. @param {number} tabId */
    actStart(tabId) {
      const a = acts.get(tabId) ?? { n: 0, last: 0 };
      a.n++;
      acts.set(tabId, a);
    },
    /** @param {number} tabId */
    actEnd(tabId) {
      const a = acts.get(tabId);
      if (!a) return;
      a.n = Math.max(0, a.n - 1);
      a.last = now();
    },
    /** The page said the person touched it. Hands the tab to the person (the agent pauses and the bar says it is theirs) unless the agent is acting there. @param {number} tabId @param {{ kind?: string, x?: number, y?: number, code?: string }} [info] */
    /** @param {(tabId: number) => void} f */
    setOnPerson(f) {
      onPerson = f;
    },
    async touched(tabId, info) {
      const d = drivers.get(tabId);
      if (!d) return false;
      // the page's report (kind, rounded place, and for a key its physical key code, which on a normal layout names the character) reaches only this worker, is matched here and is kept nowhere
      if (matchOwn(tabId, info)) return false;
      onPerson(tabId);
      const a = acts.get(tabId);
      if (a && (a.n > 0 || now() - a.last < TOUCH_GRACE_MS)) {
        // not lost: the agent finishes the step it is on, then stops, and the bar says so
        if (!pausing.has(d.agent.id)) {
          pausing.add(d.agent.id);
          await draw(tabId, d.agent);
        }
        return false;
      }
      pausing.delete(d.agent.id);
      await this.pause(d.agent.id, "takeover");
      return true;
    },
    /**
     * May the debugger go on this tab? In the person's own Chrome only a tab that sits in this agent's own tab group: a person's tab joins the group when they hand it over
     * (begin puts it there), so a tab outside it is never debugged. An agent computer's browser has no groups and no person's tabs. @param {string} agentId @param {number} tabId
     */
    async inGroup(agentId, tabId) {
      if (grouping_.has(tabId)) return true;
      if (!grouping() || !ext.tabs || typeof ext.tabs.group !== "function") return true;
      const gid = groupIds.get(agentId);
      if (gid === undefined) return false;
      try {
        return (await ext.tabs.get(tabId)).groupId === gid;
      } catch {
        return false;
      }
    },
    /** The agent's cursor goes to a point; with `click`, a ring. @param {number} tabId @param {number} x @param {number} y @param {boolean} [click] */
    async cursor(tabId, x, y, click) {
      await quiet(() =>
        ext.scripting.executeScript({ target: { tabId }, func: overlayCursor, args: [x, y, Boolean(click)] }),
      );
    },
    /** @param {number} tabId */
    driverOf: (tabId) => drivers.get(tabId)?.agent ?? null,
    get driven() {
      return [...drivers.keys()];
    },

    // ---- tabs an agent may touch
    /** @param {string} agentId @param {number} tabId */
    own(agentId, tabId) {
      list.add(owned, agentId, tabId);
      void list.save();
    },
    /** @param {string} agentId @param {number} tabId */
    owns: (agentId, tabId) => Boolean(owned.get(agentId)?.has(tabId)),
    /** A tab of the person's own that they asked an agent to work in: usable, in the agent's group, never closed by the agent. @param {string} agentId @param {number} tabId */
    borrow(agentId, tabId) {
      list.add(borrowed, agentId, tabId);
      void list.save();
    },
    /** @param {string} agentId @param {number} tabId */
    borrowed: (agentId, tabId) => Boolean(borrowed.get(agentId)?.has(tabId)),
    /** Tabs a person's open tab list was offered to an agent in a find, usable by `use` for a while. @param {string} agentId @param {number[]} tabIds */
    offer(agentId, tabIds) {
      offered.set(agentId, new Set(tabIds));
    },
    /** @param {string} agentId @param {number} tabId */
    offeredTab: (agentId, tabId) => Boolean(offered.get(agentId)?.has(tabId)),
    /** @param {string} agentId */
    ownedTabs: (agentId) => [...(owned.get(agentId) ?? [])],
    /** @param {string} agentId @param {number | null} tabId */
    setCurrent(agentId, tabId) {
      if (tabId === null) current.delete(agentId);
      else current.set(agentId, tabId);
      void list.save();
    },
    /** @param {string} agentId */
    currentTab: (agentId) => current.get(agentId) ?? null,
    /** A tab closed or navigated away from anything drivable. @param {number} tabId */
    async tabGone(tabId) {
      list.drop(tabId);
      for (const s of offered.values()) s.delete(tabId);
      refs.delete(tabId);
      for (const [id, h] of held) if (h.tabId === tabId) forget(id, "tab");
      const d = drivers.get(tabId);
      if (d) {
        clearTimer(d.timer);
        drivers.delete(tabId);
        traffic.forget(tabId);
        emit({ event: "driving", on: false, agent: d.agent.id, tab: tabId, why: "closed" });
      }
    },

    // ---- refs the agent last read
    /** @param {number} tabId @param {Map<string, import("./selector.js").Selector>} map */
    setRefs(tabId, map) {
      refs.set(tabId, map);
    },
    /** @param {number} tabId @param {string} ref */
    ref: (tabId, ref) => refs.get(tabId)?.get(ref) ?? null,

    // ---- pause: Stop, Esc, or the agent's own chrome_stop
    /** @param {string} agentId */
    pausedFor: (agentId) => paused.get(agentId) ?? null,
    /**
     * The person pressed Stop, or Esc, or the agent stopped itself. Stop and the tool give the tab back (frame off, detached); Esc keeps the dashed frame so the person
     * sees it is waiting for them. Either way nothing runs for this agent until chrome_resume.
     * @param {string} agentId @param {"person" | "esc" | "tool" | "takeover"} by @param {string} [reason]
     */
    async pause(agentId, by, reason) {
      pausing.delete(agentId);
      // a pause never goes down: the agent's own stop leaves a person's Stop, Esc or take-over (and the time it was made) as it was, and a person's Stop or Esc leaves their take-over until Give back
      const was = paused.get(agentId);
      if (was && PAUSE_RANK[was.by] > PAUSE_RANK[by]) return;
      paused.set(agentId, { by, at: now() });
      for (const [tabId, d] of [...drivers]) {
        if (d.agent.id !== agentId) continue;
        if (by === "esc") {
          clearTimer(d.timer);
          for (const [id, h] of held) if (h.tabId === tabId) forget(id, "tab");
          await cdp.detach(tabId);
          await draw(tabId, d.agent, true);
          drivers.delete(tabId);
          traffic.forget(tabId);
        } else if (by === "person" || by === "takeover") {
          // the tab is the person's now: the debugger and the frame go, and the bar stays to say so and to give it back
          clearTimer(d.timer);
          drivers.delete(tabId);
          refs.delete(tabId);
          for (const [id, h] of held) if (h.tabId === tabId) forget(id, "tab");
          await cdp.detach(tabId);
          traffic.forget(tabId);
          emit({
            event: "driving",
            on: false,
            agent: d.agent.id,
            tab: tabId,
            why: by === "person" ? "stopped by the person" : "the person took over",
          });
          await draw(tabId, d.agent, by === "person" ? "stopped" : "takeover");
        } else await release(tabId, "stopped by the agent");
      }
      await persist();
      emit({
        event: by === "esc" ? "paused" : by === "takeover" ? "takeover" : "stopped",
        agent: agentId,
        by,
        ...(reason ? { reason: String(reason).slice(0, 200) } : {}),
      });
    },
    /**
     * The worker started again: take back the pauses and the bars it had. A take-over whose bar is gone (the person closed the tab they held: a hand-back) has nobody left to give it back and is dropped; a Stop, an Esc and the agent's own stop are kept, and wait
     * for the person's word like any other. Runs before any call of an agent is answered.
     */
    async restore() {
      // the tab list first: a failure to read it must not be mistaken for "no tabs", so it is tried again with the pauses
      await list.load((id) =>
        Promise.resolve(ext.tabs?.get ? ext.tabs.get(id) : null).then(
          (t) => Boolean(t),
          () => false,
        ),
      );
      /** @type {Awaited<ReturnType<NonNullable<typeof keep>["load"]>>} */
      let k = null;
      try {
        k = keep ? await keep.load() : null;
      } catch (e) {
        if (/** @type {any} */ (e)?.unreadable) overwritable = true;
        throw e;
      }
      /** @type {string[]} the agents whose pause this restore put back */
      const put = [];
      if (k) {
        for (const b of k.bars) {
          const alive = await Promise.resolve(ext.tabs?.get ? ext.tabs.get(b.tab) : null).then(
            (t) => Boolean(t),
            () => false,
          );
          if (alive && !shown.has(b.tab)) shown.set(b.tab, { id: b.id, name: b.name });
        }
        for (const p of k.pauses) {
          if (paused.has(p.agent)) continue;
          const barred = [...shown.values()].some((a) => a.id === p.agent);
          if (p.by === "takeover" && !barred) continue; // a take-over only ends at the bar, and its tab is gone
          paused.set(p.agent, { by: p.by, at: p.at });
          put.push(p.agent);
        }
      }
      loaded = true;
      await persist();
      return put;
    },
    /**
     * May the agent's own chrome_resume lift the pause it is under? A pause the agent made itself, yes. A person's take-over, never (only the bar's Give back ends it). A person's Stop or Esc, only when the person wrote
     * to the agent after the pause: the Space says how long ago the person's message that started this turn was sent, and it must be newer than the pause. Returns the failure code, or null.
     * @param {string} agentId @param {unknown} lineAgeMs
     */
    resumeRefusal(agentId, lineAgeMs) {
      const p = paused.get(agentId);
      if (!p) return null;
      if (p.by === "takeover") return "takeover_held";
      if (p.by === "tool") return null;
      const sentAfter =
        typeof lineAgeMs === "number" && Number.isFinite(lineAgeMs) && lineAgeMs >= 0 && now() - lineAgeMs > p.at;
      return sentAfter ? null : "person_stopped";
    },
    /** @param {string} agentId */
    async resume(agentId) {
      const was = paused.delete(agentId);
      if (was) {
        // An Esc pause left a dashed frame on the tabs: take it off now that the person has answered.
        const tabs = new Set(owned.get(agentId) ?? []);
        for (const [tabId, a] of shown) if (a.id === agentId) tabs.add(tabId); // a bar read back after a restart is not in `owned`
        for (const tabId of tabs) if (!drivers.has(tabId)) await undraw(tabId);
        emit({ event: "resumed", agent: agentId });
      }
      await persist();
      return was;
    },

    // ---- held: a send, post or payment that waits for the person
    /**
     * @param {{ agent: AgentRef, space: string }} call @param {number} tabId
     * @param {Pick<Held, "kind" | "why" | "summary" | "selector" | "action">} what
     */
    hold(call, tabId, what) {
      for (const [id, h] of held) if (h.expires < now()) forget(id, "expired");
      const id = randomId("hld");
      held.set(id, { id, agentId: call.agent.id, name: call.agent.name, space: call.space, tabId, expires: now() + HELD_TTL_MS, ...what });
      emit({
        event: "held",
        agent: call.agent.id,
        name: call.agent.name,
        space: call.space,
        id,
        kind: what.kind,
        why: what.why,
        summary: what.summary,
        tab: tabId,
        ...(what.card ? { card: what.card } : {}),
        ...(what.rows ? { rows: what.rows } : {}),
      });
      const d = drivers.get(tabId);
      if (d) void draw(tabId, d.agent);
      return id;
    },
    /** Look at a held item without taking it, with the same checks as take (so a release asked under the wrong gate act leaves the hold in place). @param {{ agent: AgentRef, space: string }} call @param {string} id */
    peek(call, id) {
      const h = held.get(id);
      if (!h || h.expires < now() || h.agentId !== call.agent.id || h.space !== call.space) fail("held_gone");
      return h;
    },
    /** Take a held item out for chrome_send: only the agent and Space that reached it, only before it expires. @param {{ agent: AgentRef, space: string }} call @param {string} id */
    take(call, id) {
      const h = held.get(id);
      if (!h || h.expires < now() || h.agentId !== call.agent.id || h.space !== call.space) fail("held_gone");
      forget(id, "decided");
      const d = drivers.get(h.tabId);
      if (d) void draw(h.tabId, d.agent);
      return h;
    },
    /** A held item grows or changes (more requests joined the card): the same id, the new words, the card drawn again. @param {string} id @param {Record<string, any>} patch */
    update(id, patch) {
      const h = held.get(id);
      if (!h) return;
      Object.assign(h, patch);
      emit({ event: "held", agent: h.agentId, name: h.name, space: h.space, id, kind: h.kind, why: h.why, summary: h.summary, tab: h.tabId, ...(h.card ? { card: h.card } : {}), ...(h.rows ? { rows: h.rows } : {}), ...(h.taskId && h.holdId ? { taskId: h.taskId, holdId: h.holdId } : {}) });
      const d = drivers.get(h.tabId);
      if (d) void draw(h.tabId, d.agent);
    },
    /** The held items of one agent, as the approval card shows them. @param {string} agentId */
    heldOf: (agentId) =>
      [...held.values()]
        .filter((h) => h.agentId === agentId && h.expires >= now())
        .map((h) => ({
          id: h.id,
          kind: h.kind,
          summary: h.summary,
          tab: h.tabId,
          ...(h.card ? { card: h.card } : {}),
        })),
    /** Every open card in a space, for the panel: one agent's own (an agent asking) or all of them (the person whose Chrome this is). No body, no header: what the card shows and when it ends. @param {string | null} agentId @param {string} space */
    heldCards: (agentId, space) =>
      [...held.values()]
        .filter((h) => h.space === space && (agentId === null || h.agentId === agentId) && h.expires >= now())
        .map((h) => ({ id: h.id, kind: h.kind, why: h.why, summary: h.summary, tab: h.tabId, agent: { id: h.agentId, name: h.name ?? h.agentId }, expires: h.expires, requestHold: h.action.type === "request" })),
    /** @param {string} agentId */
    heldIds: (agentId) =>
      [...held.values()].filter((h) => h.agentId === agentId && h.expires >= now()).map((h) => h.id),

    /** The person chose Don't send in Vyre: forget the item, so the agent cannot press it later. @param {string} id */
    dropHeld(id) {
      const h = held.get(id);
      if (!h) return false;
      forget(id, "dropped");
      // a card that stood for requests the browser has paused withdraws them: the page sees a failed fetch
      if (h.onDrop) h.onDrop();
      const d = drivers.get(h.tabId);
      if (d) void draw(h.tabId, d.agent);
      return true;
    },

    // ---- goal line
    /** @param {string} agentId */
    goalOf: (agentId) => goals.get(agentId) ?? "",
    /** The agent whose Take over or Stopped bar is on this tab. @param {number} tabId */
    shownAgent: (tabId) => shown.get(tabId) ?? null,
    /** One step of the plan is done (an acting tool succeeded): the bar counts it and the chat's checklist follows. @param {string} agentId */
    advance(agentId) {
      const p = plans.get(agentId);
      if (!p || p.done >= p.total) return null;
      p.done++;
      for (const [tabId, d] of drivers) if (d.agent.id === agentId) void draw(tabId, d.agent);
      return { total: p.total, done: p.done, steps: p.steps };
    },
    /** @param {AgentRef} agent @param {string} goal @param {string[]} [steps] */
    async setGoal(agent, goal, steps = []) {
      goals.set(agent.id, goal);
      plans.set(agent.id, { total: steps.length, done: 0, steps });
      for (const [tabId, d] of drivers) if (d.agent.id === agent.id) await draw(tabId, agent);
    },
    /** Everything off: the worker is going away or the Space was closed. */
    async releaseAll() {
      for (const tabId of [...drivers.keys()]) await release(tabId, "closed");
    },
  };
}
