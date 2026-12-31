// The Mail surface's screens as markup: state and data in, a string out. model.ts holds the state and the presses.
// Every value that came from data goes through esc() (surface rule 6).
import { esc } from "../esc.ts";
import { MAIL_FRAME_CSP_PICTURES, UNDO_MS, VIEWS, I, cap, face, firstName, hhmm, linksOf, mailFrameDoc, newCmp, para, slug, wordList } from "./parts.ts";
import type { Sent, State } from "./parts.ts";
import type { Answered, DayEvent, DayOverview, Letter, MailOverview, Msg, Need, TextsOverview } from "./queries.ts";
import { headLine } from "./head-line.ts";
import { shape } from "../shape.ts";

export interface ViewCtx {
  s: State;
  mail: MailOverview | null;
  texts: TextsOverview | null;
  day: DayOverview | null;
  theme: "light" | "dark";
  now: () => number;
  /** the agent that works this mail: its name and id; null when the product has not said (the screens then say "Your agent") */
  agent: { id: string; name: string } | null;
}

export function createViews(c: ViewCtx): { html(): string } {
  const { s, mail, texts, day, theme, now } = c;
  const A = c.agent?.name ?? "Your agent", AG = c.agent?.id ?? "agent";
  const needs = (): Need[] => (mail ? mail.needs : []);
  const tneeds = (): Need[] => (texts ? texts.needs : []);
  const live = (x: Sent | undefined): boolean => !!x && !!x.undoable && (!!x.pin || (x.holdUntil !== undefined ? now() < x.holdUntil : now() - x.at < UNDO_MS));
  const nPending = (): Need[] => needs().filter((n) => !s.sent[n.id]);
  const waiting = (): { mail: number; texts: number; day: number; total: number } => {
    const m = nPending().length, tx = tneeds().filter((n) => !s.sent[n.id]).length, d = day && day.ask && !s.sent[day.ask.id] ? 1 : 0;
    return { mail: m, texts: tx, day: d, total: m + tx + d };
  };
  const w = (a: string, txt: string, extra = ""): string => `<span role="button" tabindex="0" class="w" data-a="${a}" ${extra}>${txt}</span>`;
  const ib = (a: string, icon: string, tip: string, extra = ""): string => `<button class="ibt" data-a="${a}" title="${tip}" aria-label="${tip}" ${extra}>${icon}</button>`;
  const person = (name: string): string => `<span role="button" tabindex="0" class="w q" data-a="person" data-id="${esc(slug(name))}">${esc(name)}</span>`;

  /* ---- a thread ---- */
  const msgBody = (m: Msg, key: string): string => {
    if (m.html === undefined || s.plain[key]) return `<div class="mt${m.held ? " held" : ""}">${esc(m.txt)}</div>${m.html !== undefined ? `<div class="grey sm">${w("plain", "Show the formatted message", `data-id="${esc(key)}"`)}</div>` : ""}`;
    const pictures = s.images[key] !== undefined;
    const html = pictures ? s.images[key]! : m.html;
    const links = linksOf(html);
    return `<div class="mf"><iframe class="mhf" sandbox="" referrerpolicy="no-referrer" loading="lazy" title="${esc("Message from " + m.from)}" srcdoc="${esc(mailFrameDoc(html, pictures, theme === "dark"))}"></iframe>
      <div class="grey sm mfn">${m.imagesHeld && !pictures ? `${m.imagesHeld} ${m.imagesHeld === 1 ? "picture was" : "pictures were"} not loaded. ${w("images", "Show pictures", `data-id="${esc(key)}" data-m="${esc(m.id ?? "")}"`)}. ` : ""}${w("plain", "Show as plain text", `data-id="${esc(key)}"`)}</div>
      ${links.length ? `<div class="grey sm mfl">Links in this message: ${links.map((l) => `<button class="w lk" data-a="link" data-url="${esc(l.url)}" title="${esc(l.url)}">${esc(l.host)}</button>`).join(", ")}</div>` : ""}</div>`;
  };
  const thread = (msgs: Msg[], pre: string): string =>
    `<div class="th">${msgs.map((m, i) => `<div class="ms"><div class="mh">${m.agent ? face(AG, 16) + "<b>" + esc(A) + "</b>" : m.me ? "<b>You</b>" : person(m.from)}<span class="t">${esc(m.t)}${m.by ? ", by " + esc(m.by) : ""}</span></div>${msgBody(m, pre + ":" + i)}${m.files ? `<div class="grey sm">${m.files.length === 1 ? "File" : "Files"}: ${esc(m.files.join(", "))}</div>` : ""}</div>`).join("")}</div>`;

  const numberLine = (): string => { const nn = texts?.numbers.find((x) => x.id === s.tnum); return !nn || nn.id === "last" ? "the number they texted" : nn.number; };
  const draftBox = (n: Need, label: string, foot: string): string => {
    const ed = s.edit[n.id];
    if (!ed && !s.drafts[n.id]) return `<div class="dr rise"><div class="dl">${face(AG, 18)}<span>${label}</span></div><p class="grey">The draft could not be opened. Nothing was sent.</p><div class="ac">${w("leave", "Leave it", `data-id="${esc(n.id)}"`)}</div></div>`;
    return `<div class="dr rise"><div class="dl">${face(AG, 18)}<span>${label}</span></div>${headLine(n.send?.head)}${ed ? `<textarea class="ta" data-draft="${esc(n.id)}" rows="5" data-focus="1" aria-label="The reply">${esc(s.drafts[n.id] ?? "")}</textarea>` : `<div class="dt">${para(s.drafts[n.id] ?? "")}</div>`}
      ${s.note[n.id] ? `<div class="grey sm">${esc(s.note[n.id])}</div>` : ""}
      <div class="ac"><button class="pri" data-a="send" data-id="${esc(n.id)}">Send</button>${w("edit", ed ? "Done" : "Edit", `data-id="${esc(n.id)}"`)}<span class="gap"></span>${w("why", "See why", `data-id="${esc(n.id)}"`)}</div>
      ${foot ? `<div class="grey sm foot">${esc(foot)}</div>` : ""}</div>`;
  };

  const sentLine = (n: Need, st: Sent): string => {
    const who = person(n.who);
    switch (st.kind) {
      case "sending": return `<span>Sending to ${who}.</span>`;
      case "left": return `<span>${n.held ? `Dropped. Nothing was sent to ${who}.` : "Left as it is. Nothing will be sent."}</span>`;
      case "held": return `<span><b>Held for approval.</b> Nothing was sent to ${who} yet.${st.note ? " " + esc(st.note) : ""}</span>${w("leave", "Drop it", `data-id="${esc(n.id)}"`)}`;
      case "suppressed": return `<span><b>Not sent.</b> ${st.note ? esc(st.note) : `${who} is on a list that stops this.`} Nothing went out.</span>`;
      case "failed": return `<span><b>This did not send.</b> Nothing else was affected.${st.note ? " " + esc(st.note) : ""}</span>${w("retry", "Try again", `data-id="${esc(n.id)}"`)}`;
      default: return `<span>${st.kind === "sent" && !st.gone ? "Sending to" : "Sent to"} ${st.to ? esc(st.to) : who}${n.chan ? (st.ch === "mail" ? " by mail" : " by text") : ""}: ${esc(n.subj)}.${st.note ? " " + esc(st.note) : ""}</span>`;
    }
  };

  const needRow = (n: Need): string => {
    const st = s.sent[n.id];
    if (st) return `<li class="sl rise">${sentLine(n, st)}${live(st) ? ib("undo", I.undo, "Undo", `data-id="${esc(n.id)}"`) : ""}</li>`;
    const op = s.open === n.id;
    let body = "";
    if (op) {
      const ch = s.chan[n.id] ?? n.chan;
      body = `<div class="bd rise">${thread(n.thread, n.id)}
        ${n.held ? "" : `<div class="meta grey">${n.project ? "About " + w("project", "the demo calls goal") + ". " : ""}${w("ledger", "See why")} it came to you.</div>`}
        ${n.held ? `<div class="fail"><p><b>Held, and nothing was sent.</b> ${esc(A)} drafted this follow-up and your rule stopped it: <i>${esc(n.held.rule)}</i> ${esc(n.held.because)}</p>
          <div class="ac"><button class="pri" data-a="leave" data-id="${esc(n.id)}">Drop it</button>${w("ledger", "See why")}</div></div>`
        : n.stuck ? `<div class="fail"><p><b>This did not send.</b> The address bounced: <span class="mono">${esc(n.stuck.bad)}</span>.${n.stuck.found ? ` I found <span class="mono">${esc(n.stuck.found)}</span> on their site.` : ""}</p>
          <div class="ac">${n.stuck.found ? `<button class="pri" data-a="resend" data-id="${esc(n.id)}">Send to that address</button>` : ""}${w("leave", "Leave it", `data-id="${esc(n.id)}"`)}</div><p class="grey sm">Nothing else was affected.</p></div>`
        : n.chan ? draftBox(n, A + " drafted this reply, " + w("chan", "by " + (ch ?? "text"), `data-id="${esc(n.id)}"`), ch === "text" ? `Goes out from ${numberLine()}.` : `Goes out from ${mail?.from ?? "your address"}.`)
        : draftBox(n, A + " drafted this reply", "")}</div>`;
    }
    return `<li class="nr${op ? " open" : ""}"><button class="rh" data-a="topen" data-id="${esc(n.id)}" aria-expanded="${op}"><span class="l1"><b>${esc(n.who)}</b><span class="wt tn">${esc(n.wait)}</span></span>
      <span class="l2">${esc(n.subj)}${n.org ? `<span class="org">, ${esc(n.org)}</span>` : ""}</span><span class="sm1">${esc(n.sum)}</span><span class="why${n.amber ? " am" : ""}">${esc(n.why)}</span></button>${body}</li>`;
  };

  const letterRow = (x: Letter): string => {
    const op = s.lopen === x.id, got = s.letters[x.id];
    const body = !op ? "" : `<div class="bd rise">${Array.isArray(got) ? (got.length ? thread(got, x.id) : '<p class="grey">There is nothing to read here.</p>') : got === "failed" ? '<p class="grey">This letter could not be opened. Press it twice to try again.</p>' : shape("rows", 2)}</div>`;
    return `<li class="nr lt${x.unread ? " unread" : ""}${op ? " open" : ""}"><button class="rh" data-a="lopen" data-id="${esc(x.id)}" aria-expanded="${op}"><span class="l1"><b>${esc(x.who)}</b><span class="wt tn">${esc(x.wait)}</span></span>
      <span class="l2">${esc(x.subj)}${x.org ? `<span class="org">, ${esc(x.org)}</span>` : ""}</span></button>${body}</li>`;
  };

  /** The letter search led to: above the list, already open. */
  const oneCard = (): string => {
    const x = s.one;
    if (!x) return "";
    if (x === "loading") return shape("rows", 2);
    if (x === "failed") return '<p class="grey">That letter could not be opened.</p>';
    return `<section class="sec"><div class="lab">${esc(x.subj)}</div>${thread(x.msgs, "one")}</section>`;
  };

  const heartBlock = (a: Answered): string => {
    const h = s.heart[a.id];
    if (!h) return `<div class="ac"><button class="hb" data-a="heart" data-id="${a.id}">${I.heart}<span>Answer like this</span></button>${w("nolike", "Not like this", `data-id="${a.id}"`)}<span class="gap"></span>${w("ledger", "See why")}</div>`;
    if (h.s === "kept") return `<div class="ac kept"><span class="hon">${I.heartOn}</span><span>Kept. ${esc(A)} will answer these this way again.</span>${ib("unheart", I.undo, "Undo", `data-id="${a.id}"`)}<span class="gap"></span>${w("ledger", "See why")}</div>`;
    if (h.s === "ask") return `<div class="ac kept"><span>Say what was wrong with it.</span>${ib("unheart", I.undo, "Undo", `data-id="${a.id}"`)}</div>`;
    return `<div class="ac kept"><span>Understood. Kept as a rule for mail like this.</span>${ib("unheart", I.undo, "Undo", `data-id="${a.id}"`)}<span class="gap"></span>${w("ledger", "See why")}</div>`;
  };
  const ansRow = (a: Answered): string => {
    const op = s.aopen === a.id;
    const body = op ? `<div class="bd rise">${thread([{ from: a.who, t: "Today", txt: a.q }], a.id)}<div class="th"><div class="ms"><div class="mh">${face(AG, 16)}<b>${esc(A)}</b><span class="t">sent, ${a.when === "Yesterday" ? "yesterday" : esc(a.when) + " ago"}</span></div><div class="mt">${esc(a.r)}</div></div></div>${heartBlock(a)}</div>` : "";
    return `<li class="ar${op ? " open" : ""}"><button class="ah" data-a="aopen" data-id="${a.id}" aria-expanded="${op}"><span class="who">${esc(a.who)}</span><span class="subj">${esc(a.subj)}</span><span class="said">${esc(a.said)}</span><span class="when tn">${esc(a.when)}</span></button>${body}</li>`;
  };

  const rulesHTML = (): string => {
    if (!mail) return "";
    const r = mail.rules, ro = s.ropen;
    const cho = (k: "contracts" | "refunds" | "name" | "attach" | "news" | "topics"): string => {
      if (ro !== k) return "";
      if (k === "topics") return `<div class="ch rise">${r.topics.options.map((o) => { const on = r.topics.value.includes(o.id); return `<button class="co${on ? " on" : ""}" data-a="rv" data-k="topics" data-v="${esc(o.id)}" aria-pressed="${on}"><span class="tk">${on ? I.tick : ""}</span><span class="cl">${esc(o.label)}</span></button>`; }).join("")}</div>`;
      return `<div class="ch rise">${r[k].options.map((o) => { const on = r[k].value === o.id; return `<button class="co${on ? " on" : ""}" data-a="rv" data-k="${k}" data-v="${esc(o.id)}" aria-pressed="${on}"><span class="tk">${on ? I.tick : ""}</span><span class="cl">${esc(o.label)}<i>${esc(o.effect)}</i></span></button>`; }).join("")}</div>`;
    };
    const lab = (k: "contracts" | "refunds" | "name" | "attach" | "news"): string => r[k].options.find((o) => o.id === r[k].value)?.label ?? "";
    const ww = (k: string, txt: string): string => `<span role="button" tabindex="0" class="w${ro === k ? " on" : ""}" data-a="ro" data-k="${k}">${esc(txt)}</span>`;
    const tl = wordList(r.topics.options.filter((o) => r.topics.value.includes(o.id)).map((o) => o.label)) || "nothing yet";
    return `<section class="rp rise"><div class="lab">Rules</div>
      <p class="rs">${w("agent", esc(A))} answers anything about ${ww("topics", tl)}.</p>${cho("topics")}
      <p class="rs">She asks you first about ${ww("contracts", lab("contracts"))}, ${ww("refunds", lab("refunds"))} and ${ww("name", lab("name"))}.</p>${cho("contracts")}${cho("refunds")}${cho("name")}
      <p class="rs">She ${r.attach.value === "never" ? ww("attach", "never") + " sends" : "sends"} an attachment she did not write${r.attach.value === "never" ? "" : " " + ww("attach", "only after asking you")}.</p>${cho("attach")}
      <p class="rs">Newsletters and receipts are ${ww("news", lab("news"))}.</p>${cho("news")}
      ${r.custom.map((c) => `<p class="rs rise">${esc(c)}</p>`).join("")}</section>`;
  };

  const cmpResult = (): string => {
    if (s.view === "day") return dayCmp();
    const c = s.cmp;
    const back = s.tossed ? `<ul class="lst"><li class="sl rise"><span>Mail thrown away.</span>${ib("cback", I.undo, "Undo")}</li></ul>` : "";
    if (c.draft) {
      const d = c.draft, st = s.sent["c1"];
      if (st) return `<ul class="lst"><li class="sl rise">${st.kind === "held" ? `<span><b>Held for approval.</b> Nothing was sent to ${esc(d.to)} yet.${st.note ? " " + esc(st.note) : ""}</span>` : st.kind === "suppressed" ? `<span><b>Not sent.</b> ${esc(st.note ?? "A rule stopped it.")}</span>` : st.kind === "failed" ? `<span><b>This did not send.</b> Nothing else was affected.</span>` : st.kind === "sending" ? `<span>Sending to ${esc(d.to)}.</span>` : `<span>Sent to ${esc(d.to)}${d.text ? " by text" : ": " + esc(d.subj)}.</span>`}${live(st) ? ib("undo", I.undo, "Undo", 'data-id="c1"') : ""}</li></ul>`;
      if (d.hand) return `<div class="card dc rise"><div class="dl"><span>New mail</span><span class="gap"></span><button class="xb" data-a="cdismiss" aria-label="Close" title="Close">${I.x}</button></div>
        <label class="kv"><span class="k">To</span><span class="fld sm"><input data-cto="1" value="${esc(d.addr)}" data-focus="1" aria-label="To" autocomplete="off"></span></label>
        <label class="kv"><span class="k">Subject</span><span class="fld sm"><input data-csubj="1" value="${esc(d.subj)}" aria-label="Subject" autocomplete="off"></span></label>
        <textarea class="ta" data-cdraft="1" rows="6" aria-label="The message">${esc(d.body)}</textarea>
        ${c.note ? `<div class="grey sm">${esc(c.note)}</div>` : ""}
        <div class="ac"><button class="pri" data-a="send" data-id="c1">Send</button></div></div>`;
      return `<div class="card dc rise"><div class="dl">${face(AG, 18)}<span>${esc(A)} drafted this ${d.text ? "text" : "mail"}</span><span class="gap"></span><button class="xb" data-a="cdismiss" aria-label="Dismiss" title="Dismiss">${I.x}</button></div>
        <div class="kv"><span class="k">To</span><span>${person(d.to)} <span class="grey ${d.text ? "" : "mono"}">${esc(d.addr)}</span></span></div>
        ${d.text ? "" : `<div class="kv"><span class="k">Subject</span><span>${esc(d.subj)}</span></div>`}
        ${c.edit ? `<textarea class="ta" data-cdraft="1" rows="6" data-focus="1" aria-label="The message">${esc(d.body)}</textarea>` : `<div class="dt">${para(d.body)}</div>`}
        ${c.note ? `<div class="grey sm">${esc(c.note)}</div>` : ""}
        <div class="ac"><button class="pri" data-a="send" data-id="c1">Send</button>${w("cedit", c.edit ? "Done" : "Edit")}</div></div>`;
    }
    if (c.found) {
      if (!c.found.length) return back + `<div class="card rise"><p class="grey">Nothing matched. Try the person, the company or what it was about.</p></div>`;
      return back + `<div class="card fr rise"><div class="lab">${c.found.length === 1 ? "One match" : "Two matches"}</div><ul class="lst">${c.found.map((r) => `<li class="fi${c.fopen === r.id ? " open" : ""}"><button class="rh" data-a="fopen" data-id="${esc(r.id)}"><span class="l1"><b>${esc(r.who)}</b><span class="org">${esc(r.org)}</span><span class="wt">${esc(r.when)}</span></span><span class="l2">${esc(r.subj)}${r.has ? ' <i class="grey">' + esc(r.has) + "</i>" : ""}</span><span class="why">${esc(r.why)}</span></button>${c.fopen === r.id ? `<div class="bd rise"><div class="mt">${esc(r.ex ?? r.subj)}</div></div>` : ""}</li>`).join("")}</ul></div>`;
    }
    return back;
  };

  /* ---- mail ---- */
  const num = (cur: string | null, k: string, n: number): string => `<button class="num${cur === k ? " on" : ""}" data-a="filter" data-k="${k}" aria-pressed="${cur === k}">${n}</button>`;
  const filedBlock = (list: { who: string; subj: string; kind: string }[], line: string, openNow: boolean): string =>
    `<section class="sec"><button class="fline" data-a="filed" aria-expanded="${openNow}"><span>${esc(line)}</span><span class="chev${openNow ? " dn" : ""}">${I.chevR}</span></button>
      ${openNow ? `<ul class="lst fl rise">${list.map((x) => `<li class="fl1"><span class="who">${esc(x.who)}</span><span class="subj">${esc(x.subj)}</span><span class="when">${esc(x.kind.replace(/s$/, ""))}</span></li>`).join("")}</ul>` : ""}</section>`;

  const mailMain = (): string => {
    if (!mail) return "";
    const nP = nPending().length, f = s.f, handled = mail.needs.length - nP;
    const total = mail.needs.length + mail.answered.length + mail.filed.length;
    const showN = !f || f === "needs", showA = (!f || f === "answered") && mail.partial !== true, showF = (!f || f === "filed") && mail.partial !== true;
    const partial = mail.partial === true;
    const letters = mail.letters ?? [], unread = letters.filter((x) => x.unread).length;
    const headS = partial ? (nP === 0 ? "Nothing needs you." : `${num(f, "needs", nP)} ${nP === 1 ? "needs" : "need"} you.`) + (unread ? ` ${unread} not read.` : "") + (handled ? ` <span class="hd">You handled ${handled}.</span>` : "") : total === 0 ? "Nothing arrived since yesterday." : `${total} arrived since yesterday. ${esc(A)} answered ${num(f, "answered", mail.answered.length)}, filed ${num(f, "filed", mail.filed.length)}, and ${nP === 0 ? "nothing needs you" : num(f, "needs", nP) + " " + (nP === 1 ? "needs" : "need") + " you"}.${handled ? ` <span class="hd">You handled ${handled}.</span>` : ""}`;
    const fl: Record<string, string> = { needs: `Showing the ${nP} that need you.`, answered: `Showing the ${mail.answered.length} ${esc(A)} answered.`, filed: `Showing the ${mail.filed.length} filed.` };
    const aShown = s.more || f === "answered" || (s.aopen && mail.answered.findIndex((a) => a.id === s.aopen) >= 6) ? mail.answered : mail.answered.slice(0, 6);
    const kinds: Record<string, number> = {};
    for (const x of mail.filed) kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
    const filedLine = `${mail.filed.length} filed: ${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ")}`;
    return `<h1 class="hs">${headS}</h1>
      ${f ? `<div class="fnote grey">${fl[f]} ${w("clear", "Show everything")}</div>` : ""}
      ${s.rules ? rulesHTML() : ""}
      ${cmpResult()}
      ${showN && mail.needs.length ? `<section class="sec"><div class="lab">Needs you</div><ul class="lst">${mail.needs.map(needRow).join("")}</ul></section>` : ""}
      ${showA ? `<section class="sec"><div class="lab">${esc(A)} answered</div><ul class="lst">${aShown.map(ansRow).join("")}</ul>${aShown.length < mail.answered.length ? `<div class="more">${w("more", mail.answered.length - aShown.length + " more answered")}</div>` : ""}</section>` : ""}
      ${showF ? filedBlock(mail.filed, filedLine, s.filed || f === "filed") : ""}
      ${!f && (letters.length || mail.older) ? `<section class="sec"><div class="lab">All mail</div><ul class="lst">${letters.map(letterRow).join("")}</ul>${mail.older ? `<div class="more">${s.olderFailed ? '<p class="grey">Older mail could not be loaded.</p>' : ""}${w("older", "Show older mail")}</div>` : ""}</section>` : ""}`;
  };

  /* ---- texts ---- */
  const textsMain = (): string => {
    if (!texts) return "";
    const f = s.tf, nP = tneeds().filter((n) => !s.sent[n.id]).length, hd = texts.needs.length - nP;
    const total = texts.needs.length + texts.answered.length + texts.filed.length;
    const showN = !f || f === "needs", showA = (!f || f === "answered") && texts.partial !== true, showF = (!f || f === "filed") && texts.partial !== true;
    const partial = texts.partial === true;
    const headS = partial ? (nP === 0 ? "Nothing needs you." : `${num(f, "needs", nP)} ${nP === 1 ? "needs" : "need"} you.`) + (hd ? ` <span class="hd">You handled ${hd}.</span>` : "") : total === 0 ? "No texts since yesterday." : `${total} texts since yesterday. ${esc(A)} answered ${num(f, "answered", texts.answered.length)}, filed ${num(f, "filed", texts.filed.length)}, and ${nP === 0 ? "nothing needs you" : num(f, "needs", nP) + " " + (nP === 1 ? "needs" : "need") + " you"}.${hd ? ` <span class="hd">You handled ${hd}.</span>` : ""}`;
    const fl: Record<string, string> = { needs: `Showing the ${nP} that need you.`, answered: `Showing the ${texts.answered.length} ${esc(A)} answered.`, filed: `Showing the ${texts.filed.length} filed.` };
    const aShown = s.tmore || f === "answered" || (s.aopen && texts.answered.findIndex((a) => a.id === s.aopen) >= 5) ? texts.answered : texts.answered.slice(0, 5);
    const nsel = texts.numbers.find((x) => x.id === s.tnum) ?? texts.numbers[0];
    const numbers = !nsel ? "" : `<section class="sec rs-w"><p class="rs">Texts go out from <span role="button" tabindex="0" class="w${s.tnumOpen ? " on" : ""}" data-a="tnum">${esc(nsel.number)}</span>.</p>
      ${s.tnumOpen ? `<div class="ch rise">${texts.numbers.map((o) => `<button class="co${s.tnum === o.id ? " on" : ""}" data-a="tnumv" data-v="${esc(o.id)}" aria-pressed="${s.tnum === o.id}"><span class="tk">${s.tnum === o.id ? I.tick : ""}</span><span class="cl">${esc(o.label)}<i>${esc(o.effect)}</i></span></button>`).join("")}</div>` : ""}</section>`;
    return `<h1 class="hs">${headS}</h1>${f ? `<div class="fnote grey">${fl[f]} ${w("clear", "Show everything")}</div>` : ""}${cmpResult()}
      ${showN && texts.needs.length ? `<section class="sec"><div class="lab">Needs you</div><ul class="lst">${texts.needs.map(needRow).join("")}</ul></section>` : ""}
      ${showA ? `<section class="sec"><div class="lab">${esc(A)} answered</div><ul class="lst">${aShown.map(ansRow).join("")}</ul>${aShown.length < texts.answered.length ? `<div class="more">${w("more", texts.answered.length - aShown.length + " more answered")}</div>` : ""}</section>` : ""}
      ${showF ? filedBlock(texts.filed, `${texts.filed.length} filed: ${texts.filed.length - 1} notices from the carrier, 1 report`, s.tfiled || f === "filed") : ""}
      ${!f ? numbers : ""}`;
  };

  /* ---- the day ---- */
  const events = (): DayEvent[] => (day ? day.events : []).concat(s.dadd && s.dadd.done ? [s.dadd.done] : []).sort((a, b) => a.min - b.min);
  const dayAskRow = (): string => {
    const ask = day?.ask; if (!ask) return "";
    const d1 = s.sent[ask.id];
    if (d1) {
      const txt = d1.kind === "moved" ? `Moved to ${esc(ask.to)}. ${esc(A)} told ${person(ask.who)}.` : d1.kind === "kept" ? `Kept ${esc(ask.from)}. ${esc(A)} told ${person(ask.who)}.` : d1.kind === "held" ? `<b>Held for approval.</b> ${person(ask.who)} was not told yet.${d1.note ? " " + esc(d1.note) : ""}` : d1.kind === "failed" ? `<b>This did not go.</b> Nothing else was affected.` : `${esc(A)} will answer ${person(ask.who)} with what you said.`;
      return `<li class="sl rise"><span>${txt}</span>${live(d1) ? ib("undo", I.undo, "Undo", `data-id="${esc(ask.id)}"`) : ""}</li>`;
    }
    return `<li class="nr"><div class="rh st"><span class="l1"><b>${esc(ask.who)}</b><span class="wt tn">${esc(ask.wait)}</span></span><span class="l2">${esc(ask.org)}</span>
      <span class="sm1">${esc(ask.q)}</span><span class="why">${esc(ask.det)}</span></div>
      <div class="ac pa"><button class="pri" data-a="dyes" data-id="${esc(ask.id)}">Yes, move it</button><button class="sbt" data-a="dkeep" data-id="${esc(ask.id)}">Keep ${esc(firstWord(ask.from))}</button></div></li>`;
  };
  const firstWord = (x: string): string => x.split(" ")[0] ?? x;
  const waitMain = (): string => {
    const c = waiting(), all = needs().length + tneeds().length + (day?.ask ? 1 : 0), done = all - c.total;
    const nb = (k: string, n: number): string => `<button class="num" data-a="view" data-k="${k}">${n}</button>`;
    const parts = [c.mail ? nb("mail", c.mail) + " in mail" : "", c.texts ? nb("texts", c.texts) + (c.texts === 1 ? " text" : " texts") : "", c.day ? nb("day", c.day) + " about your day" : ""].filter(Boolean);
    const headS = c.total ? `${c.total} ${c.total === 1 ? "message waits" : "messages wait"} for you: ${wordList(parts)}.${done ? ` <span class="hd">You handled ${done}.</span>` : ""}` : `No messages wait for you.${done ? ` <span class="hd">You handled ${done} today.</span>` : ""}`;
    const sec = (lab: string, rows: string, k: string, l2: string): string => `<section class="sec"><div class="lab">${lab} ${w("view", l2, `data-k="${k}"`)}</div><ul class="lst">${rows}</ul></section>`;
    return `<h1 class="hs">${headS}</h1>${cmpResult()}
      ${sec("Mail", needs().map(needRow).join(""), "mail", "All mail")}
      ${sec("Texts", tneeds().map(needRow).join(""), "texts", "All texts")}
      ${sec("Your day", dayAskRow(), "day", "Today")}`;
  };
  const dayMain = (): string => {
    if (!day) return "";
    const ev = events(), nxt = ev.find((e) => e.min >= day!.nowMin), d1 = day.ask ? s.sent[day.ask.id] : undefined;
    const headS = `${ev.length} things today.${nxt ? " Next: " + esc(nxt.txt.replace(/[.]$/, "")) + " at " + esc(nxt.time) + ". " + esc(nxt.note ?? "") : " Nothing more today."}`;
    const arr = day.arranged.map((m) => ({ ...m, off: !!s.undone[m.id] }));
    if (d1 && d1.kind === "moved" && day.ask) arr.unshift({ id: "m0", what: `${esc(A)} moved the call with ${day.ask.who} to ${day.ask.to}.`, why: `You said yes. ${esc(A)} told ${firstName(day.ask.who)}.`, undo: false, off: false });
    return `<h1 class="hs">${headS}</h1>${cmpResult()}
      <section class="sec"><div class="lab">Needs you</div><ul class="lst">${dayAskRow()}</ul></section>
      <section class="sec"><div class="lab">Today</div><ul class="lst">${ev.map((e) => `<li class="dl1${e.done ? " dn" : ""}"><span class="tm tn">${esc(e.time)}</span><span class="ds">${esc(e.txt)}${e.done ? " Done." : ""}${e.note ? ' <span class="grey">' + esc(e.note) + "</span>" : ""}${e.project ? " " + w("project", "See the goal") : ""}</span></li>`).join("")}</ul></section>
      <section class="sec"><div class="lab">${esc(A)} arranged</div><ul class="lst">${arr.map((m) => m.off ? `<li class="ar2 sl"><span>Put back. ${esc(A)} will not do that again.</span></li>` : `<li class="ar2"><div class="aw"><span>${esc(m.what)}</span>${m.undo ? ib("dundo", I.undo, "Undo", `data-id="${esc(m.id)}"`) : ""}</div><div class="why">${esc(m.why)} ${w("ledger", "See why")}</div></li>`).join("")}</ul></section>`;
  };
  const dayCmp = (): string => {
    const a = s.dadd; if (!a) return "";
    if (a.done) return `<ul class="lst"><li class="sl rise"><span>Added: ${esc(a.done.txt.replace(/[.]$/, ""))}, today at ${esc(a.done.time)}.</span>${ib("dundo2", I.undo, "Undo")}</li></ul>`;
    return `<div class="card dc rise"><div class="dl">${face(AG, 18)}<span>${esc(A)} found a time</span><span class="gap"></span><button class="xb" data-a="cdismiss" aria-label="Dismiss" title="Dismiss">${I.x}</button></div>
      <div class="dt"><p>${esc(a.txt)}</p><p class="grey">${esc(a.note)}</p></div><div class="ac"><button class="pri" data-a="dadd">Add it</button></div></div>`;
  };

  /* ---- the person ---- */
  const personCard = (): string => {
    const p = s.person; if (!p) return "";
    const cnt = (n: number, a: string, b: string): string => n + " " + (n === 1 ? a : b);
    const grp = (lab: string, rows: [string, string][]): string => rows.length ? `<div class="pg"><div class="lab">${lab}</div><ul class="lst">${rows.map((r) => `<li class="pl"><span>${esc(r[0])}</span><span class="when tn">${esc(r[1])}</span></li>`).join("")}</ul></div>` : "";
    const notes = p.notes.length ? `<div class="pg"><div class="lab">Notes agents kept</div><ul class="lst">${p.notes.map((n) => `<li class="pn">${face(n[0], 18)}<span>${esc(n[1])}</span></li>`).join("")}</ul></div>` : "";
    return `<section class="pc rise"><div class="pt"><b>${esc(p.name)}</b><span class="grey">${esc(p.role)}</span><span class="gap"></span><button class="xb" data-a="pclose" aria-label="Close" title="Close">${I.x}</button></div>
      <p class="pd">${cnt(p.mail.length, "mail", "mails")}, ${cnt(p.texts.length, "text", "texts")} and ${cnt(p.calls.length, "call", "calls")}. ${esc(p.deal)}</p>
      ${grp("Mail", p.mail)}${grp("Texts", p.texts)}${grp("Calls", p.calls)}${notes}
      <div class="ac">${w("popen", "Open their page", `data-id="${esc(p.id)}"`)}</div></section>`;
  };

  const topRow = (): string => `<div class="top"><span class="tabs" role="tablist">${VIEWS.map(([k, l]) => `<button class="tb${s.view === k ? " on" : ""}" role="tab" aria-selected="${s.view === k}" data-a="view" data-k="${k}">${l}</button>`).join("")}</span>
    <span class="gap"></span>${s.view === "mail" && mail && mail.rules.refunds.options.length ? ib("rules", I.gear, "Rules", s.rules ? 'data-on="1"' : "") : ""}</div>`;


  const html = (): string => {
    const body = s.error ? `<h1 class="hs">${esc(s.error)}</h1><p><button class="pri" data-a="reload">Try again</button></p>` : !mail ? shape("rows", 5) : s.view === "texts" ? textsMain() : s.view === "day" ? dayMain() : s.view === "wait" ? waitMain() : mailMain();
    return `<div class="sc"><div class="col">${topRow()}${s.view === "mail" ? oneCard() : ""}${personCard()}${body}<div class="pad"></div></div></div>`;
  };

  return { html };
}
