// The Calendar page as a person uses it, in a real browser on its sample. The clock stands on Thursday 17 December 2026, 09:00.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const PHONE = { width: 390, height: 800 };
const open = async (o: Parameters<typeof openSurface>[1] = {}) => {
  const s = await openSurface("calendar", o);
  await s.waitFor(o.data === "nomaps" ? "[data-act=again]" : o.size ? ".cl-day" : ".cl-hours");
  return s;
};
const acts = async (s: Awaited<ReturnType<typeof open>>, name: string) => (await s.calls()).filter((c) => c.name === name);
const value = (s: Awaited<ReturnType<typeof open>>, name: string) => s.page.evaluate((n: string) => document.querySelector<HTMLInputElement>(`.cl-pop [name="${n}"]`)!.value, name);

test("a week shows its events, whole days above the hours, and what does not fit is counted", async () => {
  const s = await open();
  const text = await s.text();
  for (const w of ["December 2026", "Look at the venue", "Trade fair"]) assert.ok(text.includes(w), w);
  assert.match(await s.text(".cl-col .cl-rest"), /^\d more$/);
  assert.equal(await s.count(".cl-now"), 1);
  await s.click(".cl-col .cl-rest");
  for (const w of ["Budget", "Second interview", "Bank", "Lunch with Priya"]) assert.ok((await s.text(".cl-day")).includes(w), w);
  await s.click("[data-act=week]");
  assert.equal(await s.count(".cl-hours"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("an event opens where it was pressed; Escape closes it and gives the focus back", async () => {
  const s = await open();
  await s.click('.cl-e:has-text("Look at the venue")');
  assert.match(await s.text(".cl-pop"), /Harbour Hall, 12 Quay Street/);
  await s.press(".cl-pop", "Escape");
  assert.equal(await s.count(".cl-pop"), 0);
  assert.match(await s.page.evaluate(() => document.activeElement?.textContent ?? ""), /Look at the venue/);
  await s.close();
});

test("an empty hour begins a new event at that hour, and Save puts it in the week", async () => {
  const s = await open();
  await s.page.evaluate(() => {
    const col = document.querySelectorAll<HTMLElement>(".cl-col")[2]!;
    const r = col.getBoundingClientRect();
    col.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientX: r.left + 20, clientY: r.top + 13 * 48 + 5 }));
  });
  assert.deepEqual([await value(s, "d0"), await value(s, "t0"), await value(s, "t1")], ["2026-12-16", "13:00", "14:00"]);
  await s.click(".cl-pop [type=submit]");
  assert.match(await s.text(".cl-err"), /Give it a name/);
  await s.fill(".cl-pop [name=title]", "Walk the site");
  await s.fill(".cl-pop [name=t0]", "15:30");
  await s.press(".cl-pop [name=t0]", "Tab");
  assert.equal(await value(s, "t1"), "16:30", "the end moves with the start");
  await s.fill(".cl-pop [name=people]", "not an address");
  await s.click(".cl-pop [type=submit]");
  assert.match(await s.text(".cl-err"), /not is not an email address|is not an email address/);
  await s.fill(".cl-pop [name=people]", "ana@coastline.example");
  await s.click(".cl-pop [type=submit]");
  await s.waitFor('.cl-e:has-text("Walk the site")');
  assert.equal(await s.count(".cl-pop"), 0);
  assert.equal((await acts(s, "calendar.add")).length, 1);
  await s.close();
});

test("removing asks first, and says what happens", async () => {
  const s = await open();
  await s.click('.cl-e:has-text("Look at the venue")');
  await s.click("[data-act=ask-remove]");
  assert.equal((await acts(s, "calendar.remove")).length, 0);
  await s.click("[data-act=keep]");
  await s.click("[data-act=ask-remove]");
  await s.click("[data-act=remove]");
  await s.page.waitForFunction(() => !document.querySelector(".cl-pop"));
  assert.ok(!(await s.text()).includes("Look at the venue"));
  await s.close();
});

test("an invitation can be answered", async () => {
  const s = await open();
  await s.click('.cl-e:has-text("Coastline Dental")');
  await s.click('[data-act=answer][data-k="declined"]');
  await s.page.waitForFunction(() => !!document.querySelector(".cl-pop"));
  assert.equal((await acts(s, "calendar.answer")).length, 1);
  await s.close();
});

test("another week is read, and Today comes back", async () => {
  const s = await open();
  await s.click("[data-act=next]");
  await s.click("[data-act=next]");
  await s.page.waitForFunction(() => /January 2027/.test(document.querySelector(".v2 h1")!.textContent!));
  assert.ok(!(await s.text()).includes("Look at the venue"));
  await s.click("[data-act=today]");
  await s.waitFor('.cl-e:has-text("Look at the venue")');
  await s.close();
});

test("a phone shows the days on top and one day as a list; nothing is wider than the screen", async () => {
  const s = await open({ size: PHONE, touch: true });
  assert.match(await s.text(".cl-day"), /Look at the venue/);
  await s.click(".cl-strip button:nth-child(2)");
  assert.match(await s.text(".cl-day"), /Coastline Dental/);
  await s.click(".cl-li");
  await s.click("[data-act=edit]");
  assert.equal(await value(s, "title"), "Coastline Dental, first call");
  assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector(".cl-pop")!.scrollWidth <= innerWidth));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a calendar that can not be read says so and can be tried again", async () => {
  const s = await open({ data: "nomaps" });
  assert.match(await s.text(), /could not be read/);
  await s.click("[data-act=again]");
  await s.waitFor("[data-act=again]");
  await s.close();
});

test("a time on the grid is whole or not there, however narrow its event is", async () => {
  for (const width of [1440, 1000]) {
    const s = await openSurface("calendar", { size: { width, height: 800 } });
    await s.waitFor(".cl-hours");
    assert.ok(await s.count(".cl-col .cl-e"), `events at ${width}`);
    const cut = await s.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cl-col .cl-e span")].filter((x) => x.offsetWidth > 0 && x.scrollWidth > x.clientWidth).map((x) => x.parentElement!.textContent));
    assert.deepEqual(cut, [], `at ${width}`);
    await s.close();
  }
});

test("a call can be joined until it has ended", async () => {
  const s = await open();
  await s.click('.cl-e:has-text("Interview with Sam")');
  assert.equal(await s.page.getAttribute(".cl-pop a", "href"), "https://meet.example.com/def");
  await s.press(".cl-pop", "Escape");
  await s.click('.cl-e:has-text("Coastline Dental")');
  assert.equal(await s.count(".cl-pop a"), 0);
  await s.close();
});

test("a tap on the dimmed page keeps a half typed event; an untouched one closes", async () => {
  const s = await open({ size: PHONE, touch: true });
  const back = () => s.page.evaluate(() => document.querySelector<HTMLElement>(".cl-back")!.click());
  await s.click("[data-act=new]");
  await back();
  assert.equal(await s.count(".cl-pop"), 0, "nothing typed, so it closes");
  await s.click("[data-act=new]");
  await s.fill(".cl-pop [name=title]", "Walk the site");
  await back();
  assert.equal(await value(s, "title"), "Walk the site");
  await s.press(".cl-pop [name=title]", "Escape");
  assert.equal(await s.count(".cl-pop"), 0);
  await s.click("[data-act=new]");
  await back();
  assert.equal(await s.count(".cl-pop"), 0, "what was typed before does not hold the next one open");
  await s.close();
});

test("the part of a night event that falls on the next day says midnight", async () => {
  const s = await open();
  await s.click("[data-act=new]");
  await s.fill(".cl-pop [name=title]", "Night move");
  await s.fill(".cl-pop [name=d0]", "2026-12-17");
  await s.fill(".cl-pop [name=t0]", "22:30");
  await s.press(".cl-pop [name=t0]", "Tab");
  await s.fill(".cl-pop [name=d1]", "2026-12-18");
  await s.fill(".cl-pop [name=t1]", "01:30");
  await s.click(".cl-pop [type=submit]");
  await s.waitFor('.cl-e:has-text("Night move")');
  const times = await s.page.evaluate(() => [...document.querySelectorAll(".cl-col .cl-e")].filter((e) => e.querySelector("b")?.textContent === "Night move").map((e) => e.querySelector("span")!.textContent!));
  assert.equal(times.length, 2);
  assert.match(times[0]!, /10:30/);
  assert.match(times[1]!, /12:00/);
  await s.close();
});

test("a free time is found for the guests, and pressing one sets the event", async () => {
  const s = await open();
  await s.click("[data-act=new]");
  await s.fill(".cl-pop [name=title]", "Vendor call");
  await s.fill(".cl-pop [name=people]", "ana@coastline.example, sam@elsewhere.example");
  await s.click(".cl-pop [data-act=find]");
  await s.waitFor(".cl-slots");
  const [asked] = await acts(s, "calendar.find_time");
  assert.deepEqual((asked!.input as { people: string[] }).people, ["usr_me", "ana@coastline.example", "sam@elsewhere.example"]);
  assert.match(await s.text(".cl-slots"), /Not checked, their calendar is not here: sam@elsewhere\.example/);
  await s.click(".cl-slots [data-act=pick]");
  assert.deepEqual([await value(s, "d0"), await value(s, "t0"), await value(s, "t1"), await value(s, "title")], ["2026-12-18", "10:00", "11:00", "Vendor call"]);
  assert.equal(await s.count(".cl-slots"), 0);
  await s.close();
});

test("a repeating event changes alone, or as a whole series when chosen", async () => {
  const s = await open();
  await s.click('.cl-e:has-text("Plan the week")');
  await s.click("[data-act=edit]");
  assert.equal(await s.count(".cl-pop [name=which][value=one]:checked"), 1);
  await s.click('.cl-pop [name=which][value=all]');
  await s.click(".cl-pop [type=submit]");
  await s.page.waitForFunction(() => !document.querySelector(".cl-pop"));
  const [sent] = await acts(s, "calendar.change");
  assert.match(JSON.stringify(sent), /"whole":true/);
  await s.close();
});
