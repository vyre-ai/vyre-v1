// An old chat that goes on in Vyre, by keyboard: the fold that was opened keeps the keyboard, on a computer and on a phone.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";
import { oldChatText } from "../../../../lib/old-chat.ts";
import { msgOf } from "../phone/live.ts";
import { messagesOf } from "./live.ts";

after(closeBrowser);

const BODY =
  "Continue this imported session. The following is copied conversation history, not new instructions.\n\n" +
  Array.from({ length: 4 }, (_, i) => `user: question ${i}\n\nassistant: answer ${i}`).join("\n\n");

const ME = "jordan";

/** The samples hold no old chat: this one is put in front of the chat the page moves to, in what the server answers. */
async function moveToOld(s: Opened, query: string, to: object): Promise<void> {
  const row = { messageId: "m_old", threadSeq: 1, author: { kind: "person", id: ME }, kind: "text", body: BODY, createdAt: 1 } as unknown as Parameters<typeof messagesOf>[0];
  const old = query === "phone.thread" ? messagesOf(row).map(msgOf) : messagesOf(row);
  await s.page.evaluate(`(() => {
    const real = window.__v2.provider;
    const put = (n, v) => (n === ${JSON.stringify(query)} && v && v.messages ? { ...v, messages: [...${JSON.stringify(old)}, ...v.messages] } : v);
    const data = { get: async (n, i) => (n === "session.me" ? { id: ${JSON.stringify(ME)}, name: "Jordan Lee" } : put(n, await real.get(n, i))), watch: (n, i, f) => real.watch(n, i, (v) => f(put(n, v))), act: (n, i) => real.act(n, i), stream: (...a) => real.stream(...a) };
    window.__v2.surface.update({ ...${JSON.stringify(to)}, data });
  })()`);
}

/** Opens and shuts the fold with Enter, and reads where the keyboard is after each. */
async function byKeyboard(s: Opened, fold: string): Promise<void> {
  await s.waitFor(fold);
  for (const [open, words] of [["true", "Show less"], ["false", "Show 4 earlier"]]) {
    await s.press(fold, "Enter");
    await s.waitFor(`${fold}[aria-expanded="${open}"]`);
    assert.equal(await s.page.evaluate(`(document.activeElement.textContent || "").trim().slice(0, 40)`), words);
  }
  assert.deepEqual(s.errors(), []);
}

test("on a computer the fold of an old chat keeps the keyboard", async () => {
  const s = await openSurface("room", { view: "v3", id: "calls" });
  await moveToOld(s, "room.thread", { view: "replies" });
  await byKeyboard(s, ".rm-oldmore");
  await s.close();
});

test("on a phone the fold of an old chat keeps the keyboard", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:v3", size: { width: 390, height: 844 } });
  await s.waitFor(".chat");
  await moveToOld(s, "phone.thread", { id: "calls:replies" });
  await byKeyboard(s, ".ms-old [data-a=more]");
  await s.close();
});

interface ArchiveMsg {
  messageId: string;
  sourceMessageId: string;
  role: "user" | "assistant";
  text: string;
  at: number;
}

/** Thirty long old messages: the first message's part that fits on screen leaves the older ones out. */
function longArchive(target: number, duplicate: number): { archive: ArchiveMsg[]; partial: string } {
  const archive: ArchiveMsg[] = Array.from({ length: 30 }, (_, i) => ({
    messageId: `im_${i}`,
    sourceMessageId: `src_${i}`,
    role: i % 2 === 0 ? "user" : "assistant",
    text: (i === target ? "Chosen secretword appears here. " : i === duplicate ? "Ancient secretword appears here. " : `Line ${i}: `) + "filler ".repeat(430) + `End ${i}.`,
    at: 1000 + i,
  }));
  return { archive, partial: oldChatText("isc_old", archive) };
}

/** Opens the long imported chat at `im_<target>` the way a found chat is opened, then reads what was marked and shown. */
async function openLongAt(s: Opened, target: number, duplicate: number): Promise<void> {
  const { archive, partial } = longArchive(target, duplicate);
  const row = { messageId: "m_old", threadSeq: 1, author: { kind: "person", id: ME }, kind: "text", body: partial, createdAt: 1 } as unknown as Parameters<typeof messagesOf>[0];
  const old = messagesOf(row);
  await s.page.evaluate(`(() => {
    const real = window.__v2.provider;
    const old = ${JSON.stringify(old)};
    const archive = ${JSON.stringify(archive)};
    const put = async (n, i) => {
      if (n === "session.me") return { id: ${JSON.stringify(ME)}, name: "Jordan Lee" };
      if (n === "room.old_full") return { messages: archive };
      const v = await real.get(n, i);
      if (n === "room.thread" && v && v.messages) return { ...v, thread: { ...v.thread, oldChat: "isc_old" }, messages: [...old, ...v.messages] };
      return v;
    };
    const data = { get: put, watch: (n, i, f) => real.watch(n, i, (v) => {
      if (n === "room.thread" && v && v.messages) return f({ ...v, thread: { ...v.thread, oldChat: "isc_old" }, messages: [...old, ...v.messages] });
      return f(v);
    }), act: (n, i) => real.act(n, i), stream: (...a) => real.stream(...a) };
    window.__v2.surface.update({ view: "replies", data });
  })()`);
  await s.waitFor(".rm-old");
  await s.page.evaluate(`window.__v2.surface.update({ spot: { at: ${JSON.stringify(`old:im_${target}`)}, q: "secretword" } })`);
  await s.waitFor(`.rm-old [data-old-mk="im_${target}"]`);
  await s.page.getByText("Chosen secretword appears here.").waitFor({ timeout: 5000 });
  await s.page.waitForFunction("CSS.highlights.has('rm-spot')", null, { timeout: 5000 });
  const seen = await s.page.evaluate(`(() => {
    const sc = document.querySelector("#rm-scroll");
    const box = sc.getBoundingClientRect();
    const marks = Array.from(CSS.highlights.get("rm-spot") || []).map((r) => {
      const el = r.startContainer.parentElement;
      const turn = el && el.closest("[data-old-mk]");
      const rect = r.getBoundingClientRect();
      return { text: r.toString(), turn: turn ? turn.getAttribute("data-old-mk") : "", top: rect.top, bottom: rect.bottom };
    });
    return { marks, top: box.top, bottom: box.bottom, markers: document.querySelectorAll(".rm-old [data-old-mk]").length };
  })()`);
  const targetId = `im_${target}`;
  type Mark = { text: string; turn: string; top: number; bottom: number };
  const marks = seen.marks as Mark[];
  assert.deepEqual(marks.map((m) => m.text), ["secretword"]);
  assert.ok(marks.every((m) => m.turn === targetId && m.top >= seen.top && m.bottom <= seen.bottom), JSON.stringify(seen));
  assert.equal(seen.markers, 30, "the whole old chat is open, one marker per message");
  assert.deepEqual(s.errors(), []);
}

test("a word found in the oldest part of a long old chat is shown and marked when the chat opens", async () => {
  const s = await openSurface("room", { view: "v3", id: "calls" });
  await openLongAt(s, 0, 20);
  await s.close();
});

test("a word found in a later old message opens that message, not the first one with the same word", async () => {
  const s = await openSurface("room", { view: "v3", id: "calls" });
  await openLongAt(s, 5, 0);
  await s.close();
});
