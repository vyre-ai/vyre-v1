// The person's own Chrome reached over their device link: a Team Space server runs the engine tools (modules/computers), but the Chrome and its bridge are on the person's own computer, whose daemon holds
// a socket to the Space (host/src/compute/device-link.ts). This is the PersonalChrome port (lib/personal-chrome.ts) for that case: each call is a question to that computer's daemon, which answers it with its
// own port over the extension's bridge as the person signed in there. What the extension says about held items and pictures arrives as chrome_event frames and is kept in memory.
import { arrivalWaiter, type PersonalChrome } from "./personal-chrome.ts";

export interface RemoteLink {
  nodeId: string;
  person: string;
}
export interface RemoteDeps {
  /** The person's own computers linked right now. */
  devices(person: string): RemoteLink[];
  /** One question for a computer's daemon (the compute stream's ask), with how long to wait for the answer. */
  ask(nodeId: string, kind: string, input: unknown, timeoutMs: number): Promise<unknown>;
}

export function createRemotePort(d: RemoteDeps): {
  port: PersonalChrome;
  onEvent(link: RemoteLink, e: Record<string, unknown>): void;
} {
  const arrivals = arrivalWaiter();
  const held = new Map<string, { site?: string; kind?: string; summary?: string; card?: Record<string, string> }>();
  const frames = new Map<string, { site: string; thumb: string }>();
  const plans = new Map<string, { goal: string; steps: string[]; done: number }>();
  /** The computer that said yes for a person in a Space, so what follows goes to the same one. */
  const chosen = new Map<string, string>();
  const key = (space: string, person: string): string => `${space}|${person}`;
  /** Which computer holds a held item or an agent's tab: the one that sent the event. */
  const owner = new Map<string, string>();
  /** The computers each agent has worked in since it was last done, with the person each was for. */
  const ran = new Map<string, Map<string, { node: string; person: string }>>();
  const nodeFor = (space: string, person: string): string | null => chosen.get(key(space, person)) ?? null;
  /** What a person's Chrome said is that person's: every held item, picture and plan is kept under them. */
  const k = (person: string, id: string): string => `${person}|${id}`;

  const port: PersonalChrome = {
    async available({ space, person }) {
      for (const link of d.devices(person)) {
        try {
          if ((await d.ask(link.nodeId, "chrome.available", { space, person }, 8_000)) === true) {
            chosen.set(key(space, person), link.nodeId);
            return true;
          }
        } catch {
          // standard-ok: a computer that does not answer is not this person's route; the next one is asked
        }
      }
      chosen.delete(key(space, person));
      return false;
    },
    async call({ tool, args, agent, space, thread, timeoutMs, person = "" }) {
      // the person is the one the agent works for, named on the call: the computer that answered for THAT person is the one it goes to, never another person's in the same Space. The daemon on that
      // computer re-checks it is signed in there
      const node = person ? nodeFor(space, person) : null;
      if (!node) throw Object.assign(new Error("Your Chrome is not reachable from here."), { code: "offline" });
      const where = ran.get(agent.id) ?? new Map<string, { node: string; person: string }>();
      ran.set(agent.id, where.set(k(person, node), { node, person }));
      const out = await d.ask(
        node,
        "chrome.call",
        { person, tool, args, agent, space, ...(thread ? { thread } : {}), timeoutMs },
        timeoutMs + 5_000,
      );
      return (out && typeof out === "object" ? out : {}) as Record<string, unknown>;
    },
    async held(id, person) {
      await arrivals.wait(() => held.has(k(person, id)), k(person, id));
      return held.get(k(person, id)) ?? null;
    },
    frame: (agentId, person) => frames.get(k(person, agentId)) ?? null,
    plan: (agentId, person) => plans.get(k(person, agentId)) ?? null,
    drop(id, person) {
      held.delete(k(person, id));
      const n = owner.get(`held:${k(person, id)}`);
      if (n) void d.ask(n, "chrome.drop", { heldId: id, person }, 8_000).catch(() => undefined); // standard-ok: a button for a computer that went away has nothing to tell
    },
    takeOver(agentId, person) {
      const n = owner.get(`agent:${k(person, agentId)}`);
      if (n) void d.ask(n, "chrome.takeover", { agentId, person }, 8_000).catch(() => undefined); // standard-ok: a button for a computer that went away has nothing to tell
    },
    jobDone(agentId) {
      for (const { node, person } of ran.get(agentId)?.values() ?? [])
        void d.ask(node, "chrome.done", { agentId, person }, 8_000).catch(() => undefined); // standard-ok: a computer that went away closes its tabs the next day
      ran.delete(agentId);
    },
    linkHold(person, heldId, taskId, holdId) {
      const n = owner.get(`held:${k(person, heldId)}`);
      if (n) void d.ask(n, "chrome.hold", { heldId, taskId, holdId, person }, 8_000).catch(() => undefined); // standard-ok: a computer that went away has nothing to be told
    },
    watch(agentId, person) {
      const n = owner.get(`agent:${k(person, agentId)}`);
      if (n) void d.ask(n, "chrome.watch", { agentId, person }, 8_000).catch(() => undefined); // standard-ok: a button for a computer that went away has nothing to tell
    },
  };
  return {
    port,
    onEvent(link, e) {
      const agent = typeof e["agent"] === "string" ? e["agent"] : "";
      // the link says whose computer this is: everything it reports is that person's
      const person = link.person;
      if (agent) owner.set(`agent:${k(person, agent)}`, link.nodeId);
      if (e["event"] === "held" && typeof e["id"] === "string") {
        const card = (e["card"] && typeof e["card"] === "object" ? e["card"] : {}) as Record<string, string>;
        arrivals.arrived(k(person, e["id"]));
        held.set(k(person, e["id"]), {
          site: String(card["site"] ?? ""),
          kind: String(e["kind"] ?? ""),
          summary: String(e["summary"] ?? ""),
          card,
        });
        owner.set(`held:${k(person, e["id"])}`, link.nodeId);
        if (held.size > 100) held.delete(held.keys().next().value as string);
      }
      if (e["event"] === "plan" && agent && Array.isArray(e["steps"]))
        plans.set(k(person, agent), {
          goal: String(e["goal"] ?? ""),
          steps: (e["steps"] as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 20),
          done: Number(e["done"]) || 0,
        });
      if (e["event"] === "frame" && agent && typeof e["thumb"] === "string")
        frames.set(k(person, agent), { site: String(e["site"] ?? ""), thumb: e["thumb"] });
    },
  };
}

/**
 * Local first, then the person's own computer, then the Space's own socket (lib/personal-chrome-socket.ts): the one that says yes is the one the rest of the work goes to, for THAT person (a call names
 * the person it is for; one person's route never serves another's).
 */
export function composePorts(local: PersonalChrome, remote: PersonalChrome, socket?: PersonalChrome): PersonalChrome {
  const via = new Map<string, PersonalChrome>();
  const key = (space: string, person: string): string => `${space}|${person}`;
  const routes = socket ? [local, remote, socket] : [local, remote];
  const offline = (): Promise<never> => Promise.reject(Object.assign(new Error("Your Chrome is not reachable from here."), { code: "offline" }));
  return {
    async available(a) {
      for (const r of routes)
        if (await r.available(a)) {
          via.set(key(a.space, a.person), r);
          return true;
        }
      // nobody answers for this person now: the route they had is not theirs to keep
      via.delete(key(a.space, a.person));
      return false;
    },
    // a call is for one person, and goes to the route that answered for THAT person; with none named, or none found, it goes nowhere
    call: (a) => {
      const route = a.person ? via.get(key(a.space, a.person)) : undefined;
      return route ? route.call(a) : offline();
    },
    async held(id, person) {
      for (const r of routes) {
        const h = await r.held(id, person);
        if (h) return h;
      }
      return null;
    },
    frame: (id, person) => routes.reduce<ReturnType<PersonalChrome["frame"]>>((f, r) => f ?? r.frame(id, person), null),
    plan: (id, person) => routes.reduce<ReturnType<PersonalChrome["plan"]>>((f, r) => f ?? r.plan(id, person), null),
    drop(id, person) {
      for (const r of routes) r.drop(id, person);
    },
    takeOver(id, person) {
      for (const r of routes) r.takeOver(id, person);
    },
    watch(id, person) {
      for (const r of routes) r.watch(id, person);
    },
    jobDone(agentId) {
      for (const r of routes) r.jobDone(agentId);
    },
    linkHold(person, heldId, taskId, holdId) {
      for (const r of routes) r.linkHold(person, heldId, taskId, holdId);
    },
  };
}
