// The Space switch "Hide confidential info from AI" on the way to a model. Wrapped around the one opener, so a chat, a steered or edited message, history put back, a background job,
// a step and a summary all pass it. The engine keeps its own copies whole: only what is handed to the model is hidden.
import { HIDE_SETTING, hideDeep, hideSaid, hidingSince } from "../../lib/hide-said.ts";
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";

type Session = Awaited<ReturnType<OpenSession>>;
type Input = Parameters<Session["send"]>[0];

const message = <M extends { body: string }>(m: M): M => ({ ...m, body: hideSaid(m.body) });

/** What one turn tells the model, with the passwords hidden in every place words travel. */
export function hiddenInput(i: Input, chatOff = false): Input {
  // a chat a person turned off shows its own words as written; what comes from anywhere else (memory, context, a tool's answer) stays hidden
  const said = chatOff ? <M extends { body: string }>(m: M): M => m : message;
  return {
    ...i,
    trigger: i.trigger && said(i.trigger),
    history: i.history.map(said),
    ...(i.waiting ? { waiting: i.waiting.map(said) } : {}),
    ...(i.recall ? { recall: i.recall.map((r) => ({ ...r, title: hideSaid(r.title), ...(r.fact !== undefined ? { fact: hideSaid(r.fact) } : {}) })) } : {}),
    ...(i.context ? { context: { ...i.context, sections: i.context.sections.map((s) => ({ ...s, text: hideSaid(s.text) })), ...(i.context.screen !== undefined ? { screen: hideDeep(i.context.screen) } : {}) } } : {}),
    ...(i.resumed ? { resumed: { ...i.resumed, result: { ...i.resumed.result, content: hideDeep(i.resumed.result.content) } } } : {}),
    ...(i.compact ? { compact: hideDeep(i.compact) } : {}),
    ...(i.keep !== undefined ? { keep: hideDeep(i.keep) } : {}),
    ...(i.handover ? { handover: hideDeep(i.handover) } : {}),
    ...(i.notice !== undefined ? { notice: hideDeep(i.notice) } : {}),
    ...(i.notes ? { notes: i.notes.map(hideSaid) } : {}),
  };
}

export function withHidden(open: OpenSession, call: (cap: string, input: unknown, principal?: string) => Promise<unknown>): OpenSession {
  const hiding = async (): Promise<boolean> => (await hidingSince(() => call("settings.get", { key: HIDE_SETTING }))) !== null;
  // only a plain "turned off" from the chat itself counts: no answer, or no chat (a one-off job), hides
  const offIn = async (threadId: string, asker: string): Promise<boolean> => {
    try {
      const got = (await call("threads.hiding", { threadId }, asker)) as { space?: unknown; hides?: unknown } | undefined;
      return got?.space === true && got.hides === false;
    } catch {
      return false;
    }
  };
  return async (spec) => {
    // a lean session is one question and one answer (a summary, a title, a check): its instructions can quote what a person wrote
    let on = await hiding();
    const session = await open(on && spec.lean && spec.agent.role ? { ...spec, agent: { ...spec.agent, role: hideSaid(spec.agent.role) } } : spec);
    const send = session.send.bind(session);
    const inject = session.inject.bind(session);
    let off = false;
    return Object.assign(Object.create(session) as typeof session, {
      // read at every turn: the switch can be turned on while a chat is open
      async *send(input: Input) {
        on = await hiding();
        off = on && (await offIn(spec.threadId, spec.asker));
        yield* send(on ? hiddenInput(input, off) : input);
      },
      // a message put into a running turn goes by what this turn read
      inject(msg: Parameters<typeof inject>[0]) {
        inject(on && !off ? message(msg) : msg);
      },
    });
  };
}
