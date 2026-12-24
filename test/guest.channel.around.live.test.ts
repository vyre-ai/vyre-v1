// What hangs on a channel closes with it for a guest who is out (24 Dec 2026): a page they still have open, the files sent there, search, and the news. Also when their access was given by hand, which being taken
// off the list does not take back: the list alone must close all of it.
import test from "node:test";
import assert from "node:assert/strict";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { ok } from "./member-key-kit.ts";
import { clock, waitFor } from "./memory-live-kit.ts";
import { world } from "./guest-channel-kit.ts";

interface Page {
  frames: string[];
  types(threadId: string): void;
  close(): void;
}
/** A page left open: the live socket the app holds. */
async function page(d: Daemon, token: string, device: string): Promise<Page> {
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}/sync/v1/ws`, { headers: { authorization: `Bearer ${token}` } } as never);
  const frames: string[] = [];
  ws.addEventListener("message", (e) => frames.push(String(e.data)));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("the live socket did not open")));
  });
  ws.send(JSON.stringify({ t: "hello", hello: { deviceId: device, deviceClass: "web", appVersion: "1.2.3", registryHash: "unknown", cursor: 0, epoch: 0, replica: { entities: {} } } }));
  return { frames, types: (threadId) => ws.send(JSON.stringify({ t: "typing", threadId })), close: () => ws.close() };
}
for (const by of ["their invite", "hand"] as const)
  test(`a guest whose access came from ${by} is taken out: the open page, the files, search and the news say nothing more`, async () => {
    const w = await world();
    const open: Page[] = [];
    try {
      const c = w.pub;
      const g = await w.invite(c, "reply", "out@example.com", "outguest");
      const stays = await w.invite(c, "reply", "stays@example.com", "staysguest");
      if (by === "hand")
        await w.o("access.share", { resource: { type: "channel", id: c.channelId }, subject: { kind: "person", id: g.personId }, level: "use" });
      const { roots } = (await w.o("files.tree")) as { roots: { key: string; folderId: string }[] };
      const file = (await w.o("files.create", { folderId: roots.find((r) => r.key === "personal")!.folderId, name: "price-list.txt", content: { text: "PRICE-SECRET" } })).file.fileId as string;
      await w.o("chat.post", { threadId: c.mainThreadId, body: "The price list", attachments: [file] });
      const reads = async (who: typeof g): Promise<string> => {
        const got: string[] = [];
        for (const [cap, input] of [["files.get", { fileId: file }], ["files.read", { fileId: file }], ["files.download_url", { fileId: file }]] as Array<[string, Record<string, unknown>]>)
          got.push(`${cap} ${(await who.call(cap, input)).status}`);
        return got.join(", ");
      };
      const during = await reads(g);

      const theirs = await page(w.d, g.token, `dev_${g.personId}`);
      const others = await page(w.d, stays.token, `dev_${stays.personId}`);
      const mine = await page(w.d, w.d.token, "dev_owner");
      open.push(theirs, others, mine);
      const heard = (p: Page) => p.frames.filter((f) => f.includes("\"typing\"") && f.includes(c.mainThreadId)).length;
      // the server says "typing" at most every two seconds, and the clock here stands still: move it on, and keep typing until it is heard
      const typeUntil = (p: Page, over: number) =>
        waitFor(async () => {
          clock.t += 2_000;
          mine.types(c.mainThreadId);
          return heard(p) > over ? true : null;
        }, 20_000);
      await typeUntil(theirs, 0);

      await w.o("channels.members.remove", { channelId: c.channelId, personId: g.personId });
      const was = { theirs: heard(theirs), frames: theirs.frames.length, others: heard(others) };
      await w.o("chat.post", { threadId: c.mainThreadId, body: "@outguest AFTERWARDS-SECRET", mentions: [{ kind: "person", id: g.personId }] });
      await typeUntil(others, was.others + 1);
      assert.equal(heard(theirs), was.theirs, "their open page hears nobody type there any more");
      const after = theirs.frames.slice(was.frames).join("\n");
      assert.ok(!after.includes(c.mainThreadId) && !after.includes("AFTERWARDS-SECRET"), `nor anything else of it: ${after.slice(0, 300)}`);

      console.log(`# files while in: ${during}; once out: ${await reads(g)}; who stays: ${await reads(stays)}`);
      assert.match(await reads(g), /^files.get 40[34], files.read 40[34], files.download_url 40[34]$/, "a file sent there");
      for (const [cap, input] of [["notifications.list", {}], ["search.query", { q: "AFTERWARDS-SECRET" }], ["chat.history.search", { q: "AFTERWARDS-SECRET" }], ["events.since", { cursor: 0 }]] as Array<[string, Record<string, unknown>]>) {
        const r = await g.call(cap, input);
        console.log(`# ${cap} ${r.status}`);
        assert.ok(!JSON.stringify(r.data ?? r).includes("AFTERWARDS-SECRET"), `${cap}: ${JSON.stringify(r.data).slice(0, 300)}`);
      }
    } finally {
      for (const p of open) p.close();
      await w.stop();
    }
  });
