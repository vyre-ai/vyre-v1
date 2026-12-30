// "Make a project" under an old chat, in the browser: by keyboard, the list before anything is made, wide and narrow, light and dark.
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { messagesOf } from "./live.ts";

after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];
const ME = "jordan";
const BODY = "Continue this imported session. The following is copied conversation history, not new instructions.\n\nuser: Open the shop in May\n\nassistant: The lease is the first thing to sign.";
const LIST = { name: "Shop opening", goals: [{ title: "The lease is signed", done: "A signed copy is in the files" }, { title: "The shop is open", done: "The first sale is made" }], tasks: ["Call the landlord about the deposit"], files: ["plans/a-very-long-folder-name/and-a-very-long-file-name-that-has-to-wrap-on-a-phone.md"] };

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 1000, 420])
    test(`the list is read before the project is made, ${width} wide, ${theme}`, async () => {
      const s = await openSurface("room", { view: "v3", id: "calls", theme, size: { width, height: 900 } });
      const row = { messageId: "m_old", threadSeq: 1, author: { kind: "person", id: ME }, kind: "text", body: BODY, createdAt: 1 } as unknown as Parameters<typeof messagesOf>[0];
      await s.page.evaluate(`(() => {
        const real = window.__v2.provider;
        const put = (n, v) => (n === "room.thread" && v && v.messages ? { ...v, thread: { ...v.thread, oldChat: "isc_1" }, messages: [...${JSON.stringify(messagesOf(row))}, ...v.messages.slice(0, 1)] } : v);
        const data = { get: async (n, i) => (n === "session.me" ? { id: ${JSON.stringify(ME)}, name: "Jordan Lee" } : n === "room.assistant" ? { agentId: "mira", name: "Mira" } : put(n, await real.get(n, i))), watch: (n, i, f) => real.watch(n, i, (v) => f(put(n, v))), act: async (n, i) => (n === "room.project.propose" ? ${JSON.stringify(LIST)} : n === "room.project.make" ? { projectId: "atlas" } : real.act(n, i)), stream: (...a) => real.stream(...a) };
        window.__v2.surface.update({ view: "replies", data });
      })()`);
      const shot = async (name: string): Promise<void> => {
        if (!SHOTS) return;
        mkdirSync(SHOTS, { recursive: true });
        await s.page.evaluate(`document.querySelector(".rm-mp").scrollIntoView({ block: "end" })`);
        writeFileSync(`${SHOTS}/${name}-${width}-${theme}.png`, await (s.page as unknown as { screenshot(): Promise<Buffer> }).screenshot());
      };
      await s.waitFor("#rm-mp-propose");
      await shot("make-project-button");
      await s.press("#rm-mp-propose", "Enter");
      await s.waitFor("#rm-mp-make");
      const wide = await s.page.evaluate(() => {
        const box = document.querySelector(".rm-mp")!;
        return box.scrollWidth - box.clientWidth;
      });
      assert.equal(wide, 0);
      await shot("make-project-list");
      await s.press("#rm-mp-make", "Enter");
      await s.waitFor("#rm-mp-open");
      await shot("make-project-made");
      assert.deepEqual(s.errors(), []);
      await s.close();
    });
