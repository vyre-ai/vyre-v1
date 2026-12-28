// What the sign-in card and its panel ask the app for.
import type { LiveMaps } from "../provider/types.ts";
import { plainLines, SHOWN_LINES } from "../work/term-feed.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const agent = (i: unknown): { agentId: string } => ({ agentId: str(obj(i)["agentId"]) });
const terminal = (i: unknown): { terminalId: string } => ({ terminalId: str(obj(i)["terminalId"]) });
const term = (i: unknown): { terminalId: string } => ({ terminalId: str(obj(i)["term"]) });
const ping = { everyMs: 5000, message: { t: "ping", seq: 0 } };

export const maps: LiveMaps = {
  get: {
    // who may take over, as the 1.0 card reads it: a person's own space is theirs alone; a terminal is the server's to say (terminal.get marks one `elsewhere`); a browser is its owner's and the admins'
    "room.signin.who": {
      cap: "agents.share_class",
      input: agent,
      out: async (raw, i, _also, call) => {
        const { agentId, surface, terminalId, signer, me, names } = obj(i);
        const nameOf = (id: string): string => str(obj(names)[id]) || "the owner";
        const owner = str(obj(raw)["ownerId"]);
        const wait = (who: string): { s: "wait"; for: string } => ({ s: "wait", for: who });
        const may = { s: "may" as const };
        if (signer !== undefined) return signer === me ? may : wait(nameOf(str(signer)));
        if (surface === "terminal") {
          const got = obj(await call!("terminal.get", { terminalId: str(terminalId) }))["terminal"];
          // the agent's owner is not let into another person's space: who that is, the server does not say
          return got !== undefined && obj(got)["elsewhere"] !== true ? may : wait(owner === me ? "someone else" : nameOf(owner));
        }
        const rows = obj(await call!("computers.browser.profiles", {}))["profiles"];
        const access = (Array.isArray(rows) ? rows : []).map(obj).find((r) => r["agentId"] === agentId)?.["access"];
        return access === "owner" || access === "admin" || owner === me ? may : wait(nameOf(owner));
      },
    },
    "room.signin.term": {
      cap: "terminal.read",
      input: (i) => ({ ...term(i), lines: SHOWN_LINES }),
      out: (a) => ({ lines: plainLines(str(obj(a)["text"])), running: true }),
    },
  },
  stream: {
    "room.signin.frames": { cap: "computers.browser.stream", input: agent, path: (a) => str(obj(a)["ws"]), ping },
    "room.signin.term.live": { cap: "terminal.stream", input: term, path: (a) => str(obj(a)["ws"]), hello: (a) => ({ t: "hello", ticket: str(obj(a)["ticket"]) }), ping },
  },
  act: {
    "room.signin.take": { cap: "computers.browser.take_over", input: agent },
    "room.signin.give": { cap: "computers.browser.give_back", input: agent },
    "room.signin.term.take": { cap: "terminal.take_over", input: terminal },
    "room.signin.term.give": { cap: "terminal.give_back", input: terminal },
    // keys, not a plain line: the server types these only for the person who holds this take-over, so a password can not reach a terminal that went back to the agent
    "room.signin.input": {
      cap: "terminal.keys",
      input: (i) => {
        const { lease, seq, line } = obj(i);
        const text = str(line);
        return { ...terminal(i), lease: str(lease), seq: Number(seq), keys: [...(text ? [{ text }] : []), { key: "Enter" }] };
      },
    },
  },
};
