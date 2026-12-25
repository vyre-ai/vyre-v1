import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { shape } from '../shape.ts';

/** The words a person is told when the claim cannot go on. A refusal from the product is shown as it says it; these are for what is wrong before anything is sent. */
const DSTATES = ['out', 'other', 'mail', 'expired', 'invite', 'invite-in', 'used', 'asleep', 'device', 'password', 'second', 'unclaimed'];
const NEED = {
  company: "Enter the company name.",
  name: "Enter your name.",
  username: "A username is 3 to 24 letters, digits, dot, dash or underscore, starting with a letter.",
  password: "A password needs at least 8 characters.",
  match: "The two passwords are not the same.",
} as const;

export const usernameOk = (u: string): boolean => /^[a-z][a-z0-9._-]{2,23}$/.test(u);

/**
 * The part of the door that signs in with a password and the claim of a new Space, moved out of start.ts. `c` carries what it uses from the surface's closure.
 * Nothing typed here is drawn back: a password field is always empty when drawn, the password and the code are kept in memory only until they are sent, and the recovery code the
 * product makes at the claim is shown once, from the answer, and not kept.
 */
export function makePartsDoor(c: Dyn) {
  const { ST, ctx, render, topH, ib, IC, failed, handOver, tell, PPL, SPACE, DEMO } = c;

  /** The sentence for what came back: the product's own words when it has them. */
  const said = (e: Dyn): string => String((e && (e.sentence || e.message)) || "That did not work. Try again.");

  /** Sign in with the username and password (and the code, when a second step is asked). The answer says done, or that a second step is owed; a refusal is a plain line. */
  function doorSubmit(o: Dyn, code?: string) {
    const d = ST.door;
    const cred = d.cred;
    if (!cred || !cred.user || !cred.pw) { d.err = "Enter your username and password."; return render(o); }
    d.busy = { via: "password", step: 1 };
    d.err = "";
    render(o);
    ctx.data
      .act("start.sign-in", { via: "password", username: cred.user, password: cred.pw, ...(code ? { code } : {}) })
      .then((r: Dyn) => {
        if (ST.door !== d) return;
        if (r && r.second) { d.busy = null; d.prev = "password"; d.s = "second"; render(o); return; }
        d.busy.step = 2;
        d.cred = null;
        render(o);
        doorDone(o, d, "password");
      })
      .catch((e: Dyn) => {
        if (ST.door !== d) return;
        d.busy = null;
        if (handOver(e, "password")) return render(o);
        d.user = (d.cred && d.cred.user) || "";
        // a wrong code keeps the name and password for the next code; a wrong password is typed again
        if (d.s !== "second") d.cred = null;
        d.code = "";
        d.err = said(e);
        render(o);
      });
  }

  /** The claim page: who the owner is, then the recovery code to keep, then on. */
  function viewClaim(o: Dyn): string {
    const k = ST.claim, sp = (ST.opt && ST.opt.name) || "your Space";
    const field = (key: string, label: string, type = "text", extra = "", val = "") =>
      `<div class="sr-fld"><input data-k="${key}" type="${type}" placeholder="${label}" aria-label="${label}" ${extra} value="${E(val)}"></div>`;
    const err = k.err ? `<p class="sr-g">${E(k.err)}</p>` : "";
    if (k.stage === "saved") return `<div class="sr-in mid">${topH(false, sp)}<div class="sr-col dr">${shape("rows", 3)}</div></div>`;
    if (k.stage === "recovery")
      return `<div class="sr-in mid">${topH(false, sp)}<div class="sr-col dr"><h1 class="sr-one">Save your recovery code.</h1><p class="sr-g">If you forget your password, this code lets you set a new one. This is the only time you will see it. Do not close this page until you have saved it. If you lose it, a new one can be made later in Settings, under Security.</p><p class="sr-g"><code class="sr-code" data-r="recovery">${E(k.code)}</code> ${ib("ccopy", IC.copy, "Copy the code")}</p><div class="sr-act"><button class="sr-btn" data-a="csaved">I saved it, continue</button></div></div></div>`;
    return `<div class="sr-in mid">${topH(false, sp)}<div class="sr-col dr"><h1 class="sr-one">Set up ${E(sp)}.</h1>${ST.opt && !ST.opt.name ? field("cco", "Company name", "text", 'autocomplete="organization"', k.co || "") : ""}${field("cname", "Your name", "text", 'autocomplete="name"', k.name)}${field("cuser", "Username", "text", 'autocomplete="username" autocapitalize="none" spellcheck="false"', k.user)}${field("cpw", "Password", "password", 'autocomplete="new-password"')}${field("cpw2", "Type it again", "password", 'autocomplete="new-password"')}${err}<div class="sr-act"><button class="sr-btn" data-a="cgo"${k.busy ? " disabled" : ""}>${k.busy ? "Setting up" : "Continue"}</button></div>${ST.opt && ST.opt.code ? `<p class="sr-g" data-claim-code>Check this code matches the one your server printed: ${E(ST.opt.code)}</p>` : ""}</div></div>`;
  }

  /** The claim is told to the host with what the owner typed; the host makes the recovery code and the keys, and answers with the code to show. */
  function claimGo(o: Dyn) {
    const k = ST.claim;
    if (k.busy) return;
    const user = k.user.trim().toLowerCase();
    const noName = !!ST.opt && !ST.opt.name;
    const bad = noName && !(k.co || "").trim() ? NEED.company : !k.name.trim() ? NEED.name : !usernameOk(user) ? NEED.username : k.pw.length < 8 ? NEED.password : k.pw !== k.pw2 ? NEED.match : "";
    if (bad) { k.err = bad; return render(o); }
    k.busy = true;
    k.err = "";
    render(o);
    const sent = { name: k.name.trim(), username: user, password: k.pw, ...(noName ? { spaceName: k.co.trim() } : {}) };
    k.pw = "";
    k.pw2 = "";
    ctx.data.act("start.claim", sent).then((r: Dyn) => {
      k.busy = false;
      if (!r || typeof r.recoveryCode !== "string") { k.err = "The Space did not answer. Try again."; return render(o); }
      k.stage = "recovery";
      k.code = r.recoveryCode;
      render(o);
    }).catch((e: Dyn) => {
      k.busy = false;
      if (e && e.name === "NotAvailableError") k.err = "Claiming is not available here.";
      else k.err = said(e);
      render(o);
      failed(e);
    });
  }

  /** Presses on the claim page. */
  function claimClick(o: Dyn, a: Dyn): boolean {
    const k = ST.claim;
    if (a === "cgo") { claimGo(o); return true; }
    if (a === "ccopy") { ctx.data.act("start.clipboard", { text: k.code }).catch(failed); return true; }
    if (a === "csaved") { k.code = ""; k.stage = "saved"; render(o); ctx.data.act("start.claim-done", {}).catch(failed); return true; }
    return false;
  }

  /** What is typed in the door's and the claim's fields: kept in memory, never drawn back, never put in the address or storage. */
  function typed(o: Dyn, key: string, value: string): boolean {
    const d = ST.door, k = ST.claim;
    if (key === "duser" && d) (d.cred ||= { user: "", pw: "" }).user = value.trim().toLowerCase();
    else if (key === "dpw" && d) (d.cred ||= { user: d.user || "", pw: "" }).pw = value;
    else if (key === "dcode" && d) d.code = value.replace(/\D/g, "").slice(0, 6);
    else if (key === "cname") k.name = value;
    else if (key === "cco") k.co = value;
    else if (key === "cuser") k.user = value;
    else if (key === "cpw") k.pw = value;
    else if (key === "cpw2") k.pw2 = value;
    else return false;
    return true;
  }

  /** Presses on the door's own forms. */
  function doorFormClick(o: Dyn, a: Dyn): boolean {
    const d = ST.door;
    if (a === "dsubmit") { doorSubmit(o); return true; }
    if (a === "dcodego") { if (d.code && d.code.length === 6) doorSubmit(o, d.code); else { d.err = "Enter the 6 digit code."; render(o); } return true; }
    return false;
  }

  function doorFresh(st: Dyn) {
    const s = DSTATES.filter((x: Dyn) => st.includes(x))[0] || (ST.opt && ST.opt.unclaimed ? 'unclaimed' : 'out'), get = (k: Dyn, d: Dyn) => { const t = st.find((x: Dyn) => x.indexOf(k + '=') === 0); return t ? t.slice(k.length + 1) : d; };
    const who = get('who', /^(invite|used)/.test(s) ? 'sam' : 'jordan');
    const user = (ST.opt && ST.opt.user) || '';
    // a username the device already knows goes straight to the password
    const only = ST.opt && !ST.opt.github && !(ST.opt.sso || []).length;
    const at = s === 'out' && ST.opt && ST.opt.password && (user || only) ? 'password' : s;
    return { user, err: (ST.opt && ST.opt.line) || '', check: false, prev: at === s ? '' : s, direct: at !== s && !!only, s: at, who, space: get('space', (ST.opt && ST.opt.name) || SPACE), line: get('line', ''), busy: null, pass: false, mailTo: (PPL[who] || PPL.jordan)![1], sent: DEMO && s === 'mail' && st.includes('sent'), asked: false, wake: false, tried: false, ok: false };
  }
  function doorDone(o: Dyn, d: Dyn, via?: Dyn) { o.onAction && o.onAction({ type: 'in', who: d.who, via: via || 'passkey', space: d.space === 'own' ? 'own' : 'northwind' }); }
  /** Sign in by one of the product's ways. The line under the one-line heading follows the injected flow: step 1 while it runs, step 2 when it reports success, the flow's own plain line when it refuses. */
  function doorProv(o: Dyn, via: Dyn) {
    const d = (ST as Dyn).door; d.busy = { via, step: 1 }; d.err = ''; render(o);
    ctx.data.act('start.sign-in', { via, who: d.who, space: d.space }).then(() => {
      if ((ST as Dyn).door !== d || !d.busy) return;
      d.busy.step = 2; render(o); doorDone(o, d, via);
    }).catch((e: Dyn) => {
      if ((ST as Dyn).door !== d) return;
      d.busy = null; if (handOver(e, via)) { render(o); return; } d.err = String((e && e.message) || 'That did not work. Try again.'); render(o);
    });
  }
  /** A new device waits for approval from a signed-in one; the door says so when it does (watch), never on a timer. */
  function doorDevice(o: Dyn) {
    const d = (ST as Dyn).door; if (d.devT) return; d.devT = 1;
    d.devStop = ctx.data.watch('start.device', { who: d.who }, (v: Dyn) => {
      if ((ST as Dyn).door !== d || d.s !== 'device') return;
      if (v === null) { d.na = true; render(o); return; }
      if (!v || !v.approved) return;
      d.na = false; d.ok = true; render(o); doorDone(o, d, 'approval');
    });
  }
  function doorClick(o: Dyn, a: Dyn, b: Dyn) {
    const d = (ST as Dyn).door, moved = () => o.onAction && o.onAction({ type: 'door', s: d.s });
    if (a === 'dpass') { doorProv(o, 'passkey'); return true; }
    // the field is turned over in place: a redraw would empty it
    if (a === 'dshow') { const f = o.el.querySelector('[data-k=dpw]'); if (f) { const show = f.type === 'password'; f.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; } return true; }
    if (a === 'dpw') { d.prev = d.s; d.s = 'password'; d.err = ''; render(o); moved(); return true; }
    if (a === 'dpassok') { doorProv(o, 'passkey'); return true; }
    if (a === 'dpassno') { d.pass = false; render(o); return true; }
    if (a === 'dprov') { doorProv(o, b.dataset.v); return true; }
    // these leave the page or hand it to the host: a single sign-on provider, the recovery page, the list of Spaces
    if (a === 'dsso') { ctx.data.act('start.sso', { title: b.dataset.v }).catch(failed); return true; }
    if (a === 'drecover') { ctx.data.act('start.recover', {}).catch(failed); return true; }
    if (a === 'dlist') { ctx.data.act('start.back', {}).catch(failed); return true; }
    if (a === 'dcheck') { d.check = true; render(o); return true; }
    if (a === 'dgo') { if (d.ok) doorDone(o, d, 'approval'); return true; }
    if (a === 'dmail') { d.prev = d.s; d.s = 'mail'; d.sent = false; render(o); moved(); const f = o.el.querySelector('[data-k=dmailto]'); if (f) { f.focus(); f.select && f.select(); } return true; }
    if (a === 'dsend') { sendLink(o, d); return true; }
    if (a === 'dlink') { doorProv(o, 'link'); return true; }
    if (a === 'dback') { if (d.s === 'second' && d.cred) d.cred.pw = ''; d.s = d.prev && d.prev !== 'mail' ? d.prev : 'out'; d.prev = ''; d.sent = false; d.err = ''; render(o); moved(); return true; }
    if (a === 'dother' || a === 'dsignin') { d.prev = d.s; d.s = 'other'; render(o); moved(); return true; }
    if (a === 'dotheracct') { d.s = 'invite'; render(o); moved(); return true; }
    if (a === 'ddevice') { d.prev = d.s; d.s = 'device'; d.ok = false; d.devT = 0; render(o); moved(); doorDevice(o); return true; }
    if (a === 'djoin') { doorProv(o, 'passkey'); return true; }
    if (a === 'dasknew') { whenDone(o, d, tell({ type: 'ask-invite', who: d.who }), () => { d.asked = true; }); return true; }
    if (a === 'dtry') { whenDone(o, d, ctx.data.act('start.try-space', { space: d.space }), () => { d.tried = true; }); return true; }
    if (a === 'dwake') { whenDone(o, d, ctx.data.act('start.wake-mail', { space: d.space }), () => { d.wake = true; }); return true; }
    if (a === 'down') { d.space = 'own'; doorProv(o, 'own'); return true; }
    return false;
  }
  /** The screen says a thing happened only once the host did it; else it says it cannot yet. */
  function whenDone(o: Dyn, d: Dyn, p: Promise<unknown>, then: () => void) {
    d.err = '';
    const no = () => { d.err = 'That did not work here. Try another way to sign in.'; render(o); };
    p.then((r: unknown) => { if ((ST as Dyn).door !== d) return; if (r === false) return no(); then(); render(o); })
      .catch((e: Dyn) => { if ((ST as Dyn).door !== d) return; if (e && e.name === 'NotAvailableError') return no(); failed(e); d.err = said(e); render(o); });
  }
  /** Ask for the address first when there is none. */
  function sendLink(o: Dyn, d: Dyn) {
    const show = (sent: boolean) => { if (d.s !== 'mail') d.prev = d.s === 'expired' ? 'out' : d.s; d.s = 'mail'; d.sent = sent; o.onAction && o.onAction({ type: 'door', s: d.s }); };
    if (!d.mailTo) { if (d.s === 'mail') d.err = 'Enter your email address.'; else show(false); return render(o); }
    whenDone(o, d, ctx.data.act('start.send-link', { to: d.mailTo, space: d.space }), () => show(true));
  }

  return { viewClaim, claimClick, typed, doorFormClick, doorFresh, doorDevice, doorClick };
}
