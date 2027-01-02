// The card of a command an agent asks the person to run (terminal.request): the command, the computer it runs on, and Run, Copy or Deny. Run runs it there, shows what it prints as it comes, and sends
// the result back as the answer, so the agent goes on. Nothing runs before the press, and the whole command is on the card.
import type { SurfaceCtx } from "../surface.ts";
import type { Message } from "./queries.ts";
import type { CardState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
export interface Command { text: string; host?: string; risk: string }
export interface Where { host: "device" | "server" | "agent"; label: string; device?: string }
export interface CommandRun {
  /** the computer it would run on; null when there is none to run it on */
  where?: Where | null;
  busy?: boolean;
  terminal?: string;
  output?: string;
  error?: string;
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The command a question block carries, when it is one to run. */
export function commandOf(data: unknown): Command | undefined {
  const card = obj(obj(data)["card"]);
  const text = str(card["command"]);
  return card["kind"] === "terminal" && text ? { text, risk: str(card["risk"]), ...(str(card["host"]) ? { host: str(card["host"]) } : {}) } : undefined;
}

/** Screen codes a terminal writes (colours, cursor moves) are not words. */
const plain = (s: string): string => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\r(?!\n)/g, "").trimEnd();
const tail = (s: string, n: number): string => (s.length > n ? "…" + s.slice(-n) : s);

/** The heading over the command. The agent's reason often repeats the command, which already stands under it, so the repeat is taken out; when nothing is left to say, a plain question stands. */
export function headingOf(why: string, command: string): string {
  if (!command || !why.includes(command)) return why;
  const rest = why.split(command).join("").replace(/``|""|''|\(\)/g, "").replace(/\s+/g, " ").replace(/\s+([.,;:?!])/g, "$1").replace(/[\s:;,-]+$/, "").trim();
  return /^(?:(?:please )?run(?: this)?(?: command)?)?[.?!]?$/i.test(rest) ? "Run this command?" : rest;
}

/** What a running command printed last asks the person to type something: a password, a yes or no. */
export const waitsForTyping = (output: string): boolean =>
  /(?:\b(?:password|passphrase|passcode|pin|code)\b[^\n]*:|\?|\[y\/n\]:?|\(yes\/no[^\n)]*\)[?:]?)[ \t]*$/i.test(output);

export function commandView(s: CardState, a: Ask, c: Command, face: VNode | string | null): VNode {
  const run = s.commands?.[a.id] ?? {};
  const where = run.where;
  const button = (cls: string, key: string, text: string): VNode => h("button", { cls, act: "qpick", data: { id: a.id, key }, attrs: { type: "button" } }, text);
  // Vyre has no terminal on the team's server, so there is no Run to press for it
  const can = where && where.host !== "server";
  const foot = run.busy
    ? [
        run.output ? h("pre", { cls: "cmd-out", attrs: { tabindex: "0" } }, tail(run.output, 1500)) : h("span", { attrs: { role: "status" } }, "Running…"),
        waitsForTyping(run.output ?? "") || s.typed?.[a.id]
          ? h("input", { cls: "qown", data: { own: a.id }, attrs: { type: "password", id: "rm-own-" + a.id, value: s.typed?.[a.id] ?? "", placeholder: "Type the answer it asks for and press Enter", "aria-label": "Type into the running command", autocomplete: "off" } })
          : null,
        h("div", { cls: "prb" }, button("undo", "stop", "Stop")),
      ]
    : [
        where === null ? h("span", null, "There is no computer here to run it on. Copy it and run it on yours.") : where?.host === "server" ? h("span", null, "Vyre cannot run commands on the team's server yet. Copy it and run it there yourself.") : where ? h("span", { cls: "cmd-on" }, "Runs on " + where.label) : h("span", { cls: "cmd-on" }, "Finding where to run it…"),
        run.error ? h("div", { cls: "rm-notice", attrs: { role: "alert" } }, run.error) : null,
        h("div", { cls: "prb" }, can ? button("do", "run", "Run") : null, button(where !== undefined && !can ? "do" : "undo", "copy", "Copy"), button("undo", "decline", "Deny")),
      ];
  return h("div", { cls: "askc", data: { ask: a.id } }, face, h("div", { cls: "qbody" }, h("b", null, headingOf(a.question, c.text)), h("pre", { cls: "cmd" + (c.risk === "danger" ? " danger" : "") }, c.text), ...foot));
}

export function createCommands(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const seen = new Set<string>();
  const runOf = (id: string): CommandRun => ((state.commands ??= {})[id] ??= {});
  const answer = (thread: string, block: string, keys: string[], text?: string): Promise<unknown> => ctx.data.act("room.answer.question", { thread, block, keys, ...(text ? { text } : {}) });
  const run = async (thread: string, a: Ask, c: Command, where: Where): Promise<void> => {
    const r = runOf(a.id);
    let opened = false;
    try {
      const open = (await ctx.data.act("room.command.open", { host: where.host, agent: a.by, device: where.device })) as { terminal: string; cursor: number };
      r.terminal = open.terminal;
      opened = true;
      let done = false;
      const watch = (): void => {
        if (done || !alive()) return;
        void ctx.data.get("room.command.tail", { terminal: open.terminal, since: open.cursor }).then(
          (t) => {
            if (done || !alive()) return;
            const said = plain((t as { text: string }).text);
            if (said !== r.output) {
              r.output = said;
              repaint();
            }
            ctx.later(1000, watch);
          },
          () => ctx.later(2000, watch),
        );
      };
      ctx.later(700, watch);
      let got: { exitCode: number | null; output: string };
      try {
        got = (await ctx.data.act("room.command.run", { terminal: open.terminal, command: c.text })) as { exitCode: number | null; output: string };
      } finally {
        done = true;
      }
      const how = got.exitCode === 0 || got.exitCode === null ? `Ran on ${where.label}.` : `Ran on ${where.label} and failed (exit ${got.exitCode}).`;
      await answer(thread, a.q!.block, [], `${how}\n$ ${c.text}\n${tail(plain(got.output), 4000)}`);
    } catch (e) {
      r.error = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : "That did not run.");
      // no terminal can be opened there, so Run is not offered again
      if (!opened) {
        r.where = null;
        delete r.error;
      }
    } finally {
      r.busy = false;
      delete state.typed?.[a.id];
      repaint();
    }
  };
  return {
    /** Finds where each command on the screen would run, once. */
    read(a: Ask): void {
      const c = a.q?.command;
      if (!c || a.answered || seen.has(a.id)) return;
      seen.add(a.id);
      void ctx.data.get("room.command.where", { agent: a.by, host: c.host }).then(
        (w) => {
          if (!alive()) return;
          runOf(a.id).where = w as Where | null;
          repaint();
        },
        () => {
          seen.delete(a.id);
          if (!alive()) return;
          runOf(a.id).where = null;
          repaint();
        },
      );
    },
    /** A press on the card, or Enter in its field (no `key`). The words to show when nothing was done. */
    async press(thread: string, a: Ask, key?: string): Promise<string | null> {
      const c = a.q!.command!;
      const r = runOf(a.id);
      if (key === "run") {
        if (r.busy || !r.where || r.where.host === "server") return null;
        r.busy = true;
        delete r.error;
        delete r.output;
        delete r.terminal;
        repaint();
        void run(thread, a, c, r.where);
      } else if (key === "stop") {
        if (r.terminal) await ctx.data.act("room.command.stop", { terminal: r.terminal });
      } else if (key === "copy") {
        if (!ctx.copy) return "Select the command to copy it.";
        await ctx.copy(c.text);
        await answer(thread, a.q!.block, ["copy"]);
      } else if (key === "decline") {
        await answer(thread, a.q!.block, ["decline"]);
      } else if (r.busy && r.terminal) {
        // what is typed goes to the running command and nowhere else: it may be a password
        const data = (state.typed?.[a.id] ?? "") + "\r";
        delete state.typed?.[a.id];
        repaint();
        await ctx.data.act("room.command.type", { terminal: r.terminal, data });
      }
      return null;
    },
  };
}
