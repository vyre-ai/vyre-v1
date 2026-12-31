// `vyre chat`: your chats from your own terminal. It lists them, opens one, shows what was said, sends what you type and prints what comes back.
// It calls the same capabilities as the app with your own token, so it can do nothing your key cannot. Words from other people and agents are printed without control characters.
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { mintUuid } from "../../../lib/ids.ts";
import { failureWhy } from "../../../lib/words/failure.ts";
import type { Parsed } from "./args.ts";
import { callCap, NotRunning, notRunningHint, resolveTarget, showError } from "./client.ts";
import type { CallResult, Target } from "./client.ts";
import { EXIT, errLine, line } from "./io.ts";
import type { CliIo } from "./io.ts";

interface Thread {
  threadId: string;
  title?: string;
  members?: { id: string }[];
  agents?: { agentId: string }[];
}
interface Message {
  messageId: string;
  threadSeq: number;
  author: { kind: string; id: string };
  kind: string;
  body: string;
  blocks: { type: string; data?: { state?: string; code?: string; text?: string } }[];
}

/** Nothing somebody else wrote may move the cursor, recolour the screen or retitle the window. */
export const plain = (text: string): string =>
  text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");

const CARD = /question|plan|approval|ask|card/;
/** What the app draws for a turn that did not simply end in words: said here too, or a person waits for an answer that will never come. */
function turnLine(data: { state?: string; code?: string; text?: string }): string {
  if (data.state === "failed") {
    const why = failureWhy(data.code);
    return `[Could not answer. ${[why.what, why.fix].filter(Boolean).join(" ")}]`;
  }
  if (data.state === "waiting") return "[Waiting for a yes. Answer it in the Vyre app.]";
  if (data.state === "stopped") return "[Stopped.]";
  return data.text ? `[${plain(data.text)}]` : "";
}
const HISTORY = 15;
const EVERY_MS = 1200;

class Stop extends Error {
  readonly code: number;
  constructor(code: number) {
    super("stop");
    this.code = code;
  }
}

export function isChatCommand(positional: readonly string[]): boolean {
  return positional[0] === "chat" && (positional[1] === undefined || /^(\d+$|thr_)/.test(positional[1]));
}

export async function chatInTerminal(io: CliIo, args: Parsed, input: Readable = process.stdin): Promise<number> {
  if (args.flags.has("help")) {
    line(io, "vyre chat            your latest chats, then pick one\nvyre chat <number>   open a chat from that list\nIn a chat: type a line and press Enter to send. /quit or Ctrl-D leaves.");
    return EXIT.OK;
  }
  const target = resolveTarget(io, args.flags);
  if (!target) {
    errLine(io, "No server or token found. Use --server and --token, or run on the server's own machine.");
    return EXIT.USAGE;
  }
  try {
    return await run(io, target, args.positional[1], input);
  } catch (e) {
    if (e instanceof Stop) return e.code;
    if (e instanceof NotRunning) {
      errLine(io, `${e.message}. ${notRunningHint}`);
      return EXIT.NOT_RUNNING;
    }
    throw e;
  }
}

async function run(io: CliIo, target: Target, which: string | undefined, input: Readable): Promise<number> {
  const get = async <T>(cap: string, body: Record<string, unknown>): Promise<T> => {
    const r: CallResult = await callCap(io, target, cap, body);
    if (!r.ok) throw new Stop(showError(io, r));
    return r.data as T;
  };

  // names are a convenience: a role that may not list people or agents still reads its chats
  const names = new Map<string, string>();
  const known = async (cap: string, list: string, key: string): Promise<void> => {
    const r = await callCap(io, target, cap, {});
    if (!r.ok) return;
    for (const row of (r.data as Record<string, Record<string, string>[]>)[list] ?? []) names.set(row[key]!, row["name"]!);
  };
  await known("members.list", "people", "id");
  await known("agents.list", "agents", "agentId");
  const me = (await get<{ principal: { id: string } }>("identity.whoami", {})).principal.id;
  const who = (a: Message["author"]): string =>
    a.id === me ? "You" : plain(names.get(a.id) ?? (a.kind === "agent" ? "An agent" : a.kind === "person" ? "Someone" : "Vyre"));

  const { threads } = await get<{ threads: Thread[] }>("threads.list", { mine: true, order: "latest", limit: 20, exceptScope: ["task"] });
  // a chat nobody named is called after who is in it
  const title = (t: Thread): string => {
    const named = plain(t.title ?? "").replace(/\s+/g, " ").trim();
    if (named) return named;
    const others = [...(t.agents ?? []).map((a) => a.agentId), ...(t.members ?? []).map((m) => m.id).filter((id) => id !== me)];
    const with_ = others.map((id) => names.get(id)).filter((n): n is string => !!n);
    return with_.length ? `Chat with ${plain(with_.join(", "))}` : "Chat with no name";
  };

  // one reader for the whole visit: it holds lines typed ahead (or piped in) until they are wanted
  const tty = io.tty && (input as { isTTY?: boolean }).isTTY === true;
  const rl = createInterface({ input, ...(tty ? { output: process.stdout } : {}), terminal: tty });
  const lines = rl[Symbol.asyncIterator]();
  try {
    let open: Thread | undefined;
    if (which?.startsWith("thr_")) open = threads.find((t) => t.threadId === which) ?? { threadId: which };
    else if (which !== undefined) {
      open = threads[Number(which) - 1];
      if (!open) {
        errLine(io, `There is no chat ${which} in your list. vyre chat shows them.`);
        return EXIT.USAGE;
      }
    } else {
      if (!threads.length) {
        line(io, "You have no chats yet. Start one in the app.");
        return EXIT.OK;
      }
      threads.forEach((t, i) => line(io, `${String(i + 1).padStart(3)}  ${title(t)}`));
      if (!tty) return EXIT.OK;
      io.out("Which chat? Type its number: ");
      const picked = (await lines.next()).value?.trim();
      if (!picked) return EXIT.OK;
      open = threads[Number(picked) - 1];
      if (!open) {
        errLine(io, `There is no chat ${plain(picked)} in your list.`);
        return EXIT.USAGE;
      }
    }
    await talk(io, target, open, title(open), me, who, lines, tty ? rl : null);
    return EXIT.OK;
  } finally {
    rl.close();
  }
}

async function talk(
  io: CliIo,
  target: Target,
  thread: Thread,
  name: string,
  me: string,
  who: (a: Message["author"]) => string,
  lines: AsyncIterator<string>,
  prompt: { setPrompt(p: string): void; prompt(keep?: boolean): void } | null,
): Promise<void> {
  const { threadId } = thread;
  const mine = new Set<string>();
  const seen = new Map<string, string>();
  let last = 0;
  let lost = false;
  let typing = false; // the prompt is on screen, so a new line is written above it

  const print = (text: string): void => {
    if (typing) io.out("\r\x1b[K");
    line(io, text);
    if (typing) prompt?.prompt(true);
  };
  const show = (m: Message): void => {
    if (mine.has(m.messageId)) return;
    const card = m.blocks.some((b) => CARD.test(b.type)) ? "[There is a card here. Answer it in the Vyre app.]" : "";
    const turn = m.blocks.filter((b) => b.type === "turn_status").map((b) => turnLine(b.data ?? {}));
    const text = [plain(m.body).trimEnd(), ...turn, card].filter(Boolean).join("\n");
    if (text) print(`${who(m.author)}: ${text.replace(/\n/g, "\n  ")}`);
  };

  /** Prints what is new. An answer still being written is left for the next look, so no half sentence is printed. */
  const look = async (first = false): Promise<void> => {
    const r = await callCap(io, target, "chat.messages.list", first ? { threadId, limit: HISTORY } : { threadId, after: last, limit: 100 });
    if (!r.ok) throw new Stop(showError(io, r));
    const got = (r.data as { messages: Message[] }).messages.sort((a, b) => a.threadSeq - b.threadSeq);
    for (const [i, m] of got.entries()) {
      // only the newest message can still be being written
      if (!first && m.author.kind === "agent" && i === got.length - 1) {
        const now = JSON.stringify([m.body, m.blocks]);
        if (seen.get(m.messageId) !== now || (!m.body && !m.blocks.length)) {
          seen.set(m.messageId, now);
          return;
        }
      }
      show(m);
      last = m.threadSeq;
    }
  };

  line(io, `${name}\n`);
  await look(true);
  line(io, "\nType and press Enter to send. /quit leaves.");
  prompt?.setPrompt("> ");
  prompt?.prompt();
  typing = prompt !== null;

  let next = lines.next();
  for (;;) {
    const got = await Promise.race([next, io.sleep(EVERY_MS).then(() => null)]);
    try {
      if (got) {
        if (got.done || got.value.trim() === "/quit") break;
        const body = got.value.trim();
        if (body) {
          const r = await callCap(io, target, "chat.post", { threadId, body, idempotencyKey: `cli-${mintUuid()}` });
          if (r.ok) mine.add((r.data as { message: { messageId: string } }).message.messageId);
          else showError(io, r);
        }
        next = lines.next();
        prompt?.prompt();
      }
      await look();
      lost = false;
    } catch (e) {
      if (!(e instanceof NotRunning)) throw e;
      if (!lost) print("The line to your server dropped. Still trying.");
      lost = true;
      if (got) next = lines.next();
    }
  }
}
