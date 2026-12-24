// The person's own Chrome reached over the Space's own socket (lib/chrome-socket.ts), for a person who uses the web app with only the extension and no desktop app. This is the third route of the
// PersonalChrome port (lib/personal-chrome.ts), used only when the desktop bridge and the device link have nothing for that person (lib/personal-chrome-remote.ts composePorts).
//
// The rules are the desktop bridge's, because it is the same bridge code (lib/personal-chrome-bridge.ts) over each socket's own ChromeBridge:
//  - it answers only for the person the extension is signed in as, in the Space that session belongs to, and only after that person opened their Chrome to agents (the grant, an op the extension sends
//    over its own socket: chrome-socket.ts "agents.open"; a restart or a closed socket closes it);
//  - a call is made for one person: it goes to the extension that person signed in with, never to another's, whatever agent asks;
//  - the holds are the extension's own: a send is held there and decided by the person (the Gate), as on the desktop route.
import type { AgentEvent, ChromeBridge } from "./chrome-bridge.ts";
import type { PersonalChrome } from "./personal-chrome.ts";
import { createBridgePort } from "./personal-chrome-bridge.ts";

export interface SocketRouteDeps {
  /** The bridge of the extension a person is connected with right now, if any. */
  bridgeOf(person: string): ChromeBridge | null;
  /** Whom that extension is signed in as, and in which Space. */
  sessionOf(person: string): { person: string; space: string } | null;
  agentName(id: string): Promise<string>;
}

export function createSocketRoute(d: SocketRouteDeps): {
  port: PersonalChrome;
  /** An event an extension sent over its socket, from the session it came from. */
  onEvent(session: { person: string }, e: AgentEvent): void;
} {
  /** One bridge port per live socket bridge: a new socket is a new port, so nothing outlives the connection it came from. */
  const ports = new WeakMap<ChromeBridge, ReturnType<typeof createBridgePort>>();

  function portOf(person: string): ReturnType<typeof createBridgePort> | null {
    const bridge = d.bridgeOf(person);
    const s = d.sessionOf(person);
    if (!bridge || !s || s.person !== person) return null;
    let p = ports.get(bridge);
    if (!p) {
      p = createBridgePort({
        bridge,
        whoami: async () => ({ person: s.person, spaceId: s.space }),
        agentName: d.agentName,
      });
      ports.set(bridge, p);
    }
    return p;
  }
  /** Whose Chrome each agent has worked in since it was last done. */
  const ran = new Map<string, Set<string>>();
  const port: PersonalChrome = {
    async available(a) {
      return (await portOf(a.person)?.port.available(a)) ?? false;
    },
    async call(a) {
      // a call with no person is not served: it could not be told whose Chrome it is
      const p = a.person ? portOf(a.person) : null;
      if (!p) throw Object.assign(new Error("Your Chrome is not reachable from here."), { code: "offline" });
      ran.set(a.agent.id, (ran.get(a.agent.id) ?? new Set<string>()).add(a.person ?? ""));
      return p.port.call(a);
    },
    // everything below is that person's extension alone: another person's socket is never asked
    held: async (id, person) => (await portOf(person)?.port.held(id, person)) ?? null,
    frame: (id, person) => portOf(person)?.port.frame(id, person) ?? null,
    plan: (id, person) => portOf(person)?.port.plan(id, person) ?? null,
    drop(id, person) {
      portOf(person)?.port.drop(id, person);
    },
    takeOver(id, person) {
      portOf(person)?.port.takeOver(id, person);
    },
    watch(id, person) {
      portOf(person)?.port.watch(id, person);
    },
    jobDone(agentId) {
      for (const person of ran.get(agentId) ?? []) portOf(person)?.port.jobDone(agentId);
      ran.delete(agentId);
    },
    linkHold(person, heldId, taskId, holdId) {
      portOf(person)?.port.linkHold(person, heldId, taskId, holdId);
    },
  };
  return {
    port,
    onEvent(session, e) {
      portOf(session.person)?.onEvent(e);
    },
  };
}
