// The person's own Chrome as a place work can run (Chrome step 2): one port, bound by the daemon that has the extension's bridge, used by the computers module (the chrome_* tools) and the browser module
// (the buttons on a held card). Pure types and one binding; no node imports. It answers only for the person signed in to that Chrome, in the Space they picked there, after they opened Chrome to agents.
export interface PersonalChrome {
  available(a: { space: string; person: string }): Promise<boolean>;
  call(a: {
    tool: string;
    args: Record<string, unknown>;
    agent: { id: string; name: string };
    space: string;
    thread?: string;
    timeoutMs: number;
    /** Whose Chrome: the person the agent works for. The route over a Space's own socket serves only a call that names one. */
    person?: string;
  }): Promise<Record<string, unknown>>;
  /**
   * Everything below is for ONE person: what a person's Chrome reported (a held item, a picture of an agent's tab, its plan) is theirs, and an agent that works for two people (a shared agent) must never
   * show one of them the other's. The person is the one the agent works for; a route with no such person returns nothing and does nothing.
   *
   * What the extension said about a held item (the page's own To, From, Subject, Message), not what the agent said. The event can reach the daemon a moment after the tool's answer, so this waits a short while for it.
   */
  held(
    heldId: string,
    person: string,
  ): Promise<{ site?: string; kind?: string; summary?: string; card?: Record<string, string> } | null>;
  /** The newest small masked picture of the agent's tab in that person's Chrome, if there is one. */
  frame(agentId: string, person: string): { site: string; thumb: string } | null;
  /** How far the agent is in the plan it gave in that person's Chrome: its goal, the steps and how many are done. */
  plan(agentId: string, person: string): { goal: string; steps: string[]; done: number } | null;
  /** The person chose Don't send: their extension forgets the held item. */
  drop(heldId: string, person: string): void;
  /** Hand the agent's tab in that person's Chrome back to them (the bar's Take over). */
  takeOver(agentId: string, person: string): void;
  /** Bring the agent's tab in that person's Chrome to the front. */
  watch(agentId: string, person: string): void;
  /** The agent asked to send a held card and the Gate holds it: tell that person's extension, and no one else's, the Approve task and hold the card is decided with. */
  linkHold(person: string, heldId: string, taskId: string, holdId: string): void;
  /** The agent's job is over (its chats are closed and no turn runs): the tabs it opened in people's Chrome close a little later (the extension's own rules decide which). */
  jobDone(agentId: string): void;
}
/** Wait for one key to be recorded, for at most a second: an event can reach the daemon a moment after the answer it belongs to. No timer of ours: the event wakes it, or the signal's clock ends it. */
export function arrivalWaiter(): { wait(has: () => boolean, key: string): Promise<void>; arrived(key: string): void } {
  const waiting = new Map<string, Array<() => void>>();
  return {
    wait(has, key) {
      if (has()) return Promise.resolve();
      return new Promise<void>((done) => {
        const list = waiting.get(key) ?? [];
        list.push(done);
        waiting.set(key, list);
        AbortSignal.timeout(1000).addEventListener("abort", () => done(), { once: true });
      });
    },
    arrived(key) {
      for (const done of waiting.get(key) ?? []) done();
      waiting.delete(key);
    },
  };
}
let port: PersonalChrome | null = null;
export function bindPersonalChrome(p: PersonalChrome | null): void {
  port = p;
}
export const personalChrome = (): PersonalChrome | null => port;
