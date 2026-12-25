import { CastName, castName } from '../cast.ts';
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { ROLE_MEANS } from "./people-words.ts";
import { keyShareHtml, keyWhoHtml } from "../key-who.ts";
import type { Surface } from "../surface.ts";
void (null as unknown as Surface);

/** Part of settings.ts, moved out to keep each file under 400 lines. `c` carries what these functions use from the surface's closure. */
export function makePartsPages(c: Dyn) {
  const { AGENTS, AIREAD, SPACE, LICENSE, ME, MEID, TOOLS, clock, fmtAt, LONG_PROJECTS, AG, AGROLE, AIPROV, DEF, DIAL, I, INTEG, L, MCPS, MENUS, NAME, NT_RULES, ORDER, P, PART, PARTNAME, PEOPLE, POL, PROVIDERS, REPOS, RMDATA, ROLES, ROLEVAL, S, SAMPLE, SETUP_LINES, SIZES, VAULT_KEYS, btn, cancelW, face, inp, joinAnd, list, meter, mword, on, pw, setAwayFromSettings, svr, ticks, oldLine, lacks } = c;


const agentLines = (names: string[] | undefined) => (!names ? none('Agents could not be loaded.') : names.length ? names.map((n) => L(`${E(n)}.`)).join('') : none('No agents yet.'));

/** A page or block of a real Space with nothing to show: plain lines, the first as text and the rest quiet. */
const none = (...lines: string[]) => lines.map((t, i) => L(t, i ? 'g' : '')).join('');
const only = (html: string) => ({ state: '', body: `<div class="vs-sec">${html}</div>` });

function pServers() {
  if (!SAMPLE) return only(oldLine('computers', 'Add a computer') || none('An owner or admin looks after the computers here.'));
  const sv = svr();
  const lines = sv.map((s: Dyn) => {
    const open = !!S.open[s.id], isMain = s.id === S.mainId, asleep = s.awake === false;
    const what = isMain ? ` is the main computer, always on: ${s.spec}, ${s.use}% in use.` : ` helps when it is awake: ${s.spec}.${asleep ? ' Asleep now.' : ` ${s.use}% in use.`}`;
    let d = '';
    if (open) {
      const act = S.conf === 'rm-' + s.id && isMain ? `<span class="vs-g">To remove it, make another server the main computer first.</span>${cancelW('noconf')}` : S.conf === 'rm-' + s.id ? `${castName("mira")} moves its work first. ${pw('Remove', 'rmgo', `data-id="${s.id}"`)}${cancelW('noconf')}`
        : `${isMain ? '' : pw('Make this the main computer', 'mkmain', `data-id="${s.id}"`)}${S.conf ? '' : ` ${pw('Remove', 'rm', `data-id="${s.id}"`, 'q')}`}`;
      d = `<div class="vs-d">${ticks()}${L(s.runs.length ? `${joinAnd(s.runs)} run${s.runs.length > 1 ? '' : 's'} here.` : 'Nothing runs here right now. It takes work when it is awake.')}${L(act)}</div>`;
    }
    return L(`${pw(E(s.n), 'srv', `data-id="${s.id}"`, open ? 'on' : '')}${what}`) + d;
  }).join('');
  let add = '';
  if (S.setup) add = setupBlock();
  else if (S.addS === null) add = L(pw('Add a server', 'addS'), 'g');
  else add = `<div class="vs-d">${addBody()}</div>`;
  return { state: '', body: `<div class="vs-sec">${lines}${add}</div>` };
}

function addBody() {
  const k = S.addS;
  if (k === true) return `${L(`${pw('A computer you own', 'addpick', 'data-id="own"')}: paste one line in its Terminal.`)}${L(`${pw('A cloud server', 'addpick', 'data-id="cloud"')}: Vyre rents one, you pick the size.`)}${L(`${pw('A server you already rent', 'addpick', 'data-id="rent"')}: give its address and a key.`)}${L(pw('Cancel', 'addx', '', 'q'))}`;
  if (k === 'own') {
    const cmd = 'curl -s vyre.example/join/•••• | sh';
    const wait = S.own.joined ? L(`Office Mac Studio wants to join: 12 cores, 64 GB. ${btn('Approve', 'approve', '', 'pri')}`) : L('<i class="vg-spin"></i> Waiting for it to appear', 'g vs-wait');
    return `${L('Paste this in its Terminal.')}<div class="vg-cmd"><code>${cmd}</code>${pw(S.copied === 'cmd' ? 'Copied' : 'Copy', 'copy', `data-k="cmd" data-secret="join-line"`)}</div>${wait}${L(pw('Cancel', 'addx', '', 'q'))}`;
  }
  if (k === 'cloud') {
    const c = S.cloud;
    const sizes = SIZES.map(([id, n, spec, price]: Dyn) => `<p class="vs-l vs-size${c.size === id ? ' on' : ''}"><button class="vs-pick" data-a="size" data-id="${id}"><span class="vg-size" aria-hidden="true">${[0, 1, 2].map((i: Dyn) => `<i class="${i <= (id === 's' ? 0 : id === 'm' ? 1 : 2) ? 'k' : ''}"></i>`).join('')}</span><span><span class="vs-w${c.size === id ? ' on' : ''}">${n}</span>: ${spec}, ${price} a month.</span></button></p>`).join('');
    return `${L(`Provider: ${mword('prov', { items: PROVIDERS, cur: c.prov, act: 'pickprov' })}.`)}${sizes}${L(`${btn('Create it', 'createcloud', '', 'pri')}${cancelW('addx')}`)}`;
  }
  if (k === 'rent') return `${L(`Its address: ${inp('rentaddr', 'server.example.com', S.rent.addr)}`)}${L(`Its key: ${mword('rentkey', { items: VAULT_KEYS, cur: S.rent.key, act: 'pickrentkey', label: S.rent.key + ' from the Vault' })}.`)}${L('Vyre signs in, installs itself and tells you when it is ready.', 'g')}${L(`${btn('Add it', 'addrent', '', 'pri')}${cancelW('addx')}`)}`;
  return '';
}

function setupBlock() {
  const s = S.setup, st = s.stage, done = st >= SETUP_LINES.length;
  const lines = SETUP_LINES.map((t: Dyn, i: Dyn) => `<p class="vs-l vs-step ${st > i ? 'done' : st === i ? 'on' : ''}"><i class="mk">${st > i ? I.check : ''}</i>${t}</p>`).join('');
  return `<div class="vs-d"><p class="vs-l">${face('mira', 22, done ? 'idle' : 'working')} ${done ? `${E(s.name)} is ready. ${CastName("mira")} moved work onto it.` : `${castName("mira")} is setting up ${E(s.name)}. You can leave this page.`}</p>${lines}${done ? L(pw('Show it in Servers', 'setupdone')) : ''}</div>`;
}

function exportBlock() {
  const x = S.x, who = S.vals['ex-who'], one = !String(who).startsWith('everything'), size = one ? '1.1 GB' : '14.2 GB';
  let h = L(`You can export ${mword('ex-who')}.${x.ex ? '' : ` ${pw('Review', 'x-exrev')}`}`);
  if (x.ex === 'review') h += `<div class="vs-d">${L(`Review: one file of ${size} with ${one ? 'their chats, files and tables' : 'chats, files, tables and history for everyone'}. It is made on the Mac mini, and ${castName("jordan")} gets a link by email when it is ready. Nothing leaves ${E(SPACE)} until the link is opened.`, 'g')}${L(`${btn('Export', 'x-exgo', '', 'pri')} ${pw('Cancel', 'x-exx', '', 'q')}`)}</div>`;
  if (x.ex === 'done') h += L(`Export started: ${size}. ${CastName("mira")} is making the file.${undoW('ex', 'x-exundo')}`);
  return h;
}

function pStorage() {
  if (!SAMPLE) return only(oldLine('backups', 'Open backups', 'Change backups on a computer.') + oldLine('export', 'Export this workspace', 'Export this workspace on a computer.') || none('An owner or admin looks after storage and backups.'));
  const bk = S.vals['k-back'];
  const lines = [
    L(`Studio Mac mini disk: 14.2 GB used by Vyre, 96 GB free. At this pace there is room for about 6 years.`) + `<div class="vs-mt">${meter(13)}</div>`,
    L(`Files are kept on ${mword('k-files')}.`), L(`Backups go to ${mword('k-back')} every night, 14 kept.`), L(`Packed history is kept on ${mword('k-pack')}.`),
    L(`Google Drive and OneDrive are mounted as ${pw('drives', 'mounts')}.`),
  ];
  if (S.usedBucket) lines.splice(1, 0, L(`${E(S.bucket.name)} is your bucket: tested and ready to use.`));
  let add = '';
  if (S.addT === null) add = L(pw('Add storage', 'addT'), 'g');
  else add = `<div class="vs-d">${addTBody()}</div>`;
  return { state: '', body: `<div class="vs-sec">${ordered({ main: lines.join('') + add, export: `<p class="vs-sub">Export</p>` + exportBlock() }, ['main', 'export'])}</div>` };
}

function addTBody() {
  const k = S.addT;
  if (k === true) return `${L(`${pw('A drive on this computer', 'addTpick', 'data-id="drive"')}: an external or second disk.`)}${L(`${pw('A network folder', 'addTpick', 'data-id="folder"')}: on a NAS or another computer.`)}${L(`${pw('A bucket', 'addTpick', 'data-id="bucket"')}: S3, Backblaze or R2.`)}${L(`${pw('Google Drive or OneDrive', 'addTpick', 'data-id="mount"')}: mounted as a drive.`)}${L(pw('Cancel', 'addTx', '', 'q'))}`;
  if (S.storeDone) return `${L(`${I.check.replace('class="ic"', 'class="ic vs-ck"')} ${E(S.storeDone)}`)}${L(k === 'bucket' ? pw('Move Backups to it', 'storedone') : pw('Done', 'storedone'))}`;
  if (k === 'bucket') return `${L(`Its name: ${inp('bname', 'northwind-backups', S.bucket.name)}`)}${L(`Its key: ${mword('bkey', { items: VAULT_KEYS, cur: S.bucket.key, act: 'pickbkey', label: S.bucket.key + ' from the Vault' })}.`)}${L(`${btn('Add', 'addbucket', '', 'pri')}${cancelW('addTx')}`)}`;
  if (k === 'drive') return `${L('Samsung T7, 1 TB, is plugged in to the Mac mini. Vyre adds a folder named Vyre and formats nothing.')}${L(`${btn('Add it', 'addother', 'data-msg="Added Samsung T7. Vyre wrote one small file to test it."', 'pri')}${cancelW('addTx')}`)}`;
  if (k === 'folder') return `${L(`Its address: ${inp('netf', 'smb://nas.local/northwind', S.netf)}`)}${L(`${btn('Add', 'addother', 'data-msg="Added the network folder. Vyre wrote one small file to test it."', 'pri')}${cancelW('addTx')}`)}`;
  return `${L(`${pw('Google Drive', 'addother', 'data-msg="Google Drive is mounted. It shows under Mounted drives."')}: sign in with Google.`)}${L(`${pw('OneDrive', 'addother', 'data-msg="OneDrive is mounted. It shows under Mounted drives."')}: sign in with Microsoft.`)}${L(pw('Cancel', 'addTx', '', 'q'))}`;
}

const INTLINE: Record<string, Dyn> = {
  send: (p: Dyn) => `Email goes out through ${p}.`, email: (p: Dyn) => `Your email is read through ${p}: ${castName("jordan")} and ${castName("priya")} are signed in, and each grants their own.`,
  phone: (p: Dyn) => `Phone and text run on ${p}, one number.`, voice: (p: Dyn) => `Voice is ${p}.`, pay: (p: Dyn, x: Dyn) => `Payments go through ${p}${x.warn && !S.renewed ? `: its key ${pw('expires in 6 days', 'int', 'data-id="pay"', 'am')}` : ''}.`,
  cal: (p: Dyn) => `Calendars come from ${p}, three of them.`, web: (p: Dyn) => `Web search is ${p}.`, login: (p: Dyn) => `Members sign in with ${p}.`,
};

const FIRST: Record<string, Dyn> = { jordan: `${CastName("jordan")}`, priya: `${CastName("priya")}`, sam: 'Sam' };

const undoW = (key: Dyn, act: Dyn, attrs = '') => S.x.exp[key] ? '' : ` ${pw('Undo', act, attrs, 'q')} for 30 seconds.`;

const ordered = (parts: Dyn, order: Dyn) => { const f = S.focus; const o = f && parts[f] ? [f].concat(order.filter((k: Dyn) => k !== f)) : order; return o.map((k: Dyn) => parts[k]).join(''); };

/** The owner's setup grant for an outside agent: who gave it and when it ends. Only its giver gets Renew, or Give again once it has ended. */
function setupLine(t: Dyn) {
  if (!t || (t.setupBy === undefined && t.setupExpiresAt === undefined && !t.setupEnded)) return '';
  const mine = t.setupBy === MEID || t.setupBy === ME;
  if (t.setupEnded) return L(`Setup access ended.${mine ? ` ${pw('Give again', 'x-setupagain', `data-id="${E(t.id)}"`, 'q')}` : ''}`, 'g');
  return L(`Setup access from ${E(t.setupBy)}, ends ${E(fmtAt(t.setupExpiresAt))}. Until then it may invite people and share without asking.${mine ? ` ${pw('Renew', 'x-setuprenew', `data-id="${E(t.id)}"`, 'q')}` : ''}`, 'g');
}
function toolsBlock() {
  const x = S.x, conn = TOOLS.filter((t: Dyn) => !x.gone[t.id]).map((t: Dyn) => [t.id, t.name, t.on, t.last, t]);
  let h = L(`Other AI tools can use ${E(SPACE)}. ${conn.length ? `${joinAnd(conn.map((c: Dyn) => `${pw(c[1], 'x-tool', `data-id="${c[0]}"`, x.toolSel === c[0] ? 'on' : '')}${c[2] ? ` on ${c[2]}` : ''}`))} ${conn.length > 1 ? 'are' : 'is'} connected, each as the person who allowed it.` : 'None is connected yet.'}`);
  if (x.toolSel) { const c = conn.find((q: Dyn) => q[0] === x.toolSel); if (c && !SAMPLE) h += `<div class="vs-d">${L(`Last used ${c[3]}.`, 'g')}${setupLine(c[4])}</div>`; else if (c) h += `<div class="vs-d">${L(`${c[1]} may reach ${mword('tm-' + c[0])}. Last used ${c[3]}.`, 'g')}${setupLine(c[4])}${L(pw('Disconnect it', 'x-toolgone', `data-id="${c[0]}"`, 'q'))}</div>`; }
  if (!SAMPLE) return h + oldLine('ai-tools', 'Connect another tool');
  h += L(`To connect another, point it at <code class="vs-code">mcp.northwind.example</code> ${pw(S.copied === 'mcp' ? 'Copied' : 'Copy', 'copy', 'data-k="mcp" data-secret="mcp-address"')}.`, 'g');
  if (x.pend === 'ask') h += L(`${pw('Cursor on Sam’s laptop', 'x-toolrev', '', 'am')} wants to connect. Its match code is 4F 92.`);
  else if (x.pend === 'review') h += `<div class="vs-d">${L('Cursor on Sam’s laptop wants to connect. Its match code is 4F 92.')}${L('It would read the tables and files Sam may reach, and run loops as Sam. Nothing else, and Sam can disconnect it any time.', 'g')}${L(`${btn('Allow', 'x-toolallow', '', 'pri')} ${pw('Not now', 'x-toolno', '', 'q')}`)}</div>`;
  else if (x.pend === 'allowed') h += L(`Cursor on Sam’s laptop is connected, as Sam.${undoW('tool', 'x-toolundo')}`);
  else h += L('Not now. Cursor on Sam’s laptop can ask again.', 'g');
  return h;
}

function githubBlock() {
  if (!SAMPLE) return none('No code repositories connected yet.');
  const x = S.x, n = REPOS.reduce((a: Dyn, r: Dyn) => a + r[2].length, 0);
  let h = L(`Code lives on ${pw('GitHub', 'x-gh', '', x.ghOpen ? 'on' : '')}, connected once for every model: ${REPOS.length} repos, ${n} open pull requests.`);
  if (x.ghOpen) h += `<div class="vs-d">${REPOS.map(([id, name, prs]: Dyn) => L(`${name}: ${prs.length} open pull request${prs.length > 1 ? 's' : ''}.`, 'g') + prs.map(([no, t, who, age]: Dyn) => L(`${pw(`#${no} ${t}`, 'x-pr', `data-id="pr-${no}"`)} <span class="vs-g">${who}, ${age}</span>`)).join('')).join('')}${L(pw('Disconnect GitHub', 'x-ghx', '', 'q'))}</div>`;
  return h;
}

function keysBlock() {
  if (!SAMPLE) return oldLine('keys', 'Manage keys', 'Manage keys on a computer.');
  const x = S.x, ks = x.keys.filter((k: Dyn) => !x.keyGone[k.id]);
  let h = L(`Scripts and other tools can call ${E(SPACE)} with ${pw(`${ks.length} key${ks.length === 1 ? '' : 's'}`, 'x-keys', '', x.keysOpen ? 'on' : '')}.`);
  if (x.keysOpen) {
    h += `<div class="vs-d">${ks.map((k: Dyn) => L(x.keyRev === k.id ? `${k.n} stops working at once. ${pw('Revoke it', 'x-keyrevgo', `data-id="${k.id}"`)} ${pw('Cancel', 'x-keyrevx', '', 'q')}` : `${k.n} may ${k.may}. <span class="vs-g">Made ${k.made}, used ${k.used}.</span> ${pw('Revoke', 'x-keyrev', `data-id="${k.id}"`, 'q')}`)).join('')}`;
    h += Object.keys(x.keyGone).filter((id: Dyn) => x.keyGone[id]).map((id: Dyn) => L(`${x.keys.find((k: Dyn) => k.id === id).n} is revoked.${undoW('key' + id, 'x-keyundo', `data-id="${id}"`)}`, 'g')).join('');
    if (x.keyNew) h += `${L(`Your key is ready. ${pw(S.copied === 'newkey' ? 'Copied' : 'Copy', 'copy', 'data-k="newkey" data-secret="key" data-sid="' + E(x.keyNew) + '"')}`)}${L('It is copied, never shown. Keep it where only the script can read it.', 'g')}${L(pw('Done', 'x-keydone', '', 'q'))}`;
    else if (x.keyForm) h += `${L(`Name it: ${inp('keyname', 'Nightly report', x.keyName)}`)}${L(`It may ${mword('k-may')}.`)}${L(`${btn('Make the key', 'x-keymake', '', 'pri')} ${pw('Cancel', 'x-keyformx', '', 'q')}`)}`;
    else h += L(pw('Make a key', 'x-keynew'), 'g');
    h += '</div>';
  }
  return h;
}

function pIntegrations() {
  const fx = ['tools', 'github', 'keys'].includes(S.focus), anyOpen = INTEG.some((x: Dyn) => S.open[x.id]), showAll = !fx && (S.intAll || (!anyOpen && !S.integAdd));
  if (!SAMPLE) { const svc = lacks('services') ? oldLine('email', 'Set up email and texts') : oldLine('services', 'Connect a service', 'Connect a service on a computer.'); return only(ordered({ svc, tools: toolsBlock(), github: githubBlock(), keys: keysBlock() }, fx ? ['tools', 'github', 'keys', 'svc'] : ['svc', 'tools', 'github', 'keys'])); }
  const lines = INTEG.filter((x: Dyn) => showAll || S.open[x.id]).map((x: Dyn) => {
    const open = !!S.open[x.id], off = S.integRem[x.id], who = S.vals['alt-' + x.id] || x.who;
    const word = pw(E(who), 'int', `data-id="${x.id}"`, `${open ? 'on' : ''}${x.warn && !S.renewed ? ' am' : ''}`);
    if (off) return L(`${x.job} is disconnected.`, 'g');
    let d = '';
    if (open) {
      const act = S.conf === 'dc-' + x.id ? `Agents lose this ability. ${pw('Disconnect', 'dcgo', `data-id="${x.id}"`)}${cancelW('noconf')}` : `${x.renew && !S.renewed ? `${btn('Renew', 'renew', '', 'pri')} ` : ''}${mword('alt-' + x.id, { cur: who, label: 'Change provider' })} ${pw('Disconnect', 'dc', `data-id="${x.id}"`, 'q')}`;
      d = `<div class="vs-d">${L(`Who may use it: ${E(x.may)}. Last used ${E(x.used)}.`, 'g')}${L(act)}</div>`;
    }
    return L(INTLINE[x.id](word, x)) + d;
  });
  if (!showAll) lines.push(L(pw(`All ${INTEG.length} services`, 'intall'), 'g'));
  if (S.integDone) lines.push(L(`${E(S.integDone.job)} is ${E(S.integDone.who)}, connected just now.`));
  const mcp = S.mcp ? ` ${MCPS.map(([n, c]: Dyn) => `${n}, ${c} tools`).join('; ')}.` : '';
  const more = L(`Your agents learned ${pw('8 apps', 'apps')}. They also use ${pw('3 MCP servers', 'mcp', '', S.mcp ? 'on' : '')}.${mcp}`, 'g');
  let add;
  if (!S.integAdd) add = L(pw('Connect a service', 'integadd'), 'g');
  else {
    const q = S.integQ.trim();
    const hint = !q ? 'Vyre finds it, asks for what it needs, and tests it.' : /^sk-|^[a-z0-9_-]{24,}$/i.test(q) ? 'This looks like a key. Vyre will work out whose it is and what it is for.' : `Vyre will look for ${E(q)} and connect it.`;
    add = `<div class="vs-d">${L(`Name it, or paste a key or an address: ${inp('integq', 'Linear, or sk-...', S.integQ)}`)}<span data-hint style="display:none"></span>${L(`${btn('Connect', 'integGo', '', 'pri')}${cancelW('integx')}`)}</div>`;
  }
  const blocks = ordered({ svc: lines.join('') + more + add, tools: toolsBlock(), github: githubBlock(), keys: keysBlock() }, fx ? ['tools', 'github', 'keys', 'svc'] : ['svc', 'tools', 'github', 'keys']);
  return { warn: !S.renewed, state: '', body: `<div class="vs-sec">${blocks}</div>` };
}

function policyBlock() {
  if (!SAMPLE) { const see = oldLine('ai-see', 'Choose what each AI may see'); return see && `<p class="vs-sub">What each AI may see</p>${see}`; }
  const ch = POL.filter((k: Dyn) => S.vals[k] !== DEF[k]).length;
  return `<p class="vs-sub">What each AI may see</p>${L(`Anthropic may see ${mword('po-ant')}.`)}${L(`OpenAI may see ${mword('po-oai')}.`)}${L(`Agents may use ${mword('po-models')}, and may ${mword('po-net')}.`)}${L(`Chats may ${mword('po-mem')}.`)}${ch ? L(`You changed ${ch} rule${ch > 1 ? 's' : ''}. They apply from the next message; work already running keeps what it was told. ${pw('Undo', 'x-polundo', '', 'q')}`, 'g') : ''}`;
}

const GRIP = P('<path d="M3 5.5h10M3 10.5h10"/>', 1.6);

function addAcct(prov: Dyn) {
  const a = S.ai, p = AIPROV.find((x: Dyn) => x.n === prov); if (!p) return;
  const id = 'n' + (Object.keys(a.accts).length + 1), signed = !a.key.trim();
  const base = p.addr ? 'Custom endpoint' : p.n + (p.sign && signed ? ' account' : ' key'), dup = Object.keys(a.accts).filter((k: Dyn) => a.accts[k].n.startsWith(base)).length;
  a.accts[id] = { n: dup ? `${base} ${dup + 1}` : base, kind: p.addr ? 'Compatible endpoint' : p.n + (p.sign && signed ? ' subscription' : ' key'), own: 'Yours', week: '0% this week', signed: 'today', models: p.models };
  a.order.push(id); a.note = `Added ${a.accts[id].n}. Models: ${joinAnd(p.models)}.`; a.add = false; a.prov = null; a.key = ''; a.addr = '';
}

function moveFirst(id: Dyn) { const o = S.ai.order; const i = o.indexOf(id); if (i > 0) { o.splice(i, 1); o.unshift(id); } }

function ntPanel() {
  const nt = S.nt;
  if (!SAMPLE) return `<div class="vs-sec">${L(`Now: ${pw(nt.away ? 'Away since ' + nt.since : 'Here', 'naway')}.`)}${oldLine('notifications', 'Set schedules and urgent rules')}</div>`;
  const sw = (on: Dyn, i: Dyn) => `<button class="vs-sw${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${E(NT_RULES[i])}" data-a="ntg" data-i="${i}"><i></i></button>`;
  const rows = NT_RULES.map((t: Dyn, i: Dyn) => `<div class="vs-sr"><span>${t}</span>${sw(nt.on[i], i)}</div>` + (i === 4 ? nt.custom.map((c: Dyn, k: Dyn) => `<div class="vs-sr sub"><span>${E(c)}</span>${pw('Remove', 'ntrm', `data-i="${k}"`, 'q')}</div>`).join('') : '')).join('');
  return `<div class="vs-sec">${L(`Now: ${pw(nt.away ? 'Away since ' + nt.since : 'Here', 'naway')}. Away on a schedule: ${mword('nt-sched', { label: ({ none: 'never', nights: '22:00 to 07:00', 'nights and weekends': '22:00 to 07:00 and weekends', custom: 'custom hours' } as Dyn)[S.vals['nt-sched']] })}.`)}<p class="vs-sub">Urgent means</p><div class="vs-srl">${rows}</div>${nt.hint ? L('Say it, like: anything from Tidewater is urgent.', 'g') : ''}</div>`;
}

function pAI() {
  const a = S.ai, A = a.accts;
  const rows = a.order.map((id: Dyn) => {
    const x = A[id], open = !!S.open['acc-' + id];
    const d = open ? `<div class="vs-d">${x.models.length ? L(`Models: ${joinAnd(x.models)}.`) : ''}${a.may.ask && x.isKey ? keyShareHtml(x.shared, 'aishare', id, x.spaceKey) : ''}${L(`${E(x.kind)}, ${x.own === 'Yours' ? 'yours' : `${E(SPACE)}’s`}.${x.signed ? ` Signed in ${E(x.signed)}.` : ''}`)}${a.conf === id ? L(`Agents stop using it. ${pw('Remove', 'airmgo', `data-id="${id}"`)}${cancelW('aiconfx')}`) : L(pw('Remove', 'airm', `data-id="${id}"`, 'q'))}</div>` : '';
    return `<div class="vs-ar" data-id="${id}">${SAMPLE ? `<button class="vs-grip" data-a="aigrip" data-id="${id}" aria-label="Move ${E(x.n)}. Up and down arrows reorder." title="Drag to reorder">${GRIP}</button>` : '<span class="vs-grip" aria-hidden="true"></span>'}<button class="vs-arm" data-a="acc" data-id="${id}"><b>${E(x.n)}</b><span class="g">${E(x.kind)}</span><span class="g">${E(x.own)}</span><span class="g">${E(x.week)}</span></button></div>${d}`;
  }).join('');
  let flow = '';
  if (a.add) {
    const p = AIPROV.find((x: Dyn) => x.n === a.prov);
    const list = `<div class="vs-plist">${AIPROV.map((x: Dyn) => `<button class="vs-pi${a.prov === x.n ? ' on' : ''}" data-a="aiprov" data-v="${x.n}">${x.n}</button>`).join('')}</div>`;
    const step = p ? L(`${p.sign ? `${btn('Sign in', 'aisign', '', 'pri')} ${E(p.n === 'Google' ? 'with Google' : 'with ' + p.n)}, or paste a key: ` : (p.addr ? `Its address: ${inp('aiaddr', 'https://models.example.com/v1', a.addr)} Its key: ` : 'Paste a key: ')}${inp('aikey', 'Key', a.key, 'password')} ${btn('Add', 'aiaddgo', '', p.sign ? '' : 'pri')}`) : '';
    flow = `<div class="vs-d">${list}${step}${p && !p.addr ? keyWhoHtml(a.may, a.who, 'aiwho') : ''}${L(pw('Cancel', 'aiaddx', '', 'q'))}</div>`;
  }
  const allModels = [].concat(...a.order.map((id: Dyn) => A[id].models)).filter((m: Dyn, i: Dyn, arr: Dyn) => arr.indexOf(m) === i);
  const use = S.open.usage ? a.order.map((id: Dyn) => L(`${E(A[id].n)}: ${E(A[id].week)}.`)).join('') : '';
  return { state: '', body: `<div class="vs-sec">${a.note ? L(E(a.note), 'g') : ''}${a.models ? allModels.length ? L(`You have ${joinAnd(allModels)}.`) : oldLine('ai', 'See your models') : ''}${use}${SAMPLE || a.order.length ? '' : L(AIREAD ? 'No AI accounts connected yet.' : 'AI accounts could not be loaded.')}<div class="vs-alist" data-alist>${rows}</div><button class="vs-ar add" data-a="aiadd">${I.plus}<b>Add an account</b></button>${flow}
    ${S.focus === 'policy' ? policyBlock() : ''}${L(pw('All accounts', 'allacc'), 'g')}
    ${SAMPLE ? L(`Everyday work uses ${mword('m-day')}, hard thinking ${mword('m-hard')}, quick checks ${mword('m-quick')}.`) : oldLine('models', 'Choose which models may be used', 'Choose which models may be used on a computer.')}
    ${SAMPLE ? L(`A goal stops at its budget: ${pw(S.tg.budget ? 'on' : 'off', 'tg', 'data-k="budget"')}. Vyre tells you at 85% of a plan: ${pw(S.tg.tell ? 'on' : 'off', 'tg', 'data-k="tell"')}.`) : ''}${S.vals['lt-space'] ? L(`Long tasks stop and ask you ${mword('lt-space')}.`) : ''}${S.ckNote ? L(E(S.ckNote), 'g') : ''}${LONG_PROJECTS.map(([id, n]: Dyn) => L(`In ${E(n)} they ask ${mword('lt-p-' + id)}.`, 'g')).join('')}${S.focus === 'policy' ? '' : policyBlock()}</div>` };
}

function rmBlock(id: Dyn) {
  const x = S.x, d = (RMDATA as Dyn)[id], key = (k: Dyn) => `rm-${k}-${id}`, cur2 = (k: Dyn, def: Dyn) => S.vals[key(k)] || def, w2 = (k: Dyn, def: Dyn) => mword(key(k), { items: d.to, cur: cur2(k, def) });
  const lp = id === 'sam' ? `${CastName("priya")} Nair` : 'you';
  const mw = (k: Dyn, def: Dyn) => { MENUS[key(k)] = d.to; return w2(k, def); };
  return `<div class="vs-d">${L(`Removing ${d.n} hands ${d.p} projects to ${mw('p', 'you')}, ${d.l} loops to ${mw('l', lp)} and ${d.k} key${d.k > 1 ? 's' : ''} to ${mw('k', 'you')}. Their chats stay readable by you for 30 days.`)}${L(`${btn(`Remove ${FIRST[id]}`, 'x-rmgo', `data-id="${id}"`, 'pri')} ${pw('Cancel', 'x-rmx', '', 'q')}`)}</div>`;
}

const titled = (title: string, body: string) => (body ? `<p class="vs-sub">${title}</p>${body}` : '');
function teamsBlock() {
  if (!SAMPLE) return oldLine('teams', 'Manage teams') || (lacks('teams') ? '' : none('An owner or admin makes teams.'));
  const x = S.x, ts = x.teams;
  let h = L(`Share to a team by naming it: ${joinAnd(ts.map((t: Dyn) => pw(t.n, 'x-team', `data-id="${t.id}"`, x.teamOpen === t.id ? 'on' : '')))}. ${pw('Make a team', 'x-teamnew', '', 'q')}`);
  const t = ts.find((q: Dyn) => q.id === x.teamOpen);
  if (t) {
    const inn = PEOPLE.filter((p: Dyn) => t.m.includes(p[0])), out = PEOPLE.filter((p: Dyn) => !t.m.includes(p[0]));
    const wd = (p: Dyn, on: Dyn) => pw(FIRST[p[0]], 'x-tm', `data-t="${t.id}" data-p="${p[0]}"`, on ? '' : 'q');
    h += `<div class="vs-d">${L(`In ${t.n}: ${inn.length ? joinAnd(inn.map((p: Dyn) => wd(p, true))) : 'nobody'}. Not in it: ${out.length ? joinAnd(out.map((p: Dyn) => wd(p, false))) : 'nobody'}.`)}${L(`Share something with ${t.n} and ${inn.length} ${inn.length === 1 ? 'person reaches' : 'people reach'} it. Press a name to move them.`, 'g')}</div>`;
  }
  if (x.teamForm) h += `<div class="vs-d">${L(`Name it: ${inp('teamname', 'Finance', x.teamName)} ${btn('Make it', 'x-teammake', '', 'pri')} ${pw('Cancel', 'x-teamformx', '', 'q')}`)}</div>`;
  return h;
}

function pMembers() {
  const x = S.x;
  const roles = L(`Roles are ${joinAnd(ROLES.map(([r]: Dyn) => r))}.`, 'g');
  if (!SAMPLE) {
    const means = ROLES.map(([r]: Dyn) => L(`${E(r)}: ${E(ROLE_MEANS[r] ?? 'A role your company made.')}`, 'g')).join('');
    return only(`${c.people.html()}${titled('Teams', teamsBlock())}<p class="vs-sub">Roles</p>${means || roles}<p class="vs-sub">Agents</p>${agentLines(AGENTS)}`);
  }
  const ppl = PEOPLE.map(([id, n, em, role]: Dyn) => {
    if (x.rmDone[id]) return L(`${n} is removed. Their work went to ${id === 'sam' ? `you and ${castName("priya")}` : 'you'}.${undoW('rm' + id, 'x-rmundo', `data-id="${id}"`)}`, 'g');
    const base = id === 'jordan' ? L(`${n} owns it. <span class="vs-g">${em}</span>`) : L(`${n} is ${/^[AEIOU]/.test(S.roles[ROLEVAL(id)] || role) ? 'an' : 'a'} ${mword(ROLEVAL(id), { def: role })}. <span class="vs-g">${em}</span> ${x.rm && x.rm.id === id ? '' : pw('Remove', 'x-rm', `data-id="${id}"`, 'q')}`);
    return base + (x.rm && x.rm.id === id ? rmBlock(id) : '');
  }).join('');
  const inv = S.inv ? `<div class="vs-d">${L(`Their email: ${inp('inv', 'name@company.com', '')} ${btn('Send invite', 'sendinv', '', 'pri')}`)}${L(`Or share a link that works for 7 days: ${pw(S.copied === 'invl' ? 'Copied' : 'Copy the link', 'copy', 'data-k="invl" data-secret="invite-link"')}.`, 'g')}</div>` : '';
  const ag = ['mira', 'sage', 'otto', 'rook'].map((k: Dyn) => L(`${face(k, 22)} ${pw(AG[k], 'agent', `data-id="${k}"`)} ${AGROLE[k].charAt(0).toLowerCase() + AGROLE[k].slice(1)}.`)).join('');
  const parts: Record<string, Dyn> = { people: ppl + L(`Invite someone by ${pw('email or link', 'inv')}.`, 'g') + inv, teams: `<p class="vs-sub">Teams</p>` + teamsBlock(), roles: `<p class="vs-sub">Roles</p>${roles}`, agents: `<p class="vs-sub">Agents</p>${ag}` };
  const f = S.focus === 'remove' ? 'people' : S.focus === 'teams' ? 'teams' : null;
  const order = f === 'teams' ? ['teams', 'people', 'roles', 'agents'] : ['people', 'teams', 'roles', 'agents'];
  return { state: '', body: `<div class="vs-sec">${order.map((k: Dyn) => parts[k]).join('')}</div>` };
}

function pPerms() {
  const money = `<p class="vs-sub">Money</p>${L('Raising how much one run may spend always asks you.', 'g')}`;
  if (!SAMPLE) { const rules = oldLine('approvals', 'Open approval rules'); return only(`${rules && `<p class="vs-sub">What agents ask first</p>${rules}`}<p class="vs-sub">Always allowed</p>${none('No always allowed actions to show yet.')}${money}`); }
  const dial = DIAL.map(([id, t, d]: Dyn) => `<p class="vs-l vs-dialrow"><button class="vs-pick" data-a="dial" data-id="${id}"><span><span class="vs-w${S.dial === id ? ' on' : ''}">${t}</span>: ${d.charAt(0).toLowerCase() + d.slice(1)}</span><span class="vg-dial" aria-hidden="true">${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i: Dyn) => `<i class="${(id === 'step' || (id === 'mile' && [2, 5, 8].includes(i)) || (id === 'stuck' && i === 5)) ? 'k' + (id === 'stuck' ? ' am' : '') : ''}"></i>`).join('')}</span></button></p>`).join('');
  const allowed = S.allowed.map((t: Dyn, i: Dyn) => L(`${E(t)}. ${pw('Remove', 'unallow', `data-i="${i}"`, 'q')}`)).join('');
  return { state: '', body: `<div class="vs-sec"><p class="vs-sub">How often agents check in</p>${dial}<p class="vs-sub">Always allowed</p>${allowed || L('Nothing. Agents ask about everything.', 'g')}${money}</div>` };
}

/** The Vyre license (license.status): its state in words, who it is for, what the Space sends, and a field for a new code. The code is typed into a hidden field and is never drawn back. */
function licenseBlock() {
  const l = LICENSE, x = S.x.lic;
  let h = `<p class="vs-sub">License</p>`;
  if (!l) return h + L('The license could not be loaded.', 'g');
  if (l.state === 'free' && !x.open) return ''; // one person on their own computer needs none, so nothing is said about it until they come to enter a code
  const word: Dyn = { active: 'active', grace: 'in its grace period', lapsed: 'lapsed', none: 'not set up', dev: 'a development license', free: 'free for one person on their own computer' };
  // An upgraded Space's 30 days: grace with no license of its own. The notice is the one line (owner and admins); others see nothing about it.
  const upgrading = l.state === 'grace' && !l.customer;
  // Over (in its 14 days, or past them): say when it ended. The notice under it says what still works.
  const over = (l.state === 'grace' || l.state === 'lapsed') && l.customer && l.expiresAt;
  if (over) h += L(`The license for ${E(l.customer)} ended on ${E(fmtAt(l.expiresAt))}.`);
  else if (!upgrading) h += L(`Vyre is ${E(word[l.state] ?? l.state)}${l.customer ? ` for ${E(l.customer)}` : ''}${l.seats ? `, ${E(l.seats)} people` : ''}${l.expiresAt ? `, ends ${E(fmtAt(l.expiresAt))}` : ''}.`);
  if (l.notice && l.state !== 'active') h += L(E(l.notice));
  if (l.sends) h += L(E(l.sends), 'g');
  if (l.spaceKey) h += L(`Your Space key, if support asks for it: <code class="vs-code">${E(l.spaceKey)}</code> ${pw('Copy', 'copy', `data-k="spk" data-txt="${E(l.spaceKey)}"`)}`, 'g');
  if (l.lastTry) h += L(`Last try ${E(fmtAt(l.lastTry.at))}: ${E(l.lastTry.text)}`, 'g');
  // Only who looks after the workspace may change the license: the others read its state.
  if (!SAMPLE && !lacks('general') && !oldLine('general', 'Change the workspace')) return h + (l.notice && l.state !== 'active' ? L('Only an owner or admin can enter the code.', 'g') : '');
  const file = pw('Install a license file', 'x-licfile');
  if (!x.open) return h + L(`${pw(l.state === 'active' ? 'Change the license code' : 'Enter a license code', 'x-licopen')} or ${file}.`, 'g') + (x.err ? L(E(x.err)) : '');
  return h + `<div class="vs-d">${L(`The code: ${inp('liccode', 'Paste the code', '', 'password')} ${btn('Activate', 'x-licgo', '', 'pri')} ${pw('Cancel', 'x-licx', '', 'q')}`)}${L(`Or ${file}.`, 'g')}${x.err ? L(E(x.err)) : ''}</div>`;
}
function pShort(id: Dyn) {
  const Z = (k: Dyn, lc?: Dyn) => mword(k, { lc });
  if (!SAMPLE && id === 'audit') return only(none('No actions to show here yet.') + L(pw('Open the full record', 'ledger')));
  if (!SAMPLE && id === 'profile') return only((ME === 'you' ? '' : none(`You are ${E(ME)}.`)) + oldLine('profile', 'Edit your profile') + oldLine('appearance', 'Change how Vyre looks'));
  if (!SAMPLE && id === 'security') return only(oldLine('signin', 'Manage your password and devices') + oldLine('signin-rules', 'Set sign-in rules for everyone', 'Set sign-in rules for everyone on a computer.'));
  if (!SAMPLE && id === 'general') return only((SPACE === 'this workspace' ? '' : none(`This workspace is called ${E(SPACE)}.`)) + oldLine('general', 'Change the workspace', 'Change the workspace name on a computer.') + licenseBlock());
  if (id === 'audit') {
    const rec = [['13:42', `${CastName("mira")} sent 12 emails for Book 10 demo calls`], ['13:20', `${CastName("sage")} filed 94 emails`], ['11:48', `${CastName("rook")} ran the inbox check, nothing new`], ['09:02', `${CastName("priya")} changed Sam’s role to Member`]];
    return { state: '', body: `<div class="vs-sec">${L('1,284 actions this week.', 'g')}${rec.map(([a, b]: Dyn) => L(`<span class="vs-g vs-t">${a}</span> ${E(b)}`)).join('')}${L(pw('Open the full record', 'ledger'), '')}</div>` };
  }
  const p = ({
    profile: [L(`You are ${E(ME)}.`),
      L(`Vyre speaks ${Z('pr-lang')}, shows ${Z('pf-zone')} in ${Z('pr-time', true)} format, and has ${pw('keyboard shortcuts', 'x-kb', '', S.x.kb ? 'on' : '')} ready.`),
      S.x.kb ? `<div class="vs-d">${L('<b>Slash</b>: say what you want.', 'g')}${L('<b>J, then a letter</b>: jump to a project.', 'g')}${L('<b>Q twice</b>: close what is open.', 'g')}</div>` : '',
      L(`Vyre looks ${Z('pr-look', true)}.`),
      L(`Memory is paid by ${Z('pf-pay')}. Your chats may teach it ${Z('pf-teach')}.`),
      L(({ 'nothing': 'Vyre learns nothing from your chats.', 'up to 5 notes a day': 'About 150 notes a month. The oldest are folded first.', 'up to 20 notes a day': 'About 600 notes a month. The oldest are folded first.', 'up to 50 notes a day': 'About 1,500 notes a month. It costs more of the plan.' } as Dyn)[S.vals['pf-teach']], 'g')].filter(Boolean),
    notifications: [ntPanel()],
    security: (() => { const rules = `<p class="vs-sub">Sign-in rules for everyone in ${E(SPACE)}</p>${L(`People sign in with ${Z('sg-how')}.`)}${L(({ 'Google or a password': 'Members choose how to sign in.', 'Google only': 'Passwords stop working. Sam uses one and will be asked to switch to Google.', 'your company login': 'Single sign-on: everyone signs in through your company, and passwords and Google stop working. It asks for your company’s address first.' } as Dyn)[S.vals['sg-how']], 'g')}${L(`A second step is ${Z('sg-step')}.`)}${L(({ 'not required': 'Nobody is asked to set one up.', 'required for admins': `${CastName("priya")} will be asked to set one up at the next sign-in. ${CastName("jordan")} already has one.`, 'required for everyone': `${CastName("priya")} and Sam will be asked to set one up at the next sign-in.` } as Dyn)[S.vals['sg-step']], 'g')}`;
      const mine = [L(`Your second step is ${Z('se-step', true)}.`), L(`Vyre locks ${Z('se-lock', true)}.`), L(`Three devices are signed in: ${castName("jordan")}’s MacBook, an iPhone and one browser.`, 'g'), L('Four keys are kept encrypted in the Vault on the Mac mini.', 'g')].join('');
      return S.focus === 'signin' ? [rules, '<p class="vs-sub">You</p>', mine] : [mine, rules]; })(),
    general: [L(`This workspace is called ${E(SPACE)}.`), L(`Its time zone is ${Z('ge-zone')}.`), L(`The week starts on ${Z('ge-week')}.`), (() => { const c = S.x.copy; let h = `<p class="vs-sub">Copy the way we work</p>` + L(`Copy loops, roles and rules from ${Z('cp-from')}.${c ? '' : ` ${pw('Review', 'x-cprev')}`}`);
      if (c === 'review') h += `<div class="vs-d">${L('Review: 4 loops, 3 roles and 6 rules would be copied here. Nothing that exists here changes. People, files and keys are not copied.', 'g')}${L(`${btn('Copy them', 'x-cpgo', '', 'pri')} ${pw('Cancel', 'x-cpx', '', 'q')}`)}</div>`;
      if (c === 'done') h += L(`Copied 4 loops, 3 roles and 6 rules from ${S.vals['cp-from']}.${undoW('cp', 'x-cpundo')}`);
      return h; })(), licenseBlock()],
  } as Dyn)[id];
  return { state: '', body: `<div class="vs-sec">${p.join('')}</div>` };
}

function interpret(text: Dyn) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return null;
  if (/back ?up.*(s3|bucket|night)|bucket/.test(q) && q.length > 8) return { kind: 'card', text: 'Vyre can do this: add the bucket to Storage and move Backups to it.', part: 'storage', add: 'bucket' };
  // a real Space: only going to a page, and Away, which the shell does
  if (!SAMPLE && !/^(?:i(?:'m| am) (?:away|afk|back)|set me away)/.test(q)) return /ask before|approv|check in|permission/.test(q) ? { kind: 'part', text: 'Opening Permissions.', part: 'permissions' } : go(q);
  const rm = q.match(/make (\w+) (?:an? )?(admin|member|guest)/);
  if (rm && ['priya', 'sam'].includes(rm[1]!)) { const id = rm[1], role = rm[2]![0]!.toUpperCase() + rm[2]!.slice(1); return { kind: 'part', text: `Making ${id![0]!.toUpperCase() + id!.slice(1)} ${role === 'Admin' ? 'an' : 'a'} ${role}.`, part: 'members', set: () => { S.roles[ROLEVAL(id)] = role; } }; }
  if (/dropbox|google drive|onedrive|nas|network folder/.test(q) && /back|add|also|well|store/.test(q)) return { kind: 'part', text: 'Opening Storage to add a place.', part: 'storage', add: 'drive' };
  const orig = String(text || '').trim();
  if (/^i(?:'m| am) away|^set me away|^i(?:'m| am) afk/.test(q)) return { kind: 'part', text: 'You are away.', part: 'notifications', set: () => setAwayFromSettings(true) };
  if (/^i(?:'m| am) back/.test(q)) return { kind: 'part', text: 'You are back.', part: 'notifications', set: () => setAwayFromSettings(false) };
  let nm0 = q.match(/away after (\d+) minutes/);
  if (nm0 && ['5', '15', '30'].includes(nm0[1]!)) return { kind: 'part', text: `Away after ${nm0[1]} minutes.`, part: 'notifications', set: () => { S.vals['nt-idle'] = nm0![1] + ' minutes'; } };
  if (/away after never|never go away|away only by the switch/.test(q)) return { kind: 'part', text: 'Away only by the switch.', part: 'notifications', set: () => { S.vals['nt-idle'] = 'never'; } };
  nm0 = orig.match(/^(anything .+?|.+?) is urgent\.?$/i);
  if (nm0) { const rule = nm0[1]![0]!.toUpperCase() + nm0[1]!.slice(1); return { kind: 'part', text: `${rule} is urgent.`, part: 'notifications', set: () => { if (!S.nt.custom.includes(rule)) S.nt.custom.push(rule); S.nt.on[4] = true; S.nt.hint = false; } }; }
  const acctBy = (txt: Dyn) => { txt = txt.toLowerCase().trim(); const A = S.ai.accts; return S.ai.order.find((id: Dyn) => A[id].n.toLowerCase().includes(txt) || txt.includes(A[id].n.toLowerCase())) || (/chatgpt|codex/.test(txt) ? 'gp' : /openai/.test(txt) ? 'ok' : /personal/.test(txt) ? 'cp' : /work|claude|anthropic/.test(txt) ? 'cw' : null); };
  let am = q.match(/add (?:my |a |an |another )?(openai|anthropic|claude|chatgpt|gemini|google|xai|grok|openrouter|compatible)\b/);
  if (am) { const prov = /openai|chatgpt/.test(am[1]!) ? 'OpenAI' : /anthropic|claude/.test(am[1]!) ? 'Anthropic' : /gemini|google/.test(am[1]!) ? 'Google' : /xai|grok/.test(am[1]!) ? 'xAI' : /openrouter/.test(am[1]!) ? 'OpenRouter' : 'A compatible endpoint'; return { kind: 'part', text: `Adding an ${prov} account.`, part: 'ai', set: () => { S.ai.add = true; S.ai.prov = prov; S.ai.key = ''; S.ai.addr = ''; } }; }
  am = q.match(/use (.+?) first/);
  if (am && acctBy(am[1])) { const id = acctBy(am[1]); return { kind: 'part', text: `Using ${S.ai.accts[id].n} first.`, part: 'ai', set: () => moveFirst(id) }; }
  am = q.match(/^remove (.+)/);
  if (am && acctBy(am[1]) && !/priya|sam/.test(am[1]!)) { const id = acctBy(am[1]); return { kind: 'part', text: `Removing ${S.ai.accts[id].n}.`, part: 'ai', set: () => { S.open['acc-' + id] = true; S.ai.conf = id; } }; }
  if (/which models|what models|models do i have|my models/.test(q)) return { kind: 'part', text: 'These are your models.', part: 'ai', set: () => { S.ai.models = true; } };
  const ab = q.match(/ask before (.+?)\.?$/);
  if (ab) { const item = ab[1]!.replace(/^(any|every) send$/, 'Any send'); return { kind: 'part', text: 'Opening Permissions.', part: 'permissions', set: () => { const t = item[0]!.toUpperCase() + item.slice(1); const k = /send/i.test(t) ? S.asks.findIndex((x: Dyn) => /send/i.test(x)) : -1; if (k >= 0) S.asks[k] = t; else if (!S.asks.some((x: Dyn) => x.toLowerCase() === t.toLowerCase())) S.asks.push(t); } }; }
  if (/ask before|approve|approval|check in|permission/.test(q)) return { kind: 'part', text: 'Opening Permissions.', part: 'permissions' };
  return go(q);
}

function go(q: string) {
  const hit = ORDER.slice(1).find((id: Dyn) => NAME[id]!.toLowerCase().includes(q)) || (/server|computer|mac/.test(q) ? 'servers' : /back|disk|drive|file/.test(q) ? 'storage' : /key|connect|email|stripe|service/.test(q) ? 'integrations' : null);
  return hit ? { kind: 'part', text: `Opening ${PARTNAME[PART[hit]] || hit}.`, part: PART[hit] } : null;
}


const PAGES: Record<string, Dyn> = { servers: pServers, storage: pStorage, integrations: pIntegrations, ai: pAI, members: pMembers, permissions: pPerms };
  return { pServers, addBody, setupBlock, exportBlock, pStorage, addTBody, INTLINE, FIRST, undoW, ordered, toolsBlock, githubBlock, keysBlock, pIntegrations, policyBlock, GRIP, addAcct, moveFirst, ntPanel, pAI, rmBlock, teamsBlock, pMembers, pPerms, pShort, interpret, PAGES };
}
