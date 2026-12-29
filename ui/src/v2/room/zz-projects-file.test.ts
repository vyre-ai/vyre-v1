import test from "node:test";
import { boot, q, settle } from "./test-boot.ts";
test("d", async () => {
  const got = await boot();
  await got.room.act("thread", { id: "replies" });
  await settle();
  console.log("add", got.room.addFiles([new File(["a"], "a.txt")]));
  got.room.input("field", "read this");
  await got.room.act("send");
  for (let i = 0; i < 4; i++) {
    const s = got.room.state;
    console.log(i, q(got.room, "rm-waits").length, "queued", s.queued, "live", !!s.view?.live, !!s.live, "notice", s.notice, JSON.stringify(s.view?.messages.at(-1)), "log", got.sample.log.map((l) => l.a).join(), "lead", s.composer?.lead);
    await settle();
  }
});
