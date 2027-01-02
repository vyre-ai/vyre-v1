// Settings, AI accounts: each account's row, and the repair, rename and removal offered when it is open.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { keyShareHtml, keyWhoHtml, whoUnsaid } from "../key-who.ts";
import { headline, refOf, rowFacts } from "./ai-rows.ts";
import { face } from "../team/face.ts";

export function makeAiPage(c: Dyn) {
  const { GRIP, policyBlock, clock, S, SAMPLE, L, SPACE, joinAnd, pw, btn, cancelW, inp, AIPROV, AIREAD, AGENT_NAMES, CHAT_NAMES, LONG_PROJECTS, mword } = c;
  const agentName = (id: Dyn): string => {
    const n = AGENT_NAMES && typeof AGENT_NAMES[id] === "string" ? AGENT_NAMES[id] : "";
    return n || "an agent";
  };
  const chatName = (id: Dyn): string => (CHAT_NAMES && typeof CHAT_NAMES[id] === "string" ? CHAT_NAMES[id] : "");

  const signFlow = (sg: Dyn) => L(`${sg.err ? E(sg.err) : !sg.flow ? 'Starting the sign-in.' : `${sg.href ? `<a href="${E(sg.href)}" target="_blank" rel="noopener noreferrer">Open the sign-in</a>` : ''}${sg.flow.userCode ? ` Enter this code there: <b>${E(sg.flow.userCode)}</b>.` : ''}${sg.flow.needsCode ? ` ${inp('signcode', 'Paste the code', '', 'password')} ${btn('Continue', 'aisigncode', '', 'pri')}` : ' Waiting for you in the browser.'}`} ${pw('Cancel', 'aisignx', '', 'q')}`);

  const icon = (d: string) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const chev = `<span class="sy-chev">${icon('<path d="M6.5 4.5L10 8l-3.5 3.5"/>')}</span>`;
  const userIcon = icon('<circle cx="8" cy="5.5" r="2.6"/><path d="M3 13.5c.6-2.6 2.5-3.8 5-3.8s4.4 1.2 5 3.8"/>');
  const keyIcon = icon('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>');
  const infoIcon = icon('<circle cx="8" cy="8" r="5.5"/><path d="M8 7.3v3.4M8 5.3v.1"/>');
  const ADD: [string, string, string][] = [['claude', userIcon, 'Sign in with Claude'], ['gpt', userIcon, 'Sign in with ChatGPT'], ['key', keyIcon, 'Paste a key']];
  const who = (id: Dyn): string => { const n = SAMPLE ? String(id).charAt(0).toUpperCase() + String(id).slice(1) : agentName(id); return n.charAt(0).toUpperCase() + n.slice(1); };

  function row(id: Dyn, i: number, d: string, open: boolean): string {
    const x = S.ai.accts[id], f = rowFacts(x, S.ai.live?.limits[refOf(x)], SAMPLE, id, clock.now());
    const faces = f.runs.length ? `<span class="sy-faces">${f.runs.map((r: string) => `<span title="${E(who(r))} uses this account">${face(r, 22, 'working')}</span>`).join('')}</span>` : '';
    const bar = f.pct === undefined ? '' : `<span class="sy-bar${f.pct > 80 ? ' warn' : ''}"><i style="width:${f.pct}%"></i></span>`;
    const grip = SAMPLE || (S.ai.live?.read && refOf(x)) ? `<button class="sy-grip" data-a="aigrip" data-id="${id}" aria-label="Move ${E(x.n)}. Up and down arrows reorder." title="Drag to reorder">${GRIP}</button>` : '<span class="sy-grip" aria-hidden="true"></span>';
    return `<div class="sy-row${open ? ' open' : ''}" data-id="${id}"><div class="sy-main" style="padding-right:0">${grip}<span class="sy-no">${i + 1}</span><button class="sy-t" data-a="acc" data-id="${id}" aria-expanded="${open}"><b>${E(x.n)}</b><span>${E(f.sub)}</span>${bar.replace('sy-bar', 'sy-bar sy-under')}</button><button class="sy-r" data-a="acc" data-id="${id}" aria-label="Open ${E(x.n)}" style="padding:6px 4px 6px 8px">${faces}<span class="sy-gauge">${bar}${f.right === undefined ? '' : `<span class="dim" style="font-size:13px">${E(f.right)}</span>`}</span>${chev}</button></div>${d}</div>`;
  }

  function pAI() {
    const a = S.ai, A = a.accts;
    const rows = a.order.map((id: Dyn, i: number) => {
      const x = A[id], open = !!S.open['acc-' + id];
      let d = "";
      if (open) {
        const canEdit = !(x.spaceKey === true && !a.may.ask);
        const names: string[] = [...new Set<string>((x.uses || []).map((u: Dyn) => agentName(u)))];
        const byAgents = names.length ? `Used by ${joinAnd(names.map((n: string) => E(n)))}.` : '';
        const chats: string[] | null = Array.isArray(x.chats) ? [...new Set<string>(x.chats.map(String))] : null;
        let used: string;
        if (chats === null) {
          const agentPart = names.length ? byAgents : x.tokens > 0 ? '' : 'No agent uses it.';
          const chatPart = x.tokens > 0 ? 'Used in chats.' : '';
          used = [agentPart, chatPart, 'Vyre cannot list the chats that use it yet.'].filter(Boolean).join(' ');
        } else if (chats.length === 0) {
          used = names.length ? `${byAgents} No chat uses it.` : 'No agent or chat uses it.';
        } else {
          const chatNames = [...new Set<string>(chats.map(chatName).filter((n: string) => n !== ''))];
          const more = chats.length - chatNames.length;
          const chatPart = !chatNames.length ? 'Used in chats.' : more > 0 ? `Used in chats, including ${joinAnd(chatNames.map((n: string) => E(n)))}.` : `Used in chats: ${joinAnd(chatNames.map((n: string) => E(n)))}.`;
          used = [byAgents, chatPart].filter(Boolean).join(' ');
        }
        const repair = !canEdit ? '' : x.repair === 'signin'
          ? (a.sign && a.sign.id === id ? '' : L(btn('Sign in again', 'aiagain', `data-id="${id}"`, 'pri')))
          : a.rep === id
            ? x.repair === 'address'
              ? L(`New address for ${E(x.n)}: ${inp('ainewaddr', 'https://models.example.com/v1', a.naddr)}${a.needKey ? ` Key again: ${inp('ainewkey', 'Key', a.nkey, 'password')}` : ''} ${btn('Save', 'aireplacego', `data-id="${id}"`, 'pri')}${cancelW('aireplacex')}`)
              : L(`New key for ${E(x.n)}: ${inp('ainewkey', 'Key', '', 'password')} ${btn('Save', 'aireplacego', `data-id="${id}"`, 'pri')}${cancelW('aireplacex')}`)
            : L(btn(x.repair === 'address' ? 'Replace the address' : 'Replace the key', 'aireplace', `data-id="${id}"`, 'pri'));
        const sg = canEdit && x.repair === 'signin' && a.sign && a.sign.id === id ? a.sign : null;
        const signLine = sg ? signFlow(sg) : '';
        const askLine = canEdit ? '' : L(a.may.unknown ? 'Could not check who can change the company key. Open this page again to try again.' : `Ask an owner or admin to change ${E(SPACE)}’s key.`);
        const ren = canEdit && a.ren === id ? L(`New name: ${inp('ainame', 'Account name', a.renVal)} ${btn('Save', 'airenamego', `data-id="${id}"`, 'pri')}${cancelW('airenamex')}`) : '';
        const acts = !canEdit ? '' : a.conf === id
          ? L(`${used} Remove it? Agents stop using it. ${btn('Remove', 'airmgo', `data-id="${id}"`)}${cancelW('aiconfx')}`)
          : a.ren === id ? '' : L(`${pw('Rename', 'airename', `data-id="${id}"`, 'q')} ${pw('Remove', 'airm', `data-id="${id}"`, 'q')}`);
        d = `<div class="vs-d" data-id="${id}">${repair}${signLine}${x.models.length ? L(`Models: ${joinAnd(x.models)}.`) : ''}${canEdit && a.may.ask && x.isKey ? keyShareHtml(x.shared, 'aishare', id, x.spaceKey) : ''}${L(`${E(x.kind)}, ${x.own === 'Yours' ? 'yours' : `${E(SPACE)}’s`}.${x.signed ? ` Signed in ${E(x.signed)}.` : ''}`)}${askLine}${ren}${acts}</div>`;
      }
      return row(id, i, d, open);
    }).join('');
    let flow = '';
    if (a.add && !SAMPLE) {
      // who a key is for is asked first: it changes what is offered
      flow = `<div class="vs-d">${keyWhoHtml(a.may, a.who, 'aiwho')}${whoUnsaid(a.may, a.who) ? '' : '<div data-signin></div>'}${L(pw('Cancel', 'aiaddx', '', 'q'))}</div>`;
    } else if (a.add) {
      const p = AIPROV.find((x: Dyn) => x.n === a.prov);
      const list = `<div class="vs-plist">${AIPROV.map((x: Dyn) => `<button class="vs-pi${a.prov === x.n ? ' on' : ''}" data-a="aiprov" data-v="${x.n}" aria-pressed="${a.prov === x.n}">${x.n}</button>`).join('')}</div>`;
      const step = p ? L(`${p.sign ? `${btn('Sign in', 'aisign', '', 'pri')} ${E(p.n === 'Google' ? 'with Google' : 'with ' + p.n)}, or paste a key: ` : (p.addr ? `Its address: ${inp('aiaddr', 'https://models.example.com/v1', a.addr)}${p.local ? ' ' : ' Its key: '}` : 'Paste a key: ')}${p.local ? '' : inp('aikey', 'Key', a.key, 'password')} ${btn('Add', 'aiaddgo', '', p.sign || p.local ? '' : 'pri')}`) : '';
      flow = `<div class="vs-d">${list}${step}${p && !p.addr ? keyWhoHtml(a.may, a.who, 'aiwho') : ''}${L(pw('Cancel', 'aiaddx', '', 'q'))}</div>`;
    }
    const allModels = [].concat(...a.order.map((id: Dyn) => A[id].models)).filter((m: Dyn, i: Dyn, arr: Dyn) => arr.indexOf(m) === i);
    const use = S.open.usage ? a.order.map((id: Dyn) => L(`${E(A[id].n)}: ${E(A[id].week)}.`)).join('') : '';
    const addSign = a.sign && !a.accts[a.sign.id] ? signFlow(a.sign) : '';
    const moreOpen = a.more ?? S.focus === 'policy';
    const first = a.order.length ? `<div class="sy-first"><p class="sy-reach" style="font-size:17px;max-width:none;margin:0">${E(headline(a, SAMPLE))}</p><span class="sy-ics"><button class="sy-grip" data-a="aitip" aria-label="What this page does" title="What this page does" aria-expanded="${!!a.tip}" style="cursor:pointer">${infoIcon}</button></span></div>${a.tip ? '<div class="sy-tip">An agent runs on the account of whoever asked. A goal runs on the account of the person who started it. When one is full, work continues on the next one, from the same point. Vyre works out whose key it is, or that it is a model on this computer.</div>' : ''}` : L(AIREAD || SAMPLE ? 'No AI accounts connected yet.' : 'AI accounts could not be loaded.');
    const full = a.order.length > 1 ? L('When one is full, work continues on the next.', 'g') : '';
    const usual = SAMPLE ? `${L(`Everyday work uses ${mword('m-day')}, hard thinking ${mword('m-hard')}, quick checks ${mword('m-quick')}.`)}${L(`A goal stops at its budget: ${pw(S.tg.budget ? 'on' : 'off', 'tg', 'data-k="budget"')}. Vyre tells you when a plan is nearly spent: ${pw(S.tg.tell ? 'on' : 'off', 'tg', 'data-k="tell"')}.`)}` : '';
    const settings = `${L(SAMPLE ? 'Gemini, xAI, OpenRouter and a local model are added with Paste a key.' : 'Gemini, xAI, OpenRouter and a local model are offered when you add an account.', 'g')}${a.models && !allModels.length ? L(pw('See your models', 'allacc')) : ''}${policyBlock()}${L(pw('All accounts', 'allacc'), 'g')}
    ${S.vals['lt-space'] ? L(`Long tasks stop and ask you ${mword('lt-space')}.`) : ''}${S.ckNote ? L(E(S.ckNote), 'g') : ''}${LONG_PROJECTS.map(([id, n]: Dyn) => L(`In ${E(n)} they ask ${mword('lt-p-' + id)}.`, 'g')).join('')}`;
    const adds = ADD.map(([k, ic, n]) => `<button class="sy-addrow" data-a="aiadd" data-v="${k}" aria-expanded="${!!a.add && a.pick === k}">${ic}<span class="sy-t"><b>${n}</b></span>${chev}</button>`).join('');
    return { state: '', body: `<div class="sy-page">${first}${a.note ? L(E(a.note), 'g') : ''}${a.models && allModels.length ? L(`You have ${joinAnd(allModels)}.`) : ''}${use}${addSign}<div class="sy-list" data-alist>${rows}</div>${full}${usual}
    <button class="sy-addrow" data-a="aimore" aria-expanded="${moreOpen}"><span class="sy-t"><b>${moreOpen ? 'Show less' : 'Show more'}</b><span>Gemini, xAI, OpenRouter, a local model</span></span>${chev}</button>${moreOpen ? `<div class="vs-sec">${settings}</div>` : ''}
    <div class="sy-glab"><span>Add an account</span></div><div class="sy-list sy-add">${adds}</div>${flow}</div>` };
  }
  return { pAI };
}
