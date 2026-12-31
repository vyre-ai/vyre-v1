#!/usr/bin/env node
// The no-dead-buttons gate. Boots the real app (the production web export on a booted daemon, the shots harness), serves it under the desktop app's real CSP, visits every place and every state a click opens,
// clicks every interactive element from a fresh state and fails when a click changes nothing a person could see within 1.5 s. Run it on WebKit (the Mac app's engine) and on Chromium.
//   node scripts/click/dead-buttons.mjs --dist apps/app/dist [--browser webkit|chromium] [--csp tauri|none] [--spaces personal,team] [--out shots-out/dead-buttons] [--workers 4]
//        [--front (the 2.0 screens)] [--phone] [--as owner,member,guest (team only)] [--max-screens 40] [--places home,chat,...] [--update-baseline] [--no-gate]
// Exit 1 when a DEAD element is not in scripts/click/dead-baseline.json (empty by decision: there is no allowlist). There is no opt-out attribute: scripts/lint/no-noop-opt-out.ts fails any data-noop-ok. A container with role list, listbox, grid, tree, tablist, menu, radiogroup, toolbar, table or region that only holds focus for arrow keys is not a click target (its items are); everything else focusable is.
import { ownAgent } from "../../fixtures/own-agent.ts";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../shots/lib.mjs";
import { bootFreshSpace, claimOnEdge, edge } from "../../apps/app/tests/real-app-harness.test.ts";
import { createCapCaller } from "../../client/src/gateway/index.ts";
import { routes } from "../../generated/routes.ts";
import * as P from "./page-side.mjs";
import { unproven, v2PlaceOf, v2Seeds, isOld } from "./v2-places.mjs";
import { joinAs } from "./v2-people.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)),
  REPO = path.resolve(HERE, "../..");
export const BASELINE = path.join(HERE, "dead-baseline.json");
const WINDOW_MS = 1500;
const CLOSERS =
  /^(cancel|close|dismiss|done|ok|got it|not now|later|no thanks|back|x|skip|maybe later|never mind|hide)$/i;
const RISKY =
  /sign out|log out|logout|delete space|wipe|erase everything|reset (everything|space)|leave (space|team)|close account|delete account/i;
const READ_CALL =
  /\/(list|list_by_contact|get|recent|learned|search|read|query|counts?|nav|me|options|status|tree|preview|sign_in_options)(\/|$|_)|\/(list|get|recent|learned)[a-z_]*$/;
const CHROME = /^(title-|rail-|tab-|space-tile|tab-strip)/;
const PLACES = ["home", "chat", "mail", "records", "files", "sites", "automations", "vault", "settings", "console"];

/** The directives Tauri leaves alone (tauri.conf.json app.security.dangerousDisableAssetCspModification); every other of style-src and script-src gets Tauri's nonce, which makes the browser ignore 'unsafe-inline' there. */
export function untouchedDirectives() {
  const conf = JSON.parse(fs.readFileSync(path.join(REPO, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
  const flag = conf.app.security.dangerousDisableAssetCspModification;
  return flag === true ? ["style-src", "script-src"] : Array.isArray(flag) ? flag : [];
}

/** The CSP the Mac app ships (tauri.conf.json app.security.csp) as the webview applies it. */
export function tauriCsp(nonce) {
  const conf = JSON.parse(fs.readFileSync(path.join(REPO, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
  const csp = conf.app.security.csp;
  const keep = untouchedDirectives();
  return csp
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const [name, ...vals] = d.split(/\s+/);
      if ((name === "style-src" || name === "script-src") && !keep.includes(name))
        return `${name} ${vals.filter((v) => v !== "'unsafe-inline'").join(" ")} 'nonce-${nonce}'`;
      return d;
    })
    .join("; ");
}

/** Hash ids collapse to `*`, so one record stands for every record and the crawl visits each kind of screen once. */
export function screenKey(url) {
  const u = new URL(url);
  const h = u.hash
    .replace(/^#/, "")
    .split("&")
    .filter(Boolean)
    .map((kv) => {
      const [k, v = ""] = kv.split("=");
      const dv = decodeURIComponent(v);
      if (k === "subject") return `${k}=${dv.split(":")[0]}:*`;
      if (/^[a-z]{2,6}_[A-Za-z0-9]{4,}$|^[0-9a-f-]{12,}$|^[0-9]+$/.test(dv)) return `${k}=*`;
      return `${k}=${dv}`;
    })
    .join("&");
  return `${u.pathname.replace(/\/[a-z]{2,6}_[A-Za-z0-9]{4,}/g, "/*")}${h ? `#${h}` : ""}`;
}

class HarnessError extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* Only for how long things take; never the time of day. */
const now = () => performance.now();
const slug = (s) =>
  s
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
    .toLowerCase();

async function newWorker(browser, origin, session, nonce, csp, shotDir, spaceName, snapshot, phone) {
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: Boolean(phone),
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "vyre.session.v1", value: session }] }] },
    acceptDownloads: true,
  });
  await ctx.addInitScript(P.install);
  // Every load starts from the same state: the app keeps its open tabs, last place and selections in localStorage, and a replay must not inherit what an earlier click left there.
  await ctx.addInitScript((snap) => {
    try {
      const first = location.search.includes("firstrun=1"); // the first-run state: the onboarding a new owner meets, before anything is dismissed
      for (const k of Object.keys(localStorage)) if (k !== "vyre.session.v1") localStorage.removeItem(k);
      sessionStorage.clear();
      if (!first) for (const [k, v] of Object.entries(snap)) if (k !== "vyre.session.v1") localStorage.setItem(k, v);
    } catch {
      /* storage blocked */
    }
  }, snapshot);
  if (csp === "tauri") {
    await ctx.route(
      (u) =>
        u.origin === origin &&
        !/\.[a-z0-9]{2,5}$/i.test(u.pathname) &&
        !u.pathname.startsWith("/v1/") &&
        !u.pathname.startsWith("/sync/"),
      async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const res = await route.fetch();
        let body = await res.text();
        const keep = untouchedDirectives();
        body = body.replace(/<(script|style)(\s|>)/g, (m, tag, rest) =>
          keep.includes(`${tag}-src`) ? m : `<${tag} nonce="${nonce}"${rest}`,
        );
        await route.fulfill({
          response: res,
          body,
          headers: { ...res.headers(), "content-security-policy": tauriCsp(nonce) },
        });
      },
    );
  }
  const w = { ctx, page: await ctx.newPage(), net: [], logs: [], events: [], origin, shotDir, spaceName };
  const pg = w.page;
  pg.setDefaultTimeout(10000);
  w.inflight = new Map();
  const started = new WeakMap();
  pg.on("request", (r) => {
    const p = new URL(r.url()).pathname;
    if (!p.startsWith("/v1/") && !p.startsWith("/sync/")) return;
    started.set(r, now());
    w.inflight.set(r, now());
  });
  pg.on("requestfinished", (r) => w.inflight.delete(r));
  pg.on("requestfailed", (r) => w.inflight.delete(r));
  pg.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/v1/") || u.pathname.startsWith("/sync/")) {
      const e = { m: r.request().method(), p: u.pathname, s: r.status(), t: now(), at: started.get(r.request()) ?? now(), body: "" };
      w.net.push(e);
      if (e.s >= 400)
        void r
          .text()
          .then((b) => {
            e.body = b.slice(0, 160);
          })
          .catch(() => undefined);
    }
  });
  pg.on("requestfailed", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/v1/") || u.pathname.startsWith("/sync/"))
      w.net.push({
        m: r.method(),
        p: u.pathname,
        s: 0,
        t: now(),
        body: `request failed: ${r.failure()?.errorText ?? ""}`,
      });
  });
  pg.on("console", (m) => {
    if (m.type() === "error") {
      const t = m.text().slice(0, 240);
      w.logs.push({ t: now(), text: t });
      if (/Refused to|Content Security Policy/.test(t)) (w.cspMsgs ??= new Set()).add(t);
    }
  });
  pg.on("pageerror", (e) => w.logs.push({ t: now(), text: `pageerror ${e.message.slice(0, 240)}` }));
  pg.on("dialog", (d) => {
    w.events.push({ t: now(), k: "native-dialog" });
    void d.dismiss().catch(() => undefined);
  });
  pg.on("filechooser", () => w.events.push({ t: now(), k: "filechooser" }));
  pg.on("download", () => w.events.push({ t: now(), k: "download" }));
  ctx.on("page", (p) => {
    if (p !== pg) {
      w.events.push({ t: now(), k: "popup" });
      void p.close().catch(() => undefined);
    }
  });
  return w;
}

async function settle(w, max = 6000) {
  const pg = w.page;
  await pg
    .locator(P.FRAME)
    .first()
    .waitFor({ timeout: 20000 })
    .catch(() => undefined);
  const t0 = now();
  for (;;) {
    const s = await pg.evaluate(P.poll).catch(() => null);
    if (!s || s.now - s.lastMut > 300 || now() - t0 > max) break;
    await sleep(120);
  }
}

/** Set by crawl(): where a screen that loaded into the failure panel is recorded, with the calls the Space refused while it loaded. */
async function load(w, url) {
  const t0 = now();
  await load1(w, url);
  const panel = await w.page.evaluate(P.errorPanel).catch(() => null);
  if (panel) {
    const up = await fetch(`${w.origin}/healthz`).then(
      (r) => r.ok,
      () => false,
    );
    if (!up)
      throw new HarnessError(
        `the daemon is not answering /healthz (${w.spaceName} Space) while ${url} showed the failure panel: this run is invalid, not a product finding (the daemon was killed or crashed; check the Mac for a stray pkill and the daemon's stderr above)`,
      );
  }
  if (panel && w.onLoadError) {
    await sleep(300);
    w.onLoadError({
      url,
      panel,
      calls: w.net.filter((n) => n.t >= t0 && (n.s >= 400 || n.s === 0)).map((n) => `${n.s} ${n.m} ${n.p} ${n.body}`),
      logs: w.logs
        .filter((l) => l.t >= t0)
        .map((l) => l.text)
        .slice(0, 4),
    });
  }
}
async function load1(w, url) {
  w.cspSeen ??= new Set();
  await w.page.goto("about:blank").catch(() => undefined);
  await w.page.goto(url, { waitUntil: "load", timeout: 60000 }).catch(() => undefined);
  w.clicksSinceLoad = 0;
  await settle(w);
}

/** Replays the clicks that got to a state (a menu open, a dialog up) from a fresh load of its screen. Returns false when the path no longer leads there. */
async function replay(w, unit) {
  await load(w, unit.url);
  for (let n = 0; n < unit.steps.length; n++) {
    const st = unit.steps[n];
    const scope = n === 0 ? null : "[data-dbg-added]";
    const els = await w.page.evaluate(P.enumerate, scope);
    const same = els.filter((e) => e.label === st.label && e.sel === st.sel);
    const el = same[st.nth] ?? els.find((e) => e.label === st.label);
    if (!el) return false;
    await w.page.evaluate(P.clearMarks);
    const pt = await w.page.evaluate(P.pointFor, [el.i, P.FRAME]);
    if (!pt || pt.x == null) return false;
    await w.page.evaluate(P.arm, [el.i, null]);
    await w.page.mouse.click(pt.x, pt.y);
    w.clicksSinceLoad = (w.clicksSinceLoad ?? 0) + 1;
    await sleep(350);
    await settle(w, 2500);
    await w.page.evaluate(P.markAdded);
  }
  return true;
}

/** One click, judged. */
export const rescued = { layers: 0, waits: [], again: 0 };

/**
 * An element that cannot be pressed gets one fair second look, and only for two reasons the page itself gives:
 *  - the shell is not on screen (the app is swapping in a place): wait for the shell's own signal and say how long it took;
 *  - a layer (dialog, menu, backdrop) covers it AND this crawl has clicked since it loaded the page, so the layer is one the checker's own click opened: press Escape, count it and print it.
 * A layer still there after Escape, or one covering the page when nothing has been clicked since the load, is a failure of its own kind: a stuck layer is what a person hits. Anything else that covers a button stays a failure.
 */
export async function rescue(w, el, pt) {
  const pg = w.page;
  if (pt.x != null || pt.gone || pt.behind) return { pt };
  if (pt.splash) {
    // the launch frame or the Space's loading skeleton is over the page: wait for its own signal to go, and say how long it took
    const t0 = now();
    await pg
      .getByTestId(pt.splash)
      .waitFor({ state: "detached", timeout: 20000 })
      .catch(() => undefined);
    const ms = now() - t0;
    rescued.waits.push(ms);
    console.log(`  waited ${ms} ms for the ${pt.splash} to go before pressing "${el.label}"`);
    const again = await pg.evaluate(P.pointFor, [el.i, P.FRAME]);
    if (again.splash) return { pt: { ...again, stuck: `the ${again.splash} never went away (20 s)` } };
    return { pt: again };
  }
  if (!pt.shell) {
    const t0 = now();
    await pg
      .locator(P.FRAME)
      .first()
      .waitFor({ timeout: 20000 })
      .catch(() => undefined);
    await settle(w);
    const ms = now() - t0;
    rescued.waits.push(ms);
    console.log(`  waited ${ms} ms for the shell before pressing "${el.label}" (it was not on screen)`);
    return { pt: await pg.evaluate(P.pointFor, [el.i, P.FRAME]) };
  }
  if (!pt.layer) return { pt };
  if ((w.clicksSinceLoad ?? 0) === 0)
    return { pt: { ...pt, stuck: "a layer covers the page and nothing was opened: a stuck invisible layer" } };
  rescued.layers++;
  console.log(`  behind a layer the checker opened: "${el.label}" (${pt.cover.slice(0, 40)}); pressing Escape`);
  await pg.keyboard.press("Escape");
  await sleep(250);
  const again = await pg.evaluate(P.pointFor, [el.i, P.FRAME]);
  if (again.x == null && again.layer && !again.gone) return { pt: { ...again, stuck: "the layer stays after Escape" } };
  return { pt: again };
}

export async function click(w, el, ovSel, closer) {
  const pg = w.page;
  let pt = await pg.evaluate(P.pointFor, [el.i, P.FRAME]);
  w.clicksSinceLoad ??= 0;
  const behind = await rescue(w, el, pt);
  pt = behind.pt;
  w.clicksSinceLoad++;
  if (pt.gone) return { gone: true };
  if (pt.behind) return { skipped: "under a full page on the phone", dead: false, cause: "" };
  if (pt.x == null)
    return {
      skipped: pt.kids ? "covered by its own children" : null,
      dead: !pt.kids,
      cause: pt.kids
        ? ""
        : pt.stuck
          ? `stuck layer: ${pt.stuck} (${pt.cover || "an empty layer"})`
          : `covered: a person's pointer lands on ${pt.cover || "another element"}, never on the button`,
    };
  return press(w, pt, el, ovSel, closer);
}

/**
 * A button that did nothing is tried once more before it is called dead: a busy machine answers late, and a screen still
 * arranging itself can lose a press. The try is one press on the screen opened fresh, so a button that only works on a
 * second press stays dead. A refused call or a logged error is an answer, and is not tried again.
 */
export async function judged(w, el, ovSel, closer, reopen) {
  const pg = w.page;
  const first = await click(w, el, ovSel, closer);
  if (!first.dead || !first.cause.startsWith("nothing happened")) return first;
  await sleep(500);
  await settle(w, 3000);
  const late = await pg.evaluate(P.poll).catch(() => null);
  const came = (late?.fx ?? []).filter((f) => f !== "url" && !(f === "ovclose" && !closer));
  if (came.length) {
    console.log(`  "${el.label}" answered late`);
    const opened = await pg.evaluate(P.markAdded).catch(() => 0);
    return { alive: true, fx: came, url: pg.url(), navigated: false, opened };
  }
  if (!(await reopen())) return first;
  await sleep(500);
  await settle(w, 3000);
  const second = await click(w, el, ovSel, closer);
  if (second.dead || second.skipped || second.gone) return first;
  rescued.again++;
  console.log(`  "${el.label}" did nothing the first time and worked on the screen opened again`);
  return second;
}

async function press(w, pt, el, ovSel, closer) {
  const pg = w.page;
  w.before = await pg.evaluate(P.failureSigns).catch(() => null);
  const t0 = now();
  w.pressAt = t0;
  w.net.length = 0;
  w.logs.length = 0;
  w.events.length = 0;
  await pg.evaluate(P.arm, [el.i, ovSel]);
  const urlBefore = pg.url();
  await pg.mouse.click(pt.x, pt.y);
  let res = null,
    fx = new Set();
  const seen = new Set();
  for (;;) {
    res = await pg.evaluate(P.poll).catch(() => null);
    if (!res) {
      fx.add("nav");
      break;
    } // the page itself went away (a navigation): that is an effect
    for (const f of res.fx) fx.add(f);
    for (const e of w.events) fx.add(e.k);
    const real = [...fx].filter((f) => f !== "url" && (f !== "ovclose" || closer)); // a changed address alone is not something a person sees: New folder wrote one that nothing read
    if (real.length) {
      if (!seen.size) {
        seen.add(1);
        await sleep(160);
        continue;
      } // let a menu or dialog finish opening so its items can be read
      break;
    }
    if (now() - t0 > WINDOW_MS) break;
    await sleep(100);
  }
  const url = pg.url();
  const nets = w.net.filter((n) => n.t >= t0);
  const fail = nets.find((n) => n.s >= 400);
  const ok = nets.find((n) => n.m !== "GET" && n.s < 400 && !READ_CALL.test(n.p)); // the app polls reads (chat/recent, connections/list) all the time; only a write the click could have caused counts
  const logs = w.logs.filter((l) => l.t >= t0).map((l) => l.text);
  const ev = res?.ev ?? [];
  const effective = [...fx].filter((f) => f !== "url" && !(f === "ovclose" && !closer));
  const alive = effective.length > 0;
  if (alive) {
    const opened = await pg.evaluate(P.markAdded).catch(() => 0);
    return { alive: true, fx: effective, url, navigated: url !== urlBefore, opened };
  }
  if (ok)
    return {
      alive: true,
      quiet: true,
      fx: ["call"],
      url,
      navigated: false,
      opened: 0,
      note: `${ok.m} ${ok.p} ${ok.s} with nothing visible changing`,
    };
  const cause = fail
    ? `silent failure: ${fail.s} ${fail.m} ${fail.p} ${fail.body}`
    : logs.length
      ? `console error: ${logs[0]}`
      : ev.length
        ? `page event: ${ev[0]}`
        : "nothing happened: no handler, or a handler that changes nothing a person can see";
  return { dead: true, cause, url };
}

/** What the press opened, looked at once the calls it made have answered: calls the server refused, and failure words (or an emptied main area) that were not there before. It runs after the dead judgement, so it never changes it. */
async function aftermath(w) {
  const before = w.before ?? { texts: [], empty: false };
  const seen = new Map(); // failure line -> most times on screen at once
  let empty = false;
  const look = async () => {
    const seenNow = await w.page.evaluate(P.failureSigns).catch(() => null);
    if (!seenNow) return;
    const n = new Map();
    for (const t of seenNow.texts) n.set(t, (n.get(t) ?? 0) + 1);
    for (const [t, c] of n) seen.set(t, Math.max(c, seen.get(t) ?? 0));
    empty = seenNow.empty; // only the last look counts: a screen still loading is not an empty one
  };
  await look(); // a toast may be gone later
  const t0 = now();
  await sleep(200);
  // long polls never finish, so the wait has a ceiling
  while (now() - t0 < 3000 && [...w.inflight.values()].some((at) => at >= w.pressAt)) await sleep(100);
  await sleep(150);
  await settle(w, 2500);
  await look();
  const texts = [...seen].filter(([t, c]) => c > before.texts.filter((x) => x === t).length).map(([t]) => t);
  if (empty && !before.empty) texts.push("(the main area is empty)");
  const refused = w.net
    .filter((n) => n.s >= 400 && n.at >= w.pressAt)
    .map((n) => ({ status: n.s, method: n.m, call: n.p, body: n.body }));
  return { texts, refused };
}

async function shotDead(w, el, name) {
  fs.mkdirSync(w.shotDir, { recursive: true });
  const f = path.join(w.shotDir, `${name}.png`);
  await w.page.evaluate(P_outline, el.i).catch(() => undefined);
  await w.page.screenshot({ path: f }).catch(() => undefined);
  return f;
}
const P_outline = (i) => {
  const e = document.querySelector(`[data-dbg-i="${i}"]`);
  if (e) {
    e.style.outline = "3px solid #ff2d55";
    e.style.outlineOffset = "2px";
  }
};

export async function crawl({ browser, space, name, web, csp, workers, maxScreens, maxMinutes, places, out, log, front, phone }) {
  const nonce = Buffer.from(String(Math.random()))
    .toString("base64")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 16);
  const ws = [];
  for (let i = 0; i < workers; i++)
    ws.push(
      await newWorker(
        browser,
        web.origin,
        space.session,
        nonce,
        csp,
        path.join(out, "shots", name),
        name,
        space.snapshot, phone),
    );
  for (const w of ws)
    w.onLoadError = (e) => loadErrors.push({ space: name, screen: screenKey(e.url), ...e, url: undefined });
  // the place a screen is counted under; on the 2.0 walk an old page has none and is not followed
  const placeOf = front ? v2PlaceOf : (u) => new URL(u).pathname.split("/")[1] || "home";
  const seedUrls = front
    ? v2Seeds(web.origin, space.made)
    : [`${web.origin}/home?firstrun=1`, ...places.map((p) => `${web.origin}/${p}`)];
  const queue = seedUrls.map((url) => ({
    url,
    steps: [],
    depth: 0,
    place: new URL(url).search.includes("firstrun") ? "onboarding" : placeOf(url),
  }));
  const screens = new Map(); // screenKey -> true
  const perPlace = new Map();
  const dead = [],
    quiet = [],
    disabled = [],
    skipped = [],
    current = [],
    refused = [],
    failed = [],
    loadErrors = [],
    old = [],
    stats = { clicks: 0, screens: 0, units: 0, noop: 0, cspViolations: 0, unvisited: 0 };
  const sigCount = new Map();
  const cspSeen = new Set();
  const chromeDone = new Set();
  let active = 0;
  let harnessError = null;
  const deadline = now() + maxMinutes * 60000;
  const stateUnits = new Map();
  const pending = [];

  const record = (list, unit, el, extra) =>
    list.push({
      space: name,
      place: unit.place,
      screen: screenKey(unit.url),
      path: unit.steps.map((s) => s.label),
      label: el.label || `(${el.tag}${el.role ? ` role=${el.role}` : ""}${el.testid ? ` ${el.testid}` : ""})`,
      selector: el.sel,
      ...extra,
    });

  async function runUnit(w, unit) {
    stats.units++;
    const ok = await replay(w, unit);
    if (!ok) {
      skipped.push({
        space: name,
        place: unit.place,
        screen: screenKey(unit.url),
        path: unit.steps.map((s) => s.label),
        why: "path no longer reachable",
      });
      return;
    }
    const scope = unit.steps.length ? "[data-dbg-added]" : null;
    let els = await w.page.evaluate(P.enumerate, scope);
    if (scope && !els.length) return;
    // A dialog: fill what a person would, and see whether the primary action stays disabled.
    let typed = false;
    if (scope) {
      const f = await w.page.evaluate(P.fillOverlay);
      if (f.filled) {
        typed = true;
        await sleep(350);
        els = await w.page.evaluate(P.enumerate, scope);
      }
    }
    for (const e of els)
      if (e.disabled)
        record(disabled, unit, e, {
          note: scope ? "disabled in an open menu or dialog after every field is filled" : "disabled on screen",
        });
    const cand = [];
    const counts = new Map();
    for (const e of els) {
      if (e.disabled) continue;
      if (e.selected) {
        record(current, unit, e, {
          note: "already the current choice (aria-selected, aria-pressed or aria-current set)",
        });
        continue;
      } // pressing the current choice again may do nothing
      if (!scope && CHROME.test(e.testid)) {
        const c = e.testid.replace(/-selected$/, "");
        if (chromeDone.has(c)) continue;
        chromeDone.add(c);
      }
      if (RISKY.test(e.label)) {
        skipped.push({
          space: name,
          place: unit.place,
          screen: screenKey(unit.url),
          path: unit.steps.map((s) => s.label),
          label: e.label,
          why: "ends the session or the Space; its confirm is not clicked",
        });
        continue;
      }
      if (e.href && /^(mailto:|tel:|sms:)/.test(e.href)) continue;
      const sig = `${unit.place}|${scope ? "ov" : "top"}|${e.role}|${e.testid}|${e.sel}`;
      const n = (counts.get(sig) ?? 0) + 1;
      counts.set(sig, n);
      if (n > 3) continue;
      cand.push(e);
    }
    const cap = scope ? 40 : 90;
    let dirty = false;
    // The screen opened again, with the element found on it anew.
    const reopen = async (e) => {
      if (!(await replay(w, unit))) return false;
      const find = async () =>
        (await w.page.evaluate(P.enumerate, scope)).find((x) => x.label === e.label && x.sel === e.sel) ?? null;
      let match = await find();
      // a reopened dialog is empty: a button that was on only once the boxes were filled needs them filled again
      if (scope && match?.disabled && (await w.page.evaluate(P.fillOverlay)).filled) {
        await sleep(350);
        match = await find();
      }
      if (!match) return null;
      Object.assign(e, { i: match.i });
      return true;
    };
    for (const e of cand.slice(0, cap)) {
      if (dirty) {
        const found = await reopen(e);
        if (found === false) break;
        if (!found) continue;
        dirty = false;
      }
      const closer = CLOSERS.test(e.label);
      stats.clicks++;
      const r = await judged(w, e, scope, closer, () => reopen(e));
      for (const v of await w.page
        .evaluate(() => (window.__dbg ? window.__dbg.ev.filter((s) => s.startsWith("csp ")) : []))
        .catch(() => []))
        if (!cspSeen.has(v)) {
          cspSeen.add(v);
          stats.cspViolations++;
        }
      if (r.gone) {
        dirty = true;
        continue;
      }
      if (r.skipped) continue;
      const a = await aftermath(w);
      if (a.refused.length || a.texts.length) {
        const shot = path.join(w.shotDir, `failing-${unit.place}-${slug(e.label || e.sel)}-${stats.clicks}.png`);
        fs.mkdirSync(w.shotDir, { recursive: true });
        const taken = await w.page.screenshot({ path: shot }).then(() => shot, () => "");
        const extra = { after: screenKey(w.page.url()), typed, shot: taken };
        for (const x of a.refused) record(refused, unit, e, { ...extra, ...x });
        if (a.texts.length) record(failed, unit, e, { ...extra, texts: a.texts, refused: a.refused });
      }
      if (r.dead) {
        const shot = await shotDead(
          w,
          e,
          `${unit.place}-${slug(screenKey(unit.url))}-${slug(e.label || e.sel)}-${stats.clicks}`,
        );
        record(dead, unit, e, { cause: r.cause, shot, rect: e.rect });
        dirty = true; // the second try opened the screen again, which numbers its buttons anew
        continue;
      }
      if (r.quiet) record(quiet, unit, e, { note: r.note });
      dirty = true;
      if (r.navigated || (r.url && new URL(r.url).origin !== w.origin)) {
        if (new URL(r.url).origin === w.origin) {
          const key = screenKey(r.url);
          const k = placeOf(r.url);
          if (front && isOld(r.url, w.origin)) old.push({ space: name, screen: screenKey(unit.url), label: e.label, to: screenKey(r.url) });
          if (k !== null && !screens.has(key) && (perPlace.get(k) ?? 0) < maxScreens && screens.size < maxScreens * 12) {
            screens.set(key, true);
            perPlace.set(k, (perPlace.get(k) ?? 0) + 1);
            stats.screens++;
            pending.push({ url: r.url, steps: [], depth: 0, place: k });
          }
        }
        dirty = true;
      } else if (r.opened && unit.steps.length < 2) {
        const same = await w.page.evaluate(P.enumerate, "[data-dbg-added]");
        if (same.length) {
          const nth = els.filter((x) => x.label === e.label && x.sel === e.sel).findIndex((x) => x.i === e.i);
          pending.push({
            url: unit.url,
            steps: [...unit.steps, { label: e.label, sel: e.sel, nth: Math.max(0, nth) }],
            depth: unit.depth + 1,
            place: unit.place,
          });
        }
      }
    }
  }

  const runWorker = async (w) => {
    for (;;) {
      if (now() > deadline) {
        stats.unvisited += pending.length + queue.length;
        if (pending.length || queue.length)
          log(`time budget spent: ${pending.length + queue.length} states not visited`);
        pending.length = 0;
        queue.length = 0;
      }
      const unit = queue.shift() ?? pending.shift();
      if (unit && unit.steps.length) {
        const n = (stateUnits.get(unit.place) ?? 0) + 1;
        stateUnits.set(unit.place, n);
        if (n > 60) continue;
      }
      if (!unit) {
        if (active === 0) return;
        await sleep(200);
        continue;
      }
      active++;
      const key = unit.steps.length ? null : screenKey(unit.url);
      if (key) {
        if (screens.get(key) === "done") {
          active--;
          continue;
        }
        screens.set(key, "done");
      }
      try {
        await runUnit(w, unit);
      } catch (e) {
        if (e instanceof HarnessError) {
          harnessError = e;
          queue.length = 0;
          pending.length = 0;
          log(`HARNESS: ${e.message}`);
          active--;
          return;
        }
        log(
          `unit failed ${screenKey(unit.url)} ${unit.steps.map((s) => s.label).join(">")}: ${String(e).slice(0, 160)}`,
        );
        skipped.push({
          space: name,
          place: unit.place,
          screen: screenKey(unit.url),
          path: unit.steps.map((s) => s.label),
          why: `crawl error: ${String(e).slice(0, 120)}`,
        });
      }
      active--;
      try {
        fs.writeFileSync(
          path.join(out, `partial-${name}.json`),
          JSON.stringify({ dead, quiet, disabled, skipped, current, refused, failed, loadErrors, stats }),
        );
      } catch {
        /* the crawl goes on */
      }
      log(
        `${name} ${unit.place} ${screenKey(unit.url)}${unit.steps.length ? ` > ${unit.steps.map((s) => s.label).join(" > ")}` : ""}: ${stats.clicks} clicks, ${dead.length} dead`,
      );
    }
  };
  for (const u of queue) screens.set(screenKey(u.url), true);
  await Promise.all(ws.map((w) => runWorker(w)));
  for (const w of ws) await w.ctx.close().catch(() => undefined);
  if (harnessError) throw harnessError;
  const cspList = [...new Set(ws.flatMap((w) => [...(w.cspMsgs ?? [])]))];
  stats.cspViolations = cspList.length;
  return { old, csp: cspList, dead, quiet, disabled, skipped, current, refused, failed, loadErrors, stats };
}

/** The baseline key of a dead element: the same element on the same screen is the same entry from run to run. */
export const deadKey = (d) => `${d.space}|${d.place}|${d.screen}|${d.path.join(">")}|${d.label}|${d.selector}`;

const RANK = (d) =>
  d.path.length ? 2 : /add|new|create|send|save|connect|invite|import|upload|start|run/i.test(d.label) ? 0 : 1;

export function reportMd(all, meta) {
  const lines = [
    `# Dead buttons (${meta.browser}, csp ${meta.csp})`,
    "",
    `${all.dead.length} DEAD, ${all.quiet.length} quiet (a call went out, nothing visible changed), ${all.disabled.length} disabled, ${all.skipped.length} skipped. ${all.stats.clicks} clicks over ${all.stats.units} states.`,
    "",
  ];
  const by = new Map();
  for (const d of all.dead) by.set(d.place, (by.get(d.place) ?? 0) + 1);
  lines.push(
    `Per place: ${[...by].map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`,
    "",
    "## DEAD",
    "",
    "| space | place | screen | label | path | selector | shot | cause |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const d of [...all.dead].sort((a, b) => RANK(a) - RANK(b)))
    lines.push(
      `| ${d.space} | ${d.place} | ${d.screen} | ${d.label.replace(/\|/g, "/")} | ${d.path.join(" > ")} | ${d.selector.replace(/\|/g, "/")} | ${d.shot ?? ""} | ${d.cause.replace(/\|/g, "/")} |`,
    );
  const cover = new Map();
  for (const d of all.dead) {
    const m = /lands on (\S+)/.exec(d.cause);
    const k = m ? m[1] : "not covered";
    cover.set(k, (cover.get(k) ?? 0) + 1);
  }
  lines.push(
    "",
    "## DEAD by covering element",
    "",
    ...[...cover].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`),
  );
  lines.push("", "## CSP violations (the desktop app blocks these)", "", ...all.csp.map((c) => `- ${c}`));
  lines.push("", "## Screens that loaded into the failure panel", "");
  for (const e of all.loadErrors)
    lines.push(
      `- ${e.space} ${e.screen}: ${e.panel}\n  calls: ${e.calls.join(" | ") || "(none refused; look at the page errors)"}\n  page errors: ${e.logs.join(" | ") || "(none)"}`,
    );
  lines.push("", "## Current (already the chosen option, not counted as dead)", "");
  for (const d of all.current) lines.push(`- ${d.space} ${d.place} ${d.screen} "${d.label}"`);
  lines.push("", "## Quiet", "");
  for (const d of all.quiet)
    lines.push(`- ${d.space} ${d.place} ${d.screen} ${d.path.join(" > ")} "${d.label}": ${d.note}`);
  lines.push("", "## Disabled", "");
  for (const d of all.disabled)
    lines.push(`- ${d.space} ${d.place} ${d.screen} ${d.path.join(" > ")} "${d.label}": ${d.note}`);
  const cell = (v) =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .replace(/\|/g, "/");
  const who = (d) =>
    `| ${d.space} | ${d.screen} | ${cell(d.path.join(" > "))} | ${cell(d.label)}${d.typed ? " (boxes filled with test words)" : ""} |`;
  lines.push(
    "",
    "## Presses the server refused",
    "",
    `${all.refused.length} refusals. By call:`,
    "",
    ...[...Map.groupBy(all.refused, (d) => `${d.status} ${d.method} ${d.call}`)]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([k, v]) => `- ${k}: ${v.length}`),
    "",
    "| space | screen | path | button | status | method | call | answer | screen after | shot |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...all.refused.map(
      (d) => `${who(d)} ${d.status} | ${d.method} | ${d.call} | ${cell(d.body)} | ${d.after} | ${d.shot} |`,
    ),
    "",
    "## Presses that show a failure",
    "",
    `${all.failed.length} presses.`,
    "",
    "| space | screen | path | button | seen | screen after | shot |",
    "|---|---|---|---|---|---|---|",
    ...all.failed.map((d) => `${who(d)} ${cell(d.texts.join(" / "))} | ${d.after} | ${d.shot} |`),
  );
  return `${lines.join("\n")}\n`;
}

/** What a person has after a first day: a project with a file, a chat with a message, an automation. Each is best effort; a refusal is logged and the crawl goes on with what exists. */
async function seed(web, session, log) {
  const made = {};
  const token = JSON.parse(session).sessions[web.origin].token;
  const api = createCapCaller({ baseUrl: web.origin, token: () => token, routes: async () => routes });
  const tries = [
    async () => {
      const p = await api("projects.create", { type: "project", title: "Release plan", idempotencyKey: "dead.p1" });
      made.project = p.id;
      await api("files.create", {
        folderId: p.folderId,
        name: "notes.md",
        content: { text: "# Notes\nFirst draft." },
        idempotencyKey: "dead.f1",
      });
    },
    async () => {
      const c = await api("chat.start", {
        kind: "chat",
        agentIds: [],
        title: "Welcome chat",
        first: "Hello from the crawl",
      });
      made.chat = c?.thread?.id;
      log(`seeded chat ${made.chat ?? ""}`);
    },
    async () => {
      await api("automations.create", { name: "Weekly summary", idempotencyKey: "dead.a1" });
    },
    async () => {
      await api("records.create", { type: "contact", fields: { name: "Ada Lovelace" }, idempotencyKey: "dead.r1" });
    },
  ];
  for (const t of tries) {
    try {
      await t();
    } catch (e) {
      log(`seed step refused: ${String(e?.message ?? e).slice(0, 140)}`);
    }
  }
  return made;
}

/** The owner claim makes keys (a slow Argon2 in the page), and a hosted Linux WebKit has taken over 30 s for it. The claim is not what is under test, so it runs in Chromium when one is installed (the real-app steps use it in the same job) and the session it makes is carried into the engine under test. On failure the page's text, console and a screenshot are saved and printed, so a CI run says what it saw. */
async function sessionFor(kind, web, space, browser, out) {
  let claimer = browser,
    own = null;
  try {
    const pw = await import("playwright-core");
    own = await (pw.default ?? pw).chromium.launch({ args: ["--no-sandbox"] });
    claimer = own;
  } catch {
    /* no Chromium here: the engine under test claims */
  }
  const ctx = await claimer.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => {
    if (m.type() === "error") logs.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => logs.push(`pageerror ${e.message.slice(0, 200)}`));
  try {
    // welcome=0: the plain claim form, filled as test/walk-kit.ts fills it. The first-start pages have their own tests; this walk is about what comes after.
    await page.goto(claimOnEdge(space.claim, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"), { waitUntil: "load", timeout: 90000 });
    for (const [field, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", "correct horse battery 9"], ["cpw2", "correct horse battery 9"]]) await page.locator(`[data-k=${field}]`).fill(value, { timeout: 60000 });
    await page.locator("[data-a=cgo]").click();
    await page.locator("[data-a=csaved]").click({ timeout: 120000 });
    await page.locator("[data-a=csaved]").waitFor({ state: "detached", timeout: 120000 });
    // the 2.0 claim keeps its session where the app does; an agent of their own, or the first start stands where the app should
    await page.waitForFunction(() => (localStorage.getItem("vyre.session.v1") ?? "").includes("token"), undefined, { timeout: 120000 });
    const token = JSON.parse(await page.evaluate(() => localStorage.getItem("vyre.session.v1"))).sessions[web.origin].token;
    await ownAgent(async (cap, input) => (await (await fetch(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "idempotency-key": `walk-${cap}` }, body: JSON.stringify(input) })).json()).data);
    await page.goto(web.origin, { waitUntil: "load", timeout: 90000 });
  } catch (e) {
    fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, `claim-failed-${kind}.png`) }).catch(() => undefined);
    const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 400)).catch(() => "");
    console.error(
      `the owner claim did not reach the shell (${kind}, ${page.url()}): ${String(e).split("\n")[0]}\n  page text: ${text}\n  console: ${logs.slice(0, 5).join(" | ")}\n  screenshot: ${path.join(out, `claim-failed-${kind}.png`)}`,
    );
    await ctx.close();
    if (own) await own.close();
    throw e;
  }
  // A new owner meets the onboarding first. It is crawled once as its own first-run state (?firstrun=1); every other state starts with it dismissed, as it is for a person a day later.
  await page.waitForTimeout(1500);
  for (const name of ["Finish later", "Skip for now", "Skip"]) {
    const b = page.getByText(name, { exact: true }).first();
    if (await b.isVisible().catch(() => false)) {
      await b.click().catch(() => undefined);
      await page.waitForTimeout(800);
    }
  }
  const snapshot = await page.evaluate(() =>
    Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])),
  );
  const s = await page.evaluate(() => localStorage.getItem("vyre.session.v1"));
  await ctx.close();
  if (own) await own.close();
  return { session: s, snapshot };
}

export async function main(argv) {
  const args = parseArgs(argv);
  const dist = path.resolve(REPO, args.dist || "apps/app/dist");
  const out = path.resolve(REPO, args.out || "shots-out/dead-buttons");
  const engine = args.browser || "webkit",
    csp = args.csp || "tauri";
  const kinds = (args.spaces || "personal,team").split(",");
  const roles = String(args.as || "owner").split(",");
  const places = args.places ? String(args.places).split(",") : PLACES;
  const workers = Number(args.workers || 4),
    maxScreens = Number(args["max-screens"] || 40);
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    console.error(`no web export at ${dist}; run npx expo export --platform web --output-dir dist in apps/app`);
    return 2;
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const pw = await import("playwright-core");
  const launcher = (pw.default ?? pw)[engine];
  const browser = await launcher.launch(engine === "chromium" ? { args: ["--no-sandbox"] } : {});
  const all = {
    old: [],
    csp: [],
    dead: [],
    quiet: [],
    disabled: [],
    skipped: [],
    current: [],
    refused: [],
    failed: [],
    loadErrors: [],
    stats: { clicks: 0, units: 0, screens: 0, noop: 0, cspViolations: 0, unvisited: 0 },
  };
  const t0 = now();
  // The daemon is a child of this process. Watch it, so a run that loses it says when, with its memory and the load, instead of showing a wall of failure panels.
  const childPids = () =>
    spawnSync("pgrep", ["-P", String(process.pid)], { encoding: "utf8" })
      .stdout.split("\n")
      .filter(Boolean);
  let kids = new Set(),
    lastRss = "";
  const watch = setInterval(() => {
    const alive = new Set(childPids());
    for (const p of kids)
      if (!alive.has(p))
        console.log(
          `WATCH ${new Date().toISOString()}: child ${p} is gone (last rss kb ${lastRss}; load ${os
            .loadavg()
            .map((n) => n.toFixed(1))
            .join(" ")}; free mem ${Math.round(os.freemem() / 1048576)} MB)`,
        );
    for (const p of alive)
      if (!kids.has(p)) {
        const c = spawnSync("ps", ["-o", "command=", "-p", p], { encoding: "utf8" }).stdout;
        if (/daemon\/main/.test(c)) console.log(`WATCH daemon pid ${p} started`);
      }
    kids = alive;
    const d = [...alive].find((p) =>
      /daemon\/main/.test(spawnSync("ps", ["-o", "command=", "-p", p], { encoding: "utf8" }).stdout),
    );
    if (d) lastRss = spawnSync("ps", ["-o", "rss=", "-p", d], { encoding: "utf8" }).stdout.trim();
  }, 3000);
  watch.unref();
  try {
    for (const kind of kinds) {
      process.env.VYRE_DEV_LICENSE = "1"; // a company without a license can invite nobody and make no task
      const space = await bootFreshSpace(kind === "team" ? undefined : "personal");
      let web = await edge(dist, space.url);
      try {
        const made = await sessionFor(kind, web, space, browser, out);
        space.session = made.session;
        space.snapshot = made.snapshot;
        space.made = await seed(web, space.session, (m) => console.log(m));
        if (args.front) {
          // signed in and seeded on the old screens; now the same address serves the app as a customer gets it
          const port = Number(new URL(web.origin).port);
          web.close();
          web = await edge(dist, space.url, undefined, port, { front: true });
        }
        const owner = { session: space.session, snapshot: space.snapshot };
        // everybody joins before anybody presses: the owner's walk changes things, and may switch off the way in
        const people = [];
        for (const role of kind === "team" ? roles : ["owner"]) {
          const who = role === "owner" ? owner : await joinAs(role, owner.session, web, browser);
          if (who.landed) console.log(`${role} joined and landed on ${who.landed}`);
          people.push({ role, who });
        }
        // colleagues first, the owner last
        for (const { role, who } of people.reverse()) {
          space.session = who.session;
          space.snapshot = who.snapshot;
          const label = role === "owner" ? kind : `${kind}-${role}`;
        const r = await crawl({
          browser,
          space,
          name: label,
          web,
          csp,
          workers,
          maxScreens,
          maxMinutes: Number(args["max-minutes"] || 12),
          places,
          out,
          log: (m) => console.log(m),
          front: Boolean(args.front),
          phone: Boolean(args.phone),
        });
        for (const k of ["old", "csp", "dead", "quiet", "disabled", "skipped", "current", "refused", "failed", "loadErrors"]) all[k].push(...r[k]);
        for (const k of Object.keys(all.stats)) all.stats[k] += r.stats[k];
        }
      } finally {
        web.close();
        await space.stop();
        fs.rmSync(space.dir, { recursive: true, force: true });
      }
    }
  } catch (e) {
    if (e instanceof HarnessError) {
      console.error(`INVALID RUN: ${e.message}`);
      return 2;
    }
    throw e;
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(out, "report.md"), reportMd(all, { browser: engine, csp }));
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(all, null, 1));
  console.log(
    `done in ${Math.round((now() - t0) / 1000)} s: ${all.dead.length} dead, ${all.quiet.length} quiet, ${all.disabled.length} disabled, ${all.stats.clicks} clicks, ${all.refused.length} refusals, ${all.failed.length} presses showing a failure, ${all.stats.cspViolations} csp violations, ${rescued.layers} behind a layer the checker opened (Escape pressed), ${rescued.again} worked only on a second try, ${rescued.waits.length} waits for the shell (${rescued.waits.reduce((a, b) => a + b, 0)} ms); report ${path.join(out, "report.md")}`,
  );
  if (args["update-baseline"]) {
    fs.writeFileSync(
      BASELINE,
      `${JSON.stringify({ note: "Dead buttons known on main. Burn this list down; a new entry fails the gate. Regenerate with --update-baseline only to shrink it.", dead: [...new Set(all.dead.map(deadKey))].sort() }, null, 1)}\n`,
    );
    console.log(`wrote ${BASELINE}`);
    return 0;
  }
  for (const o of all.old) console.log(`OLD ${o.space} ${o.screen} "${o.label}" opens ${o.to}`);
  if (args["no-gate"]) return 0;
  if (all.old.length) {
    console.error(`${all.old.length} press(es) open a page of the old screens`);
    return 1;
  }
  const why = args.front ? unproven({ ...all.stats, loadErrors: all.loadErrors }) : [];
  if (why.length) {
    console.error(`the walk of the 2.0 screens proves nothing: ${why.join("; ")}`);
    return 1;
  }
  const known = new Set(fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")).dead : []);
  const fresh = all.dead.filter((d) => !known.has(deadKey(d)));
  if (fresh.length) {
    console.error(
      `${fresh.length} new dead button(s):\n${fresh.map((d) => `  ${d.space} ${d.place} ${d.screen} ${d.path.join(" > ")} "${d.label}" (${d.cause}) ${d.shot ?? ""}`).join("\n")}`,
    );
    return 1;
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)));
