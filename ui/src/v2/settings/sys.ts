import { CastName, castName } from "../cast.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { makePartsSys } from "./parts-sys.ts";
import { olderLine, openOld, type OlderId } from "../older.ts";
import type { Dyn } from "./dyn.ts";
import { cleanDeep, esc as E } from "./esc.ts";
import type { SysLoad } from "./sys-sample.ts";
import { clockOf } from "./clock.ts";
import { emptySys } from "./overlay.ts";
import { keyShareHtml, keyWhoHtml, mayShareKey, whoUnsaid, type MayShare } from "../key-who.ts";
const P = (d: Dyn, w = 1.6) =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  chev: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'),
  plus: P('<path d="M8 3v10M3 8h10"/>'),
  grip: P('<path d="M3 5.5h10M3 10.5h10"/>'),
  key: P('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>'),
  user: P('<circle cx="8" cy="5.5" r="2.6"/><path d="M3 13.5c.6-2.6 2.5-3.8 5-3.8s4.4 1.2 5 3.8"/>'),
};
const DEV: Record<string, Dyn> = {
  laptop:
    '<svg class="sy-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="20" height="14" rx="2"/><path d="M3.5 24.5h25"/></svg>',
  phone:
    '<svg class="sy-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="10" y="4.5" width="12" height="23" rx="3"/><path d="M14.5 24h3"/></svg>',
  mini: '<svg class="mini" viewBox="0 0 46 46" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="15" width="36" height="16" rx="5"/><path d="M12 25h10"/></svg>',
};
const AG: Record<string, Dyn> = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
const face = (k: Dyn, s = 22, state = "idle") => {
  const vf = (globalThis as Dyn).VyFaces;
  const inner = vf && vf.face ? vf.face(k, { size: s, state }) : "";
  return `<span class="vf" data-agent="${k}" data-size="${s}" data-state="${state}" style="--s:${s}px">${inner}</span>`;
};
const stillBase = (): boolean =>
  typeof document !== "undefined" &&
  (document.documentElement.hasAttribute("data-vf-still") ||
    !!(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches));

export function mountSys(el: Dyn, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0,
    gone = false,
    api: Dyn = null;
  const ac = new AbortController();
  const failed = (e?: unknown): void => {
    if ((e as { name?: string } | null)?.name === "NotAvailableError") return;
    ctx.onAction({ type: "failed" });
  };
  let idemN = 0;
  const idem = (): string => "sys-" + clock.now() + "-" + idemN++;
  const opts: Dyn = {};
  const sync = () => {
    opts.view = ctx.view || "ai";
    opts.theme = ctx.theme;
    opts.start = ctx.start || [];
    opts.onAction = (a: Dyn) => ctx.onAction(a);
    opts.onOpen = (o: Dyn) => ctx.onOpen(o);
  };
  sync();
  const on = (type: string, fn: (e: Dyn) => void) => el.addEventListener(type, fn, { signal: ac.signal });
  const clock = clockOf(ctx0);
  const later = (fn: () => void, ms: number) => void clock.after(ms, fn);
  const still = (): boolean => stillBase() || (opts.start || []).includes("still");
  const run = (D: SysLoad, may: MayShare) => {
    const { ACCTS, MORE, RUN, DEVICES, KEPT, FAILS } = D;
    /* ---------- state, kept in the module ---------- */
    const SPACE: string = D.SPACE || "this workspace";
    // false on a real company: only what the product answers is drawn, and nothing it cannot do is offered
    const SAMPLE = D.SAMPLE === true;
    const agent = (k: Dyn) => (SAMPLE ? AG[k] : E(k));
    const S: Dyn = {
      ai: {
        rmd: null,
        models: false,
        order: Object.keys(ACCTS),
        open: {},
        accts: Object.assign({}, ACCTS, MORE),
        more: false,
        sheet: null,
        key: false,
        keyVal: "",
        moved: false,
        tested: {},
      },
      link: {
        open: { sp: true },
        away: false,
        copied: false,
        ways: false,
        way: "net",
        tests: {},
        drop: null,
        q: false,
      },
      runtime: { over: false },
      install: { state: "ready", name: `${SPACE} box`, code: false, checked: false },
      storage: {
        open: {},
        packed: false,
        tryDel: false,
        ename: "",
        ereview: false,
        erased: false,
        saved: false,
        rsent: false,
        xreview: false,
        xdone: false,
      },
      applied: {},
      tips: {},
    };
    let cur: Dyn = null; // the last mounted { el, opts }, for timers

    const tokens = (o: Dyn) => (o.start || []).map(String);
    const tok = (t: Dyn, k: Dyn) => {
      const a = t.find((x: Dyn) => x === k || x.startsWith(k + "="));
      return a == null ? null : a.includes("=") ? a.split("=")[1] : true;
    };

    /* ---------- views ---------- */
    const rowOpen = (s: Dyn, id: Dyn) => !!s.open[id];

    const IC: Record<string, Dyn> = {
      info: P('<circle cx="8" cy="8" r="5.5"/><path d="M8 7.3v3.4M8 5.3v.1"/>'),
      plus: I.plus,
      copy: P(
        '<rect x="5.5" y="5.5" width="7.5" height="8" rx="1.6"/><path d="M10.5 5.5V4A1.5 1.5 0 009 2.5H4.5A1.5 1.5 0 003 4v5.5A1.5 1.5 0 004.5 11H5.5"/>',
      ),
      check: I.check,
      undo: P('<path d="M6.5 4L3 7.5 6.5 11"/><path d="M3.5 7.5H10a3 3 0 010 6H8"/>'),
      refresh: P('<path d="M13 8a5 5 0 11-1.6-3.7M13 3v2.5h-2.5"/>'),
      play: P('<path d="M5.5 3.5v9l7-4.5z"/>'),
    };
    const ib = (a: Dyn, ic: Dyn, tip: Dyn, attrs = "") =>
      `<button class="sy-ic" data-a="${a}" title="${tip}" aria-label="${tip}" ${attrs}>${IC[ic]}</button>`;
    const TIPS: Record<string, Dyn> = {
      ai: () =>
        "An agent runs on the account of whoever asked. A goal runs on the account of the person who started it. When one is full, work continues on the next one, from the same point. Vyre works out whose key it is, or that it is a model on this computer.",
      link: () => `Work never waits for a link. Agents keep working on the Mac mini, and a device that was away catches up. Every device checks the Space key.
    <span class="sy-ex"><span style="display:block">${CastName("jordan")}’s iPhone was away for 3 hours and caught up 214 events in under a second.</span><span style="display:flex;align-items:center;height:14px;margin-top:12px"><i style="flex:1;height:6px;border-radius:3px;background:var(--track)"></i><i style="width:3px;height:14px;border-radius:2px;background:var(--ink);margin-left:3px"></i></span><span class="c3" style="display:flex;justify-content:space-between;font-size:12.5px;margin-top:6px"><span>Away, 3 hours</span><span>Caught up, under a second</span></span></span>`,
      st1: () => "Kept until you delete it, and copied every night.",
      st2: () =>
        "Raw tool output older than 30 days is packed, and a packed part opens again when asked. Five minutes around every failure are kept for 30 days. The debug log is fixed at 200 MB.",
      st3: () =>
        "A hold freezes everything about one piece of work, and nothing held can be deleted. Erase removes one person and says what has to stay.",
      st4: () => "Each number has a budget. Vyre acts when one goes over.",
    };
    const grp = (label: Dyn, key: Dyn) =>
      `<div class="sy-glab"><span>${label}</span>${ib("tip", "info", "About " + label.toLowerCase(), `data-k="${key}"`)}</div>${(S.tips as Dyn)[key] ? `<div class="sy-tip">${TIPS[key]()}</div>` : ""}`;
    const ics = (key: Dyn, extra = "") => `${extra}${ib("tip", "info", "What this page does", `data-k="${key}"`)}`;
    const tipOf = (key: Dyn) => ((S.tips as Dyn)[key] ? `<div class="sy-tip">${TIPS[key]()}</div>` : "");
    const tools = (key: Dyn, extra = "") =>
      `<div class="sy-tools">${extra}${ib("tip", "info", "What this page does", `data-k="${key}"`)}</div>${(S.tips as Dyn)[key] ? `<div class="sy-tip">${TIPS[key]()}</div>` : ""}`;
    const aiRow = (a: Dyn, i: Dyn) => {
      const s = S.ai,
        open = rowOpen(s, a.id);
      const bar = SAMPLE
        ? `<span class="sy-bar${a.pct > 80 ? " warn" : ""}"><i style="width:${a.pct}%"></i></span>`
        : "";
      const who = a.runs.map(agent).join(" and ");
      const faces = a.runs.length
        ? `<span class="sy-faces hide-s" title="${who} use${a.runs.length > 1 ? "" : "s"} this account" aria-label="${who} use${a.runs.length > 1 ? "" : "s"} this account">${a.runs.map((k: Dyn) => face(k, 22, "working")).join("")}</span>`
        : "";
      const sub = a.sub;
      const more = open
        ? `<div class="sy-more">
      ${a.models.length ? `<div class="sy-fact"><span>Models</span><div><span class="sy-ln">${a.models.map(E).join(", ")}</span></div></div>` : ""}
      <div class="sy-fact"><span>Used by</span><div>${a.runs.length ? a.runs.map((k: Dyn) => `<button class="sy-ln" data-a="run" data-k="${k}">${face(k, 20, "working")}<span><b style="font-weight:500">${agent(k)}</b>${RUN[k] ? `, ${E(RUN[k][1])}` : ""}</span></button>`).join("") : `<span class="sy-ln c3">Nothing right now.${SAMPLE ? " Used when the first account is full." : ""}</span>`}</div></div>
      ${a.used ? `<div class="sy-fact"><span>Used for</span><div><span class="sy-ln">${E(a.used)}</span></div></div>` : ""}${SAMPLE ? `<div class="sy-fact"><span>May see</span><div><span class="sy-ln">${E(a.see || "Tables and files marked work. Nothing marked client.")}</span></div></div>` : ""}
      ${may.ask && a.isKey ? keyShareHtml(a.shared, "keyshare", a.id, a.spaceKey) : ""}${(s.said as Dyn)?.[a.id] ? `<p class="v-who-note" role="status">${E((s.said as Dyn)[a.id])}</p>` : ""}
      <div class="sy-fact"><span>Use</span><div><span class="sy-ln">${a.meter.map(E).join(". ")}</span></div></div>
      ${SAMPLE ? `<div class="sy-fact"><span>Signed in</span><div><span class="sy-ln">${E(a.signed)}${a.who ? `, by ${castName("jordan")}` : ""}</span></div></div>` : ""}
      <div class="sy-acts">${!SAMPLE ? "" : (s.tested as Dyn)[a.id] ? `<span class="sy-ok">${I.check}A test message worked in ${(s.tested as Dyn)[a.id]} s</span>` : `${ib("test", "play", "Send a test message", `data-id="${a.id}"`)}`}</div>
    </div>`
        : "";
      return `<div class="sy-row${open ? " open" : ""}" data-id="${a.id}">
    <div class="sy-main" style="padding-right:0">${SAMPLE ? `<button class="sy-grip" data-a="grip" data-id="${a.id}" aria-label="Move ${E(a.n)}. Up and down arrows reorder.">${I.grip}</button><span class="sy-no">${i + 1}</span>` : ""}
      <button class="sy-t" data-a="toggle" data-id="${a.id}" style="text-align:left"><b>${E(a.n)}</b><span>${sub}</span></button>
      <button class="sy-r" data-a="toggle" data-id="${a.id}" style="padding:6px 4px 6px 8px">${faces}<span class="sy-gauge">${bar}<span class="dim" style="font-size:13px">${E(a.right || (SAMPLE ? a.pct + "%" : ""))}</span></span><span class="sy-chev">${I.chev}</span></button></div>${more}</div>`;
    };

    /** Only an https address without a name or password in it is ever linked. */
    const safeHttps = (u: Dyn): string | null => {
      try {
        const x = new URL(String(u ?? ""));
        return x.protocol === "https:" && x.username === "" && x.password === "" ? x.href : null;
      } catch {
        return null;
      }
    };
    const sheet = () => {
      const sh = S.ai.sheet;
      if (!sh) return "";
      const name = (sh as Dyn).prov === "claude" ? "Claude" : "ChatGPT";
      const st = (sh as Dyn).stage,
        step = (i: Dyn, t: Dyn, extra?: Dyn) =>
          `<div class="sy-step ${st > i ? "done" : st === i ? "on" : ""}"><i class="mk">${st > i ? I.check : ""}</i><span>${t}</span>${extra && st > i ? `<span class="dim">${extra}</span>` : ""}</div>`;
      const fl = sh.flow;
      const flowH = sh.err
        ? `<p class="sy-err">${E(sh.err)}</p>`
        : fl
          ? `${sh.href ? `<p><a href="${E(sh.href)}" target="_blank" rel="noopener noreferrer">Open the sign-in</a></p>` : ""}${fl.userCode ? `<p>Enter this code there: <b>${E(fl.userCode)}</b></p>` : ""}${fl.needsCode && st < 3 ? `<p><input class="sy-in" type="password" data-in="sheetcode" placeholder="Paste the code" value="" autocomplete="off" spellcheck="false"><button class="sy-quiet pri" data-a="sheetcode">Continue</button></p>` : ""}`
          : "";
      return `<div class="sy-scrim" data-a="scrim"><div class="sy-sheet" role="dialog" aria-label="Sign in with ${name}">
    <h3>Sign in with ${name}</h3>
    <p>${name} opens its own sign-in in your browser. Vyre never sees your password.</p>${flowH}
    ${!SAMPLE && sh.err ? "" : `<div class="sy-steps">${step(0, st > 0 ? "You approved it in the browser" : "Waiting for you in the browser")}${step(1, "Signed in")}${SAMPLE ? step(2, "A test message worked", "1.2 s") : ""}</div>`}
    <div class="sy-acts"><button class="sy-quiet plain" data-a="sheetclose">Cancel</button><button class="sy-quiet pri" data-a="sheetdone" ${st < 3 ? 'disabled style="opacity:.4"' : ""}>Done</button></div></div></div>`;
    };

    const viewAI = () => {
      const s = S.ai;
      const keyPane = s.key
        ? `<div class="sy-key"><input class="sy-in" type="password" data-in="key" placeholder="${SAMPLE ? "Paste a key or an address" : "Paste a key"}" value="" spellcheck="false" autocomplete="off"><button class="sy-quiet pri" data-a="keyadd">Add</button><button class="sy-quiet plain" data-a="keyx">Cancel</button></div>${keyWhoHtml(may, s.who ?? null, "keywho")}<div class="sy-found" data-found role="status">${s.keyErr ? E(s.keyErr as string) : keyMsg(s.keyVal)}</div>`
        : "";
      const first = s.accts[s.order[0]!];
      const allModels = []
        .concat(...s.order.map((id: Dyn) => s.accts[id].models))
        .filter((m: Dyn, i: Dyn, a: Dyn) => a.indexOf(m) === i);
      return `<div class="sy-page"><div class="sy-first"><p class="sy-reach" style="font-size:17px;max-width:none;margin:0">${first ? `${s.order.length} ${s.order.length === 1 ? "account" : "accounts"}.${SAMPLE ? ` ${E(first.n)} is used first${first.pct ? `; ${E(first.pct)}% of this week used` : ""}.` : ""}` : D.UNREAD ? "Accounts could not be loaded." : "No accounts."}</p><span class="sy-ics">${ics("ai")}</span></div>${tipOf("ai")}
    ${s.rmd ? `<div class="sy-tip" style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span>Removed ${E((s.rmd as Dyn).n)}.</span>${ib("undoRm", "undo", "Undo")}</div>` : ""}
    ${s.models ? `<div class="sy-tip">You have ${allModels.map(E).join(", ")}.</div>` : ""}
    ${s.moved ? `<div class="sy-moved"><time>14:02</time><span>Claude Work reached its limit. ${CastName("mira")} continued on Claude Personal. Nothing was lost.</span></div>` : ""}
    <div class="sy-list" data-list>${s.order.map((id: Dyn, i: Dyn) => aiRow(s.accts[id], i)).join("")}</div>
    ${s.more || !SAMPLE ? "" : `<button class="sy-addrow" data-a="more"><span class="sy-t"><b>Show more</b><span>Gemini, xAI, OpenRouter, a local model</span></span><span class="sy-chev">${I.chev}</span></button>`}
    <div class="sy-glab"><span>Add an account</span></div><div class="sy-list sy-add">
      <button class="sy-addrow" data-a="signin" data-p="claude">${I.user}<span class="sy-t"><b>Sign in with Claude</b></span><span class="sy-chev">${I.chev}</span></button>
      <button class="sy-addrow" data-a="signin" data-p="chatgpt">${I.user}<span class="sy-t"><b>Sign in with ChatGPT</b></span><span class="sy-chev">${I.chev}</span></button>
      <button class="sy-addrow" data-a="paste">${I.key}<span class="sy-t"><b>Paste a key</b></span><span class="sy-chev">${I.chev}</span></button>${keyPane}</div></div>${sheet()}`;
    };
    const kindOf = (v: Dyn) => {
      v = v.trim();
      if (!v) return null;
      if (/^sk-ant/.test(v))
        return {
          n: "Anthropic key",
          a: "an",
          models: ["Claude Opus", "Claude Sonnet"],
          used: "Claude work when the subscriptions are full.",
        };
      if (/^sk-or/.test(v))
        return {
          n: "OpenRouter key",
          a: "an",
          models: ["Any model OpenRouter lists"],
          used: "Any other model an agent names.",
        };
      if (/^sk-/.test(v))
        return {
          n: "OpenAI key",
          a: "an",
          models: ["GPT-5", "GPT-5 mini"],
          used: "GPT work when the subscriptions are full.",
        };
      if (/^AIza/.test(v))
        return {
          n: "Gemini key",
          a: "a",
          models: ["Gemini Pro", "Gemini Flash"],
          used: "Long documents and pictures.",
        };
      if (/^xai-/.test(v)) return { n: "xAI key", a: "an", models: ["Grok"], used: "Quick research." };
      if (/^(https?:\/\/)?[\w.-]+:\d{2,5}(\/.*)?$/.test(v))
        return {
          n: "Local model",
          a: "a",
          local: true,
          models: ["Found when tested"],
          used: "Private work that stays on the computer it runs on.",
        };
      return null;
    };
    const keyMsg = (v: Dyn) => {
      if (!v.trim())
        return `Vyre reads the start of a key to see whose it is.${SAMPLE ? " An address such as localhost:11434 is a model on a computer." : ""}`;
      const k = kindOf(v);
      return !k
        ? "Vyre does not know this one yet. Check that it is whole."
        : k.local && !SAMPLE
          ? "Paste a key. An address cannot be added here."
          : k.local
            ? "This is an address. Vyre will add a local model there and test it."
            : `This is ${k.a} ${k.n.replace(" key", "")} key. It will be added as ${k.n}.`;
    };

    /* ---------- mount, render, events ---------- */
    function render(el: Dyn, opts: Dyn) {
      const sc = el.scrollTop;
      el.innerHTML = (VIEWS[opts.view] || viewAI)(); // standard-ok: every value in these strings is escaped where it is put in (esc, cleanDeep)
      el.scrollTop = sc;
      const vf = (globalThis as Dyn).VyFaces;
      if (vf && vf.scan) vf.scan(el);
    }
    function applyStart(opts: Dyn) {
      const t = tokens(opts),
        key = opts.view + "|" + t.join(",");
      if ((S.applied as Dyn)[opts.view] === key) return;
      (S.applied as Dyn)[opts.view] = key;
      const s = S.ai;
      if (opts.view === "ai") {
        if (SAMPLE && tok(t, "moved")) s.moved = true;
        if (SAMPLE && tok(t, "more")) {
          s.more = true;
          ["gm", "xa", "or", "lm"].forEach((k: Dyn) => {
            if (!s.order.includes(k)) s.order.push(k);
          });
        }
        const p = tok(t, "signin");
        if (p) startSheet(p === true ? "claude" : p, true, t);
        const o = tok(t, "open");
        if (o && o !== true) (s.open as Dyn)[o] = true;
      }
      if (opts.view === "link") {
        if (tok(t, "away")) S.link.away = true;
        if (tok(t, "ways")) S.link.ways = true;
        if (tok(t, "dropped")) S.link.drop = "dropped";
        if (tok(t, "caught")) S.link.drop = "caught";
        if (tok(t, "queue")) S.link.q = true;
      }
      if (opts.view === "runtime" && tok(t, "over")) S.runtime.over = true;
      if (opts.view === "install") {
        ["first", "ready", "updated", "rolledback"].forEach((k: Dyn) => {
          if (tok(t, k)) S.install.state = k;
        });
        if (tok(t, "code")) S.install.code = true;
      }
      if (opts.view === "storage") {
        const o = tok(t, "open");
        if (o && o !== true) (S.storage.open as Dyn)[o] = true;
        const st = S.storage;
        if (tok(t, "hold")) {
          (st.open as Dyn).hold = true;
          st.tryDel = true;
        }
        if (tok(t, "erase") || tok(t, "erased")) {
          (st.open as Dyn).erase = true;
          st.ename = `${CastName("dana")} Kim`;
        }
        if (tok(t, "erased")) {
          st.erased = true;
          st.saved = true;
        }
        if (tok(t, "report")) (st.open as Dyn).report = true;
        if (tok(t, "exportall")) (st.open as Dyn).export = true;
      }
    }
    /** The accounts as the product now has them; true when it answered (so nothing is guessed here), false when there is no answer to take. */
    function reloadAccts(): Promise<boolean> {
      return ctx.data
        .get("sys.accounts")
        .then((v: Dyn) => {
          if (!v || typeof v !== "object") return false;
          const a2 = cleanDeep(v) as Dyn;
          S.ai.accts = a2;
          S.ai.order = Object.keys(a2);
          return true;
        })
        .catch(() => false);
    }
    const plainLine = (e: Dyn): string => {
      const m = e instanceof Error ? e.message : "";
      return m !== "" && m.length < 240 ? m : "The sign-in did not finish. Start again.";
    };
    /** One look at the sign-in; the app's own check says waiting, done or why not. A pasted code goes with it. */
    function pollSheet(sh: Dyn, now?: boolean) {
      const go = () => {
        if (S.ai.sheet !== sh) return;
        ctx.data
          .get("sys.sign-in.check", { flowId: sh.flow.flowId, ...(sh.code ? { code: sh.code } : {}) })
          .then((r: Dyn) => {
            if (S.ai.sheet !== sh) return;
            if (r && r.state === "done") {
              sh.stage = 3;
              sh.code = "";
              reloadAccts().then(() => R());
              R();
              return;
            }
            pollSheet(sh);
          })
          .catch((e: Dyn) => {
            if (S.ai.sheet !== sh) return;
            if (e && e.code === "validation.precondition_failed") {
              pollSheet(sh);
              return;
            }
            sh.err = plainLine(e);
            R();
          });
      };
      if (now) go();
      else later(go, 3000);
    }
    function startSheet(prov: Dyn, init?: Dyn, t?: Dyn) {
      const sh: Dyn = (S.ai.sheet = { prov, stage: 0, flow: null, href: null, err: "", code: "" });
      const demo = () => {
        if (!SAMPLE) {
          sh.err = "Signing in from here does not work.";
          return;
        }
        if (still() || (t && t.includes("still"))) {
          sh.stage = 3;
          return;
        }
        const go = (n: Dyn, ms: Dyn) =>
          later(() => {
            if (S.ai.sheet === sh) {
              sh.stage = n;
              if (cur) render(cur.el, cur.opts);
            }
          }, ms);
        go(1, 1800);
        go(2, 3000);
        go(3, 4400);
      };
      if (init) return demo(); // a start token draws the sheet for a picture
      ctx.data
        .act("sys.sign-in", { provider: prov, idempotencyKey: idem() })
        .then((f: Dyn) => {
          if (S.ai.sheet !== sh) return;
          if (!f || typeof f !== "object" || !f.flowId) {
            demo();
            R();
            return;
          } // no flow came back: the sample's own walk-through
          sh.href = safeHttps(f.url);
          sh.flow = cleanDeep({ flowId: f.flowId, userCode: f.userCode, needsCode: f.needsCode === true });
          R();
          if (!sh.flow.needsCode) pollSheet(sh);
        })
        .catch((e: Dyn) => {
          if (S.ai.sheet !== sh) return;
          sh.err = plainLine(e);
          R();
        });
    }
    /** Everything the person does is told to the shell (onAction, as in the prototype) and then done through the data door: act('sys.<type>'). */
    function emit(opts: Dyn, a: Dyn) {
      if (opts.onAction) opts.onAction(a);
      ctx.data.act("sys." + a.type, a).catch(failed);
    }
    const {
      WAYS,
      QUEUE,
      viewLink,
      queueList,
      gaugeRow,
      viewStorage,
      RT,
      viewRuntime,
      INST,
      viewInstall,
      HELD,
      ERASE,
      ERASE_ITEMS,
      sRow,
      holdSec,
      reportRow,
      VIEWS,
    } = makePartsSys({
      oldPage: (i: OlderId, label: string) => olderLine(ctx.older, i, label),
      lacks: (i: OlderId) => ctx.older?.(i) === "absent",
      SAMPLE,
      SPACE,
      DEV,
      DEVICES,
      FAILS,
      I,
      KEPT,
      S,
      grp,
      ib,
      ics,
      on,
      tipOf,
      viewAI,
    });
    el.classList.add("v2", "v2-settings");
    el.setAttribute("data-theme", opts.theme === "dark" ? "dark" : "light");
    el.classList.toggle("dark", opts.theme === "dark");
    applyStart(opts);
    cur = { el, opts };
    render(el, opts);
    const O = () => opts,
      R = () => {
        cur = { el, opts: O() };
        render(el, O());
      };
    /* what is wrong with the key in the field, said under it; the field keeps what was pasted */
    const keySaid = (why: string): void => {
      const s = S.ai;
      s.keyErr = why;
      R();
      const f = el.querySelector("[data-in=key]");
      if (f) {
        f.value = s.keyVal;
        f.focus();
      }
    };
    {
      on("click", (e: Dyn) => {
        const b = e.target.closest("[data-a]");
        if (!b || !el.contains(b)) return;
        const a = b.dataset.a,
          id = b.dataset.id,
          o = O(),
          s = S.ai;
        if (a === "scrim") {
          if (e.target === b) {
            s.sheet = null;
            R();
          }
          return;
        }
        if (a === "grip") return;
        if (a === "tip") {
          (S.tips as Dyn)[b.dataset.k] = !(S.tips as Dyn)[b.dataset.k];
          R();
        } else if (a === "undoRm") {
          if (s.rmd) {
            s.order.splice(Math.min((s.rmd as Dyn).i, s.order.length), 0, (s.rmd as Dyn).id);
            s.rmd = null;
            R();
          }
        } else if (a === "toggle") {
          (s.open as Dyn)[id] = !(s.open as Dyn)[id];
          R();
        } else if (a === "test") {
          (s.tested as Dyn)[id] = (0.8 + (id.length % 5) / 10 + 0.3).toFixed(1);
          R();
          emit(o, { type: "test", id });
        } else if (a === "run") {
          const r = RUN[b.dataset.k];
          if (o.onOpen) o.onOpen({ kind: "agent", id: b.dataset.k });
        } else if (a === "signin") {
          startSheet(b.dataset.p);
          R();
        } else if (a === "sheetclose") {
          s.sheet = null;
          R();
        } else if (a === "sheetdone" && !SAMPLE) {
          s.sheet = null;
          reloadAccts().then(() => R());
          R();
        } else if (a === "sheetdone") {
          const p = (s.sheet! as Dyn).prov,
            nid = p === "claude" ? "cn" : "gn";
          if (!(s.sheet! as Dyn).flow && !s.accts[nid]) {
            s.accts[nid] = {
              id: nid,
              n: p === "claude" ? "Claude Pro" : "ChatGPT Pro, through Codex",
              kind: "sub",
              pct: 0,
              sub: "Added just now",
              runs: [],
              models: p === "claude" ? ["Claude Sonnet", "Claude Haiku"] : ["GPT-5", "GPT-5 Codex"],
              signed: "",
              meter: ["Not used yet"],
              who: "jordan",
            };
            s.order.push(nid);
          }
          s.sheet = null;
          emit(o, { type: "added", id: nid });
          R();
        } else if (a === "sheetcode") {
          if (s.sheet && s.sheet.flow) pollSheet(s.sheet, true);
        } else if (a === "paste") {
          s.key = !s.key;
          s.keyErr = "";
          R();
          const inp = el.querySelector("[data-in=key]");
          if (inp) inp.focus();
        } else if (a === "older") {
          if (openOld(ctx.older, id as OlderId)) R();
        } else if (a === "keyx") {
          s.key = false;
          s.keyVal = "";
          s.who = null;
          s.keyErr = "";
          R();
        } else if (a === "keywho") {
          s.who = b.dataset.v;
          s.keyErr = "";
          R();
          const f = el.querySelector("[data-in=key]");
          if (f) f.value = s.keyVal;
        } else if (a === "keyshare") {
          const allow = s.accts[id].shared !== true;
          ctx.data
            .act("sys.share-account", { providerId: id, allow })
            .then(() => reloadAccts())
            .then(() => {
              s.said = {
                [id]: !allow && s.accts[id]?.shared === true ? "Only the person whose key it is can take it back." : "",
              };
              R();
            })
            .catch(failed);
        } else if (a === "keyadd") {
          const k = kindOf(s.keyVal);
          // a press that cannot add says why, under the field
          const why = !s.keyVal.trim()
            ? "Paste a key first."
            : !k || (k.local && !SAMPLE)
              ? keyMsg(s.keyVal)
              : !k.local && whoUnsaid(may, s.who ?? null)
                ? may.unknown
                  ? "Could not check who this key can be for. Open this again to retry."
                  : "Choose who this key is for first."
                : "";
          if (why || !k) {
            keySaid(why);
            return;
          }
          const act = !k.local && may.ask && s.who === "everyone" ? "sys.key-add-everyone" : "sys.key-add";
          const key = s.keyVal,
            who = s.who;
          s.keyVal = "";
          s.key = false;
          s.who = null;
          s.keyErr = "";
          R();
          // the key goes once to the door; the account row comes from what the product answers, never from a guess made here
          ctx.data.act(act, { key, idempotencyKey: idem() }).then(
            () =>
              ctx.data
                .get("sys.accounts")
                .then((v: Dyn) => {
                  if (v && typeof v === "object") {
                    const a2 = cleanDeep(v) as Dyn;
                    s.accts = a2;
                    s.order = Object.keys(a2);
                    R();
                    emit(o, { type: "added", id: s.order[s.order.length - 1] });
                    return;
                  }
                  if (!SAMPLE) return; // no list came back: no row is made up
                  const nid = "k" + s.order.length;
                  s.accts[nid] = {
                    id: nid,
                    n: k.n,
                    kind: k.local ? "local" : "key",
                    pct: 0,
                    right: k.local ? "Free" : "$0",
                    sub: k.used,
                    used: k.used,
                    runs: [],
                    models: k.models,
                    signed: "",
                    meter: [k.local ? "No limit. It runs on that computer." : "$0 this month"],
                    see: k.local ? "Everything it is given. It never leaves that computer." : undefined,
                  };
                  s.order.push(nid);
                  R();
                  emit(o, { type: "added", id: nid });
                })
                .catch(failed),
            (x: Dyn) => {
              // refused: the field comes back with what was pasted, and the server's own words say what was wrong
              if (!x?.sentence || x.name === "NotAvailableError") {
                failed(x);
                return;
              }
              s.key = true;
              s.keyVal = key;
              s.who = who;
              keySaid(x.sentence);
            },
          );
        } else if (a === "more") {
          s.more = true;
          ["gm", "xa", "or", "lm"].forEach((k: Dyn) => {
            if (!s.order.includes(k)) s.order.push(k);
          });
          R();
        } else if (a === "dev") {
          (S.link.open as Dyn)[id] = !(S.link.open as Dyn)[id];
          R();
        } else if (a === "copy") {
          const pick = () => {
            S.link.copied = "sel";
            R();
            try {
              const n = el.querySelector(".sy-fp code");
              if (n) {
                const r = document.createRange();
                r.selectNodeContents(n);
                const g = window.getSelection();
                g!.removeAllRanges();
                g!.addRange(r);
              }
            } catch (x) {
              failed();
            }
          };
          ctx.data
            .act("sys.copy-secret", { what: "space-key" })
            .then(() => {
              S.link.copied = "yes";
              R();
              later(() => {
                S.link.copied = false;
                if (cur && cur.el === el) R();
              }, 1600);
            })
            .catch(pick);
        } else if (a === "go") {
          const k = KEPT.find((x: Dyn) => x.id === id);
          if (k && o.onOpen) o.onOpen(k.open);
        } else if (a === "keptopen" || a === "failopen") {
          (S.storage.open as Dyn)[id] = !(S.storage.open as Dyn)[id];
          R();
        } else if (a === "ways") {
          S.link.ways = !S.link.ways;
          R();
        } else if (a === "way") {
          S.link.way = id;
          (S.link.tests as Dyn)[id] = "Just now, " + ({ net: 4, addr: 36, fwd: 59 } as Dyn)[id] + " ms";
          emit(o, { type: "way", id });
          R();
        } else if (a === "waytest") {
          (S.link.tests as Dyn)[id] = "Just now, " + ({ net: 3, addr: 41, fwd: 58 } as Dyn)[id] + " ms";
          R();
        } else if (a === "queue") {
          S.link.q = !S.link.q;
          R();
        } else if (a === "icode") {
          if (!S.install.code) {
            S.install.code = true;
            R();
            if (!still())
              later(() => {
                if (S.install.state === "first" && S.install.code) {
                  S.install.state = "ready";
                  S.install.code = false;
                  if (cur) render(cur.el, cur.opts);
                }
              }, 4200);
          }
        } else if (a === "iback") {
          S.install.state = "rolledback";
          emit(o, { type: "rollback" });
          R();
        } else if (a === "iagain") {
          S.install.state = "updated";
          emit(o, { type: "update" });
          R();
        } else if (a === "icheck") {
          S.install.checked = true;
          R();
        } else if (a === "trydel") {
          S.storage.tryDel = true;
          R();
        } else if (a === "ereview") {
          S.storage.ereview = !S.storage.ereview;
          R();
        } else if (a === "erase") {
          S.storage.erased = true;
          emit(o, { type: "erase", name: `${CastName("dana")} Kim` });
          R();
        } else if (a === "rsave") {
          S.storage.saved = true;
          R();
        } else if (a === "rsend") {
          S.storage.rsent = true;
          emit(o, { type: "report" });
          R();
        } else if (a === "xgo") {
          S.storage.xdone = true;
          emit(o, { type: "export" });
          R();
        } else if (a === "unpack") {
          S.storage.packed = true;
          R();
        }
      });
      on("input", (e: Dyn) => {
        if (e.target.dataset.in === "box") S.install.name = e.target.value;
        if (e.target.dataset.in === "ename") {
          const was = /dana/i.test(S.storage.ename);
          S.storage.ename = e.target.value;
          const now = /dana/i.test(e.target.value);
          if (was !== now || e.target.value.trim().length <= 3) {
            const p = el.scrollTop;
            R();
            const i = el.querySelector("[data-in=ename]");
            if (i) {
              i.focus();
              i.setSelectionRange(i.value.length, i.value.length);
            }
            el.scrollTop = p;
          }
        }
        if (e.target.dataset.in === "sheetcode" && S.ai.sheet) S.ai.sheet.code = e.target.value;
        if (e.target.dataset.in === "key") {
          S.ai.keyVal = e.target.value;
          S.ai.keyErr = "";
          const f = el.querySelector("[data-found]");
          if (f) f.textContent = keyMsg(S.ai.keyVal);
        }
      });
      on("keydown", (e: Dyn) => {
        if (e.target.dataset && e.target.dataset.in === "key" && e.key === "Enter") {
          const b = el.querySelector("[data-a=keyadd]");
          b && b.click();
          return;
        }
        if (e.key === "Escape" && S.ai.sheet) {
          S.ai.sheet = null;
          R();
          return;
        }
        const g = e.target.closest && e.target.closest("[data-a=grip]");
        if (g && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          const ord = S.ai.order,
            i = ord.indexOf(g.dataset.id),
            j = i + (e.key === "ArrowUp" ? -1 : 1);
          if (j < 0 || j >= ord.length) return;
          ord.splice(j, 0, ord.splice(i, 1)[0]!);
          R();
          emit(O(), { type: "order", ids: ord.slice() });
          const ng = el.querySelector(`[data-a=grip][data-id=${g.dataset.id}]`);
          ng && ng.focus();
        }
      });
      on("pointerdown", (e: Dyn) => {
        const g = e.target.closest("[data-a=grip]");
        if (!g || e.button) return;
        const list = el.querySelector("[data-list]"),
          rows = [...list.children],
          row = g.closest(".sy-row"),
          from = rows.indexOf(row);
        const rects = rows.map((r: Dyn) => r.getBoundingClientRect()),
          h = rects[from].height,
          y0 = e.clientY;
        let to = from;
        row.classList.add("drag");
        g.setPointerCapture(e.pointerId);
        e.preventDefault();
        rows.forEach((r: Dyn) => {
          if (r !== row) r.style.transition = "transform .16s ease";
        });
        const mv = (ev: Dyn) => {
          const dy = ev.clientY - y0;
          row.style.transform = `translateY(${dy}px)`;
          const c = rects[from].top + h / 2 + dy;
          let t = from;
          rects.forEach((r: Dyn, i: Dyn) => {
            if (i !== from && ((i < from && c < r.top + r.height / 2) || (i > from && c > r.top + r.height / 2)))
              t = i < from ? Math.min(t, i) : Math.max(t, i);
          });
          to = t;
          rows.forEach((r: Dyn, i: Dyn) => {
            if (r === row) return;
            r.style.transform =
              from < to && i > from && i <= to
                ? `translateY(${-h}px)`
                : from > to && i >= to && i < from
                  ? `translateY(${h}px)`
                  : "";
          });
        };
        const up = () => {
          g.removeEventListener("pointermove", mv);
          g.removeEventListener("pointerup", up);
          g.removeEventListener("pointercancel", up);
          if (to !== from) {
            const ord = S.ai.order;
            ord.splice(to, 0, ord.splice(from, 1)[0]!);
            emit(O(), { type: "order", ids: ord.slice() });
          }
          R();
        };
        g.addEventListener("pointermove", mv);
        g.addEventListener("pointerup", up);
        g.addEventListener("pointercancel", up);
      });
    }
    const TITLE: Record<string, Dyn> = {
      ai: "AI accounts",
      link: "Network",
      storage: "Storage",
      runtime: "Performance",
      install: "Computers",
    };
    const hint = (o: Dyn) => "Ask or change " + (TITLE[(o && o.view) || (cur && cur.opts.view) || "ai"] || "this page");
    function say(text: Dyn, o: Dyn) {
      const t = String(text || "").trim();
      if (!t) return false;
      const view = (o && o.view) || (cur && cur.opts.view) || "ai",
        R = () => {
          if (cur) render(cur.el, cur.opts);
        };
      const s = S.ai,
        st = S.storage,
        l = S.link;
      let ok = false;
      if (view === "ai") {
        const acctBy = (x: Dyn) => {
          x = x.toLowerCase().trim();
          return (
            s.order.find(
              (id: Dyn) =>
                s.accts[id].n.toLowerCase().includes(x) || x.includes(s.accts[id].n.toLowerCase().split(",")[0]),
            ) ||
            (/chatgpt|codex/.test(x)
              ? "gp"
              : /openai/.test(x)
                ? "ok"
                : /personal/.test(x)
                  ? "cp"
                  : /work|claude|anthropic/.test(x)
                    ? "cw"
                    : null)
          );
        };
        let am = t.match(/add (?:my |a |an |another )?(openai|anthropic|claude|chatgpt)\b/i);
        if (am) {
          if (/claude|anthropic/i.test(am[1]!)) {
            startSheet("claude");
            R();
          } else if (/chatgpt/i.test(am[1]!)) {
            startSheet("chatgpt");
            R();
          } else {
            s.key = true;
            s.keyVal = "";
            R();
            const i = cur && cur.el.querySelector("[data-in=key]");
            if (i) i.focus();
          }
          ok = true;
        } else if (SAMPLE && (am = t.match(/use (.+?) first/i)) && acctBy(am[1]) && s.order.includes(acctBy(am[1])!)) {
          const id = acctBy(am[1]);
          s.order.splice(s.order.indexOf(id!), 1);
          s.order.unshift(id!);
          R();
          ok = true;
        } else if (
          SAMPLE &&
          (am = t.match(/^remove (.+)/i)) &&
          acctBy(am[1]) &&
          s.order.includes(acctBy(am[1])!) &&
          !/priya|sam/i.test(am[1]!)
        ) {
          const id = acctBy(am[1]);
          s.rmd = { id, i: s.order.indexOf(id!), n: s.accts[id!].n };
          s.order = s.order.filter((x: Dyn) => x !== id);
          R();
          ok = true;
        } else if (SAMPLE && /which models|what models|models do i have|my models/i.test(t)) {
          s.models = true;
          R();
          ok = true;
        } else if (kindOf(t)) {
          s.key = true;
          s.keyVal = "";
          R();
          ok = true; /* a key said in the composer is never taken: the person pastes it in the field */
        } else if (!ok && /sign in/i.test(t) && /claude|chatgpt|codex/i.test(t)) {
          startSheet(/claude/i.test(t) ? "claude" : "chatgpt");
          R();
          ok = true;
        } else if (SAMPLE && !ok && /gemini|xai|openrouter|local model|other providers|more providers/i.test(t)) {
          s.more = true;
          ["gm", "xa", "or", "lm"].forEach((k: Dyn) => {
            if (!s.order.includes(k)) s.order.push(k);
          });
          R();
          ok = true;
        }
      } else if (!SAMPLE) {
        return false;
      } else if (view === "link") {
        if (/forward|relay/i.test(t)) {
          l.way = "fwd";
          l.ways = true;
          ok = true;
        } else if (/public|address/i.test(t)) {
          l.way = "addr";
          l.ways = true;
          ok = true;
        } else if (/same network|wi-?fi|lan/i.test(t)) {
          l.way = "net";
          l.ways = true;
          ok = true;
        }
        if (ok) R();
      } else if (view === "storage") {
        const m = t.match(/(?:erase|delete)\s+(?:(?:the\s+)?data\s+(?:of|for|about)\s+)?(.+)/i);
        if (m) {
          (st.open as Dyn).erase = true;
          st.ename = m[1]!.replace(/[.!]$/, "");
          ok = true;
        } else if (/export/i.test(t)) {
          (st.open as Dyn).export = true;
          ok = true;
        } else if (/report|problem/i.test(t)) {
          (st.open as Dyn).report = true;
          ok = true;
        } else if (/hold/i.test(t)) {
          (st.open as Dyn).hold = true;
          ok = true;
        } else if (/retention|keep and forget/i.test(t)) {
          ok = true;
        }
        if (ok) R();
      } else if (view === "install") {
        if (/go back|roll ?back/i.test(t)) {
          S.install.state = "rolledback";
          ok = true;
        } else if (/update/i.test(t)) {
          S.install.state = "updated";
          ok = true;
        }
        if (ok) R();
      }
      return ok;
    }
    api = {
      update: () => {
        el.classList.toggle("dark", opts.theme === "dark");
        el.setAttribute("data-theme", opts.theme === "dark" ? "dark" : "light");
        applyStart(opts);
        R();
      },
      say: (text: Dyn) => say(text, opts),
      hint: () => hint(opts),
    };
  };
  Promise.all([
    ctx.data.get("sys.load").catch(() => null),
    ctx.data.get("sys.accounts").catch(() => null),
    ctx.data.get("session.space").catch(() => null),
    mayShareKey(ctx.data, "sys.may-share"),
  ]).then(([load, accts, space, may]) => {
    if (gone) return;
    const base = cleanDeep(load ?? emptySys()) as Dyn;
    const named = (space as { name?: unknown } | null)?.name;
    if (typeof named === "string" && named) base.SPACE = cleanDeep(named);
    if (accts && typeof accts === "object") {
      base.ACCTS = cleanDeep(accts);
      base.MORE = {};
    } else if (!load) base.UNREAD = true;
    run(base, may);
  });
  return {
    update(c) {
      ctx = { ...ctx, ...c } as SurfaceCtx;
      sync();
      if (api) api.update();
    },
    say: (t) => !!api && api.say(t),
    hint: () => (api ? api.hint() : "Ask or change AI accounts"),
    unmount() {
      gone = true;
      ac.abort();
      el.innerHTML = "";
      el.classList.remove("v2", "v2-settings");
    },
  };
}
