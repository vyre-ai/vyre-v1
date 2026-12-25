// What happens after something was asked about a file: the agent stays on the page until it has answered or saved a change. A change is shown in place, old and new, with Keep or Undo.
// It is remembered on this device, so leaving and coming back finds it. Nothing here claims anything the server has not said: the answer is a message, a change is a saved version.
import { diffLines, type DiffOp } from "../../../../lib/diff.ts";
import { layeredStorage, webStorage } from "../../AskButton/logic.ts";
import type { AskStorage } from "../../AskButton/types.ts";
import { agentName, esc as E, face, w } from "./dom.ts";
import type { Version, ViewFile } from "./types.ts";

export interface Work {
  agentId: string;
  name: string;
  /** the file's name, for the line on Home */
  title: string;
  thread: string;
  /** the number of our message in that chat: what the agent says after it is the answer */
  seq: number;
  /** the newest version when it was asked */
  n: number;
  /** the text then, to show what changed */
  before: string;
  at: number;
}
export interface Answer {
  answer?: string;
  failed?: true;
}
/** The work as the page shows it: what was asked, what the agent saved since, what it said. */
export interface Following {
  work: Work;
  changed: Version | null;
  said: Answer;
}

const KEEP = 24 * 3600_000;
const LONGEST = 200_000;
const key = (file: string): string => `filework.${file}`;
let memo: AskStorage | null = null;
const store = (): AskStorage => (memo ??= layeredStorage(webStorage()));

/** The text of a file the page can show as lines; null for a picture, a sheet and the like. */
export const textOf = (f: ViewFile): string | null => f.md ?? f.code?.join("\n") ?? f.blocks?.map((b) => b[1]).join("\n") ?? null;

/** A device that will not keep it still keeps it while the page stays open. */
export function remember(file: string, work: Work | null): void {
  store().set(key(file), JSON.stringify(work && { ...work, before: work.before.slice(0, LONGEST) }));
  const others = asked().filter((x) => x !== file);
  store().set(ASKED, JSON.stringify((work ? [file, ...others] : others).slice(0, 10)));
}

const ASKED = "filework";
function asked(): string[] {
  try {
    const v = JSON.parse(store().get(ASKED) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The file something was asked about last and not yet seen to the end: Home says one line about it. */
export function newestAsked(now: number): { file: string; work: Work } | null {
  const all = asked().flatMap((file) => {
    const work = recall(file, now);
    return work ? [{ file, work }] : [];
  });
  return all.sort((a, b) => b.work.at - a.work.at)[0] ?? null;
}

export function recall(file: string, now: number): Work | null {
  try {
    const v = JSON.parse(store().get(key(file)) ?? "null") as Work | null;
    return v && typeof v.thread === "string" && typeof v.before === "string" && now - v.at < KEEP ? v : null;
  } catch {
    return null;
  }
}

/** The newest version the asked agent saved since it was asked, if any. */
export const changedBy = (work: Work, vers: readonly Version[]): Version | null => vers.find((v) => v.n > work.n && v.who === work.agentId) ?? null;

/** The newest thing the agent said after our message; a turn that failed with nothing said is a failure. */
export function answerOf(raw: { messages: { threadSeq: number; body: string; author: { kind: string }; blocks?: { type: string; data?: unknown }[] }[] }, seq: number): Answer {
  const after = raw.messages.filter((m) => m.threadSeq > seq && m.author.kind === "agent").sort((a, b) => b.threadSeq - a.threadSeq);
  const said = after.find((m) => m.body.trim() !== "");
  if (said) return { answer: said.body.trim() };
  return after.some((m) => (m.blocks ?? []).some((b) => b.type === "turn_status" && (b.data as { state?: unknown } | undefined)?.state === "failed")) ? { failed: true } : {};
}

/** The line about the agent, under the head of the file. */
export function workLine(work: Work, changed: Version | null, said: Answer): string {
  const who = E(work.name || agentName(work.agentId));
  const chat = w("chat", "Open the chat", "", "q");
  const line = changed
    ? `<span><b>${who}</b> changed this.</span> ${w("keep", "Keep")} ${w("unwork", "Undo", "", "q")}`
    : said.failed
      ? `<span><b>${who}</b> could not finish.</span> ${chat} ${w("keep", "Close", "", "q")}`
      : said.answer
        ? `<span><b>${who}</b> answered. Nothing has changed.</span> ${chat} ${w("keep", "Close", "", "q")}`
        : `<span><b>${who}</b> is working on this.</span> ${chat}`;
  const beside = said.answer ? `<aside class="ans">${E(said.answer)}</aside>` : "";
  return `<div class="wk rise" data-wk="${changed ? "changed" : said.failed ? "failed" : said.answer ? "answered" : "working"}">${face(work.agentId, 20, changed || said.answer || said.failed ? "idle" : "working")}<span class="wkt">${line}</span></div>${beside}`;
}

/** The file's text with what changed in it: old lines struck, new ones marked, the rest as it was. The agent that changed it stands at the first changed line. */
export function changes(before: string, after: string, agentId: string): string {
  let there = false;
  const row = (o: DiffOp): string => {
    // a heading keeps its weight and loses its marks, which are not words the person wrote to be read
    const head = /^#{1,6}\s+/.test(o.text);
    const t = E(o.text.replace(/^#{1,6}\s+/, ""));
    if (t.trim() === "") return "";
    const tag = head ? "h2" : "p";
    if (o.op === "eq") return `<${tag}>${t}</${tag}>`;
    const [cls, mark] = o.op === "del" ? ["gone", "del"] : ["new", "ins"];
    const stands = there ? "" : `<span class="atf">${face(agentId, 14)}</span>`;
    const at = there ? "" : " at";
    there = true;
    return `<${tag} class="${cls}${at}">${stands}<${mark}>${t}</${mark}></${tag}>`;
  };
  return `<div class="doc chg">${diffLines(before, after).map(row).join("")}</div>`;
}
