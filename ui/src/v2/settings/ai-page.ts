// Settings, AI accounts: each account's row, and the repair, rename and removal offered when it is open.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { keyShareHtml, keyWhoHtml, whoUnsaid } from "../key-who.ts";

export function makeAiPage(c: Dyn) {
  const { GRIP, policyBlock, S, SAMPLE, L, SPACE, I, joinAnd, pw, btn, cancelW, inp, AIPROV, AIREAD, oldLine, AGENT_NAMES, CHAT_NAMES, LONG_PROJECTS, mword } = c;
  const agentName = (id: Dyn): string => {
    const n = AGENT_NAMES && typeof AGENT_NAMES[id] === "string" ? AGENT_NAMES[id] : "";
    return n || "an agent";
  };
  const chatName = (id: Dyn): string => (CHAT_NAMES && typeof CHAT_NAMES[id] === "string" ? CHAT_NAMES[id] : "");

  const signFlow = (sg: Dyn) => L(`${sg.err ? E(sg.err) : !sg.flow ? 'Starting the sign-in.' : `${sg.href ? `<a href="${E(sg.href)}" target="_blank" rel="noopener noreferrer">Open the sign-in</a>` : ''}${sg.flow.userCode ? ` Enter this code there: <b>${E(sg.flow.userCode)}</b>.` : ''}${sg.flow.needsCode ? ` ${inp('signcode', 'Paste the code', '', 'password')} ${btn('Continue', 'aisigncode', '', 'pri')}` : ' Waiting for you in the browser.'}`} ${pw('Cancel', 'aisignx', '', 'q')}`);

  function pAI() {
    const a = S.ai, A = a.accts;
    const rows = a.order.map((id: Dyn) => {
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
      return `<div class="vs-ar" data-id="${id}">${SAMPLE ? `<button class="vs-grip" data-a="aigrip" data-id="${id}" aria-label="Move ${E(x.n)}. Up and down arrows reorder." title="Drag to reorder">${GRIP}</button>` : '<span class="vs-grip" aria-hidden="true"></span>'}<button class="vs-arm" data-a="acc" data-id="${id}"><b>${E(x.n)}</b><span class="g">${E(x.kind)}</span><span class="g">${E(x.own)}</span><span class="g">${E(x.week)}</span></button></div>${d}`;
    }).join('');
    let flow = '';
    if (a.add && !SAMPLE) {
      // who a key is for is asked first: it changes what is offered
      flow = `<div class="vs-d">${keyWhoHtml(a.may, a.who, 'aiwho')}${whoUnsaid(a.may, a.who) ? '' : '<div data-signin></div>'}${L(pw('Cancel', 'aiaddx', '', 'q'))}</div>`;
    } else if (a.add) {
      const p = AIPROV.find((x: Dyn) => x.n === a.prov);
      const list = `<div class="vs-plist">${AIPROV.map((x: Dyn) => `<button class="vs-pi${a.prov === x.n ? ' on' : ''}" data-a="aiprov" data-v="${x.n}">${x.n}</button>`).join('')}</div>`;
      const step = p ? L(`${p.sign ? `${btn('Sign in', 'aisign', '', 'pri')} ${E(p.n === 'Google' ? 'with Google' : 'with ' + p.n)}, or paste a key: ` : (p.addr ? `Its address: ${inp('aiaddr', 'https://models.example.com/v1', a.addr)}${p.local ? ' ' : ' Its key: '}` : 'Paste a key: ')}${p.local ? '' : inp('aikey', 'Key', a.key, 'password')} ${btn('Add', 'aiaddgo', '', p.sign || p.local ? '' : 'pri')}`) : '';
      flow = `<div class="vs-d">${list}${step}${p && !p.addr ? keyWhoHtml(a.may, a.who, 'aiwho') : ''}${L(pw('Cancel', 'aiaddx', '', 'q'))}</div>`;
    }
    const allModels = [].concat(...a.order.map((id: Dyn) => A[id].models)).filter((m: Dyn, i: Dyn, arr: Dyn) => arr.indexOf(m) === i);
    const use = S.open.usage ? a.order.map((id: Dyn) => L(`${E(A[id].n)}: ${E(A[id].week)}.`)).join('') : '';
    const addSign = a.sign && !a.accts[a.sign.id] ? signFlow(a.sign) : '';
    return { state: '', body: `<div class="vs-sec">${a.note ? L(E(a.note), 'g') : ''}${a.models ? allModels.length ? L(`You have ${joinAnd(allModels)}.`) : oldLine('ai', 'See your models') : ''}${use}${SAMPLE || a.order.length ? '' : L(AIREAD ? 'No AI accounts connected yet.' : 'AI accounts could not be loaded.')}${addSign}<div class="vs-alist" data-alist>${rows}</div><button class="vs-ar add" data-a="aiadd">${I.plus}<b>Add an account</b></button>${flow}
    ${S.focus === 'policy' ? policyBlock() : ''}${L(pw('All accounts', 'allacc'), 'g')}
    ${SAMPLE ? L(`Everyday work uses ${mword('m-day')}, hard thinking ${mword('m-hard')}, quick checks ${mword('m-quick')}.`) : oldLine('models', 'Choose which models may be used', 'Choose which models may be used on a computer.')}
    ${SAMPLE ? L(`A goal stops at its budget: ${pw(S.tg.budget ? 'on' : 'off', 'tg', 'data-k="budget"')}. Vyre tells you when a plan is nearly spent: ${pw(S.tg.tell ? 'on' : 'off', 'tg', 'data-k="tell"')}.`) : ''}${S.vals['lt-space'] ? L(`Long tasks stop and ask you ${mword('lt-space')}.`) : ''}${S.ckNote ? L(E(S.ckNote), 'g') : ''}${LONG_PROJECTS.map(([id, n]: Dyn) => L(`In ${E(n)} they ask ${mword('lt-p-' + id)}.`, 'g')).join('')}${S.focus === 'policy' ? '' : policyBlock()}</div>` };
  }
  return { pAI };
}
