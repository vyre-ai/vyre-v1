// What leaves a file for the server from the page: the words typed on it, and bringing a version back.
// The page claims neither until the server has answered; a refusal gives the words back and says why.
import type { FileScope } from "./file-types.ts";
import { textOf, type Work } from "./file-work.ts";

interface Page {
  draw(): void;
  act(a: { type: string; [k: string]: unknown }): void;
  gone(): boolean;
  /** our message is in the chat: the page follows what the agent does next */
  asked(work: Work): void;
  /** an older version is the newest again */
  restored(): void;
}

export function sender(k: FileScope, io: Page): { doRestore(n: number): void; note(text: string): void; sendSay(text: string): void } {
  const doRestore = (n: number): void => {
    const { ctx, f, s } = k;
    if (!f || !s) return;
    const v = s.vers.find((x) => x.n === n);
    const top = s.vers[0];
    if (!v || !top) return;
    const file = f.id;
    const S = s;
    // nothing is said to be back before the server has done it
    void ctx.data.act("file.restore", { file, version: n, ...(v.vid ? { vid: v.vid } : {}) }).then(
      () => {
        if (io.gone() || k.s !== S) return;
        io.act({ type: "restore", file, version: n });
        S.vers.unshift({ n: top.n + 1, who: "jordan", ago: "just now", note: "Brought back version " + n, today: true, ...(v.lvl ? { lvl: v.lvl } : {}) });
        S.look = null;
        say_(`Version ${n} is back. It is now version ${top.n + 1}.`);
        io.restored();
      },
      (e: unknown) => {
        if (!io.gone() && k.s === S) say_(`${sentenceOf(e)} Version ${n} was not brought back.`);
      },
    );
  };
  const say_ = (note: string): void => {
    const s = k.s;
    if (!s) return;
    s.note = note;
    s.sent = null;
    io.draw();
  };
  const sentenceOf = (e: unknown): string => (e as { sentence?: string }).sentence ?? "That did not work.";
  /* the same words sent again are the same message, so a lost answer does not post them twice */
  const tried = new Map<string, string>();
  const sendSay = (text: string): void => {
    const { ctx, f, s } = k;
    if (!f || !s) return;
    const S = s;
    const F = f;
    const same = `${F.id}\n${S.marked}\n${text}`;
    const key = tried.get(same) ?? globalThis.crypto.randomUUID();
    tried.set(same, key);
    const by = S.vers.find((v) => v.who !== "jordan")?.who;
    // the file as it was when asked, to show later what changed
    const before = textOf(F) ?? "";
    const n = S.vers[0]?.n ?? 0;
    say_("Sending.");
    void ctx.data.act("file.say", { file: F.id, name: F.name, text, key, ...(S.marked ? { marked: S.marked } : {}), ...(by ? { by } : {}) }).then(
      (got) => {
        tried.delete(same);
        const to = got as { agentId?: string; name?: string; thread?: string; seq?: number } | null;
        io.act({ type: "say", file: F.id, text });
        if (io.gone() || k.s !== S) return;
        S.sent = to?.thread ? { name: to.name ?? "Chat", thread: to.thread } : null;
        if (to?.agentId && to.thread && typeof to.seq === "number") {
          S.note = "";
          io.asked({ agentId: to.agentId, name: to.name ?? "", title: F.name, thread: to.thread, seq: to.seq, n, before, at: ctx.now() });
          return;
        }
        S.note = `Sent to ${to?.name ?? "your agent"}. Nothing has changed yet.`;
        io.draw();
      },
      (e: unknown) => {
        // the words go back into the box, and the page says why
        io.act({ type: "unsent", text });
        if (!io.gone() && k.s === S) say_(`${sentenceOf(e)} Your words are still in the box.`);
      },
    );
  };
  return { doRestore, note: say_, sendSay };
}
