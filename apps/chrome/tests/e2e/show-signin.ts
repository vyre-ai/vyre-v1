// Records on sign-in pages in a real headless Chromium and says everything that was saved, for the "Show Vyre how" sign-in tests.
import assert from "node:assert/strict";
import { findChromium, launch, site } from "./rig.ts";
import { PORTAL, SECRET, USER, openPanelFor } from "./show-watch.ts";

export const found = await findChromium();
const NAME_FIRST = `<!doctype html><title>Sign in</title><form action="/password"><label for="e">Email</label><input id="e" name="email" type="email"><button type="submit">Next</button></form>`;
const PASSWORD = `<!doctype html><title>Password</title><form action="/in"><label for="p">Password</label><input id="p" type="password"><button type="submit">Sign in</button></form>`;

const SWAP = "const n=document.createElement('input');n.id='p';n.value=p.value;p.replaceWith(n)";
const BOXES = [0, 1, 2, 3, 4, 5]
  .map((i) => `<input id="c${i}" maxlength="1" oninput="this.nextElementSibling.focus()">`)
  .join("");

/** The same boxes, but nothing says that each takes one digit. */
const DIGITS = [1, 2, 3, 4, 5, 6]
  .map(
    (i) => `<input id="c${i}" aria-label="Digit ${i}" inputmode="numeric" oninput="this.nextElementSibling.focus()">`,
  )
  .join("");

type Recording = { steps: { kind: string; url: string; shot: string | null }[] };
export type Page = Awaited<ReturnType<typeof openPanelFor>>;
/** What the test reaches in the extension's worker. */
type Worker = {
  savedUser: number;
  chrome: { storage: { session: { get(k: null): Promise<unknown>; set(v: unknown): Promise<void> } } };
};

/** Record on `path`, let `person` act, and say what was saved: every save that held the username, and the steps and storage at the end. */
export async function record(
  path: string,
  person: (
    page: Page,
    stepSaved: (kind: string) => Promise<void>,
    control: (op: "pause" | "resume") => Promise<void>,
  ) => Promise<void>,
) {
  const s = await site({
    // the password field has no telling name, so once it is shown only the recorder's memory says what it is
    "/portal": PORTAL.replace(
      ' name="password" type="password" autocomplete="current-password"',
      ' type="password"',
    ).replace("<button", '<button type="button" id="show" onclick="p.type=\'text\'">Show password</button><button'),
    "/name": NAME_FIRST,
    "/password": PASSWORD,
    "/swap": PORTAL.replace(
      "<button",
      `<button type="button" id="show" onclick="${SWAP}">Show password</button><button`,
    ),
    "/open": PORTAL.replace('type="password" autocomplete="current-password"', 'type="text"').replace(
      ' name="password"',
      "",
    ),
    "/code": `<!doctype html><title>Code</title><form action="/in"><p>Sent to ${USER}</p><button type="button" id="again">Resend</button><label for="p">Enter the code we texted you</label><input id="p" name="c"><button type="submit">OK</button></form>`,
    "/boxes": `<!doctype html><title>Code</title><form action="/in">${BOXES}<button type="submit">OK</button></form>`,
    "/german": `<!doctype html><title>Code</title><form action="/in"><label for="p">Bestätigungscode</label><input id="p" name="c"><button type="submit">OK</button></form>`,
    "/digits": `<!doctype html><title>Code</title><form action="/in">${DIGITS}<button type="submit">OK</button></form>`,
    "/normal": `<!doctype html><title>Contact</title><style>body{padding-top:200px}</style><label for="n">Name</label><input id="n"><label for="z">Zip code</label><input id="z"><label for="q1">Quantity</label><input id="q1" type="number"><label for="q2">Quantity</label><input id="q2" type="number"><label for="q3">Quantity</label><input id="q3" type="number"><label for="q4">Quantity</label><input id="q4" type="number"><button id="save">Save</button>`,
    "/weiter-german": NAME_FIRST.replace("/password", "/german"),
    "/weiter-digits": NAME_FIRST.replace("/password", "/digits"),
    "/weiter": NAME_FIRST.replace("Next", "Weiter").replace("/password", "/code"),
    "/new": "<title>In</title>in",
    "/in": "<title>In</title>in",
  });
  const r = await launch(found!, { ops: { "agents.list": () => ({ agents: [] }) } });
  try {
    const page = await r.context.newPage();
    await page.goto(`${s.url}${path}`);
    await page.bringToFront();
    const panel = await openPanelFor(r, s.url);
    await panel.waitForSelector(".ch.pg .t", { timeout: 10_000 });
    await panel.click('[data-a="more"]');
    await panel.click("#menu .mi:has-text('Show Vyre how')");
    await panel.click('[data-a="recStart"]');
    await page.waitForSelector("[data-vyre-recbar]", { state: "attached" });
    await r.worker.evaluate((user: string) => {
      const g = globalThis as unknown as Worker;
      const area = g.chrome.storage.session;
      const set = area.set.bind(area);
      g.savedUser = 0;
      area.set = (v: unknown) => {
        if (JSON.stringify(v).includes(user)) g.savedUser++;
        return set(v);
      };
    }, USER);
    const control = async (op: "pause" | "resume") => {
      await panel.click('[data-a="recPause"]');
      await r.worker.evaluate(async (want: boolean) => {
        const area = (globalThis as unknown as Worker).chrome.storage.session;
        while (!JSON.stringify(await area.get(null)).includes(`"paused":${want}`))
          await new Promise((x) => setTimeout(x, 50));
      }, op === "pause");
    };
    const stepSaved = (kind: string) =>
      r.worker.evaluate(async (k: string) => {
        const area = (globalThis as unknown as Worker).chrome.storage.session;
        while (!JSON.stringify(await area.get(null)).includes(`"kind":"${k}"`))
          await new Promise((x) => setTimeout(x, 50));
      }, kind);
    await person(page, stepSaved, control);
    const review = r.context.waitForEvent("page", {
      predicate: (p: { url(): string }) => p.url().includes("/review/review.html"),
    });
    await panel.click('[data-a="recStop"]');
    const shown = await review;
    await shown.waitForSelector(".rstep");
    const words: string[] = await shown.$$eval(".rstep .tx", (e: { textContent: string }[]) =>
      e.map((x) => x.textContent),
    );
    const pictures = (await shown.$$(".rstep .th img")).length;
    const [saves, kept] = await r.worker.evaluate(async () => {
      const g = globalThis as unknown as Worker;
      return [g.savedUser, JSON.stringify(await g.chrome.storage.session.get(null))];
    });
    const steps = Object.values(JSON.parse(kept)["vyre.recs"] as Record<string, Recording>)[0]!.steps;
    // an address holds it as sam%40northwind.example
    return { saves, words, pictures, kept: decodeURIComponent(kept.replace(/%(?![0-9a-f]{2})/gi, "%25")), steps };
  } finally {
    await r.close();
    await s.close();
  }
}

/** Everything a finished recording kept, without the username, the password or the code, and with no picture but of an ordinary page. */
export function clean(got: Awaited<ReturnType<typeof record>>, ...never: string[]) {
  for (const word of [USER, SECRET, ...never]) assert.equal(got.kept.includes(word), false, `${word} is not kept`);
  assert.deepEqual(
    got.steps.filter((s) => s.shot).map((s) => s.url),
    [],
    "no picture",
  );
}
export const signIn = async (page: Page) => {
  await page.click("button[type=submit]");
  await page.waitForURL(/\/(new|in)/);
};
