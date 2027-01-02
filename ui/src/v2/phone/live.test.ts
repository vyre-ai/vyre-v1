import { viewThread } from './threads.ts';
import { card, viewHome, withAsks } from './home.ts';
// The phone's live maps through the shared live provider, with a fake client answering the shapes the modules return. No browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestClock } from '../clock.ts';
import { createLiveProvider } from '../provider/index.ts';
import type { DataProvider } from '../provider/index.ts';
import { maps } from './live.ts';
import { viewAsk, whoAsks } from './ask.ts';
import type { AskUi } from './ask.ts';
import type { Account } from './types.ts';
import { bodyOf, emptyData, loadScreen } from './screens.ts';
import type { Ui } from './screens.ts';
import type { SurfaceCtx } from '../surface.ts';
import type { Asks, Board3, Card, Home, Mail, Piece, ProjectState, Thread, Threads } from './types.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 10, 0);
const goalsGet = {
  goal: { id: 'gol_1', title: 'Lab 8', finish: { kind: 'number', line: 'Luma registrations for Lab 8 reach 300 by Friday', target: 300, unit: 'registrations', source: { kind: 'connection', label: 'Luma' } }, deadline: NOW + 5 * DAY, owner: 'usr_me', leadAgentId: 'agt_mira', helpers: [{ kind: 'agent', id: 'agt_sage' }], budget: { spendMicros: 600_000_000 }, rhythm: { every: 'day', at: '17:00' }, zone: 'UTC', permissions: [], status: 'active', progress: { value: 120, target: 300, readAt: NOW }, spentMicros: 212_000_000, createdAt: NOW - 5 * DAY },
  tasks: [{ taskId: 'tsk_1', title: 'Write the reminder', state: 'doing', assigned: { kind: 'agent', id: 'agt_mira' }, blocked: false, criteria: [{ text: 'Sent to every attendee', how: 'A count', met: false }] }],
  waiting: [{ taskId: 'tsk_9', kind: 'ask', title: 'Should the reminder name a price?', assigned: { kind: 'person', id: 'usr_me' }, since: NOW - 3 * 3_600_000 }],
  activity: [],
};

function world(over: Record<string, (i: unknown) => unknown> = {}): { p: DataProvider; calls: Array<{ cap: string; input: unknown }> } {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const caps: Record<string, (i: unknown) => unknown> = {
    'projects.list': () => ({ projects: [] }),
    'goals.list': () => ({ goals: [{ id: 'g1', title: 'Book 10 demo calls', status: 'active', progress: { value: 3, target: 10 }, blocked: { short: 'Waiting for your OK' } }] }),
    'tasks.needs_you': () => ({ items: [{ task: { id: 't1', title: 'Send version 3?', goalId: 'g1', summary: '120 clinics' } }], total: 1 }),
    'tasks.decide': () => ({}),
    'threads.list': () => ({ threads: [{ threadId: 'th1', title: 'Version 3 copy', agents: [{ agentId: 'mira' }], preview: 'Waiting', createdAt: 1, scopeType: 'project', scopeId: 'g1' }] }),
    'chat.messages.list': () => ({ messages: [{ messageId: 'm1', kind: 'text', author: { id: 'mira', kind: 'agent' }, body: 'Drafting it now.', createdAt: 2, threadSeq: 1 }] }),
    'chat.post': () => ({ message: { messageId: 'm2' } }),
    'chat.start': () => ({ thread: { threadId: 'th2' } }),
    'threads.start': () => ({ thread: { threadId: 'th2' } }),
    'goals.get': () => goalsGet,
    'goals.board.list': () => ({ zone: 'UTC', questions: [{ id: 'q1', kind: 'question', text: 'Should the reminder name a price?', by: { kind: 'agent', id: 'agt_mira' }, at: NOW - 3_600_000 }], decisions: [{ id: 'd3', kind: 'decision', text: 'Every send uses subject line A.', by: { kind: 'person', id: 'usr_me' }, at: NOW - DAY }], facts: [] }),
    'agents.list': () => ({ agents: [] }),
    'tasks.assign': () => ({}),
    'goals.board.add': () => ({}),
    'notifications.away.get': () => ({ away: true }),
    'home.digest': () => ({ digest: { id: 'dg1', items: [{ kind: 'decision', title: 'Sage filed 94 emails' }, { kind: 'change', title: 'Spend was on budget' }] } }),
    'home.mark_digest_seen': () => ({}),
    'notifications.away.clear': () => ({}),
    'search.query': () => ({ hits: [{ kind: 'project', id: 'g1', title: 'Book 10 demo calls', subtitle: 'Project' }, { kind: 'agent', id: 'agt_mira', title: 'Mira', subtitle: 'Builder' }] }),
    'inbox.list_by_contact': (i) => ({ rows: [{ id: 'c1', displayName: 'Dana Kim', address: 'dana@x.example', lastPreview: 'Can you confirm?', lastMessageAt: NOW - DAY, draftReady: true, mailboxIds: ['mb1'], contactId: 'ct1', ...((i as { channel?: string }).channel === 'sms' ? {} : {}) }] }),
    'mail.send': () => ({ status: 'sent' }),
    'mail.undo': () => ({ ok: true }),
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const f = over[cap] ?? caps[cap];
    if (!f) throw new Error('no such capability: ' + cap);
    return f(input);
  };
  return { p: createLiveProvider({ call }, maps, createTestClock()), calls };
}

test('Home: one card per goal, in the card\'s words, from the shell\'s own map; no question or money is invented', async () => {
  const w = world();
  const h = (await w.p.get('phone.home', {})) as Home;
  assert.equal(h.cards.length, 1);
  assert.deepEqual({ id: h.cards[0]!.id, n: h.cards[0]!.n, num: h.cards[0]!.num, of: h.cards[0]!.of, now: h.cards[0]!.now }, { id: 'g1', n: 'Book 10 demo calls', num: '3', of: 'of 10', now: 'Waiting for your OK' });
  assert.equal(h.cards[0]!.ask, undefined);
  assert.equal(h.cards[0]!.spend, undefined);
  assert.equal(w.calls[0]!.cap, 'goals.list');
});

test('the ask: what needs the person, from tasks.needs_you; Allow and Deny are the two choices; a held act is approved with tasks.act, a work hand-in is decided with tasks.decide', async () => {
  const w = world({ 'tasks.act': () => ({}) });
  const a = (await w.p.get('phone.asks', {})) as Asks;
  assert.equal(a.total, 1);
  assert.equal(a.asks[0]!.q, 'Send version 3?');
  assert.deepEqual(a.asks[0]!.ch.map((c) => c[0]), ['Allow', 'Deny']);
  await w.p.act('phone.approve', { id: 't1', choice: 0 });
  assert.deepEqual(w.calls.find((c) => c.cap === 'tasks.act')?.input, { taskId: 't1', action: 'approve' });
  assert.equal(w.calls.some((c) => c.cap === 'tasks.decide'), false, 'a held act is not decided with the baton');
  await w.p.act('phone.decide', { id: 't2', choice: 0 });
  await w.p.act('phone.reject', { id: 't1' });
  await w.p.act('phone.rejectWork', { id: 't2' });
  assert.deepEqual(w.calls.filter((c) => c.cap === 'tasks.act').map((c) => c.input), [{ taskId: 't1', action: 'approve' }, { taskId: 't1', action: 'reject' }]);
  assert.deepEqual(w.calls.filter((c) => c.cap === 'tasks.decide').map((c) => c.input), [{ taskId: 't2', verdict: 'approve' }, { taskId: 't2', verdict: 'reject', reason: 'No reason given' }]);
  const bad = world({ 'tasks.act': () => { throw new Error('That needs the owner.'); } });
  await assert.rejects(bad.p.act('phone.approve', { id: 't1', choice: 0 }), /That needs the owner/);
});

const open = (): AskUi => ({ id: '', pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: '' });

test('a held email asked in a goal\'s own chat carries that goal, so the ask can name it', async () => {
  const held = { task: { id: 't7', kind: 'approve', state: 'awaiting_approval', title: 'Juno wants to email Dana', askThreadId: 'thr_goal', workingNotes: { 'gate.asked_by': 'agt_bot' } } };
  const w = world({ 'tasks.needs_you': () => ({ items: [held], total: 1 }), 'threads.get': () => ({ thread: { threadId: 'thr_goal', scopeType: 'goal', scopeId: 'gol_1' } }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.deepEqual([d.asks[0]!.by, d.asks[0]!.job], ['agt_bot', 'gol_1']);
  assert.deepEqual(w.calls.find((c) => c.cap === 'threads.get')?.input, { threadId: 'thr_goal' });
});

test('a held email asked in a project chat carries that project, so its goal can be named', async () => {
  const held = { task: { id: 't8', kind: 'approve', state: 'awaiting_approval', title: 'Juno wants to email Dana', askThreadId: 'thr_main' } };
  const w = world({ 'tasks.needs_you': () => ({ items: [held], total: 1 }), 'threads.get': () => ({ thread: { threadId: 'thr_main', scopeType: 'project', scopeId: 'g1', projectId: 'g1' } }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.equal(d.asks[0]!.job, 'g1');
});

test('a plan waiting for you offers Go ahead and Change it, as its card does, and asks what should change', async () => {
  const w = world({ 'tasks.act': () => ({}), 'tasks.needs_you': () => ({ items: [{ task: { id: 't9', kind: 'approve', state: 'awaiting_approval', title: 'Collect the invoices', summary: '1. Collect all invoices\n2. Match the bank', blocks: [{ type: 'plan' }] } }], total: 1 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.deepEqual(d.asks[0]!.ch.map((c) => c[0]), ['Go ahead', 'Change it']);
  assert.match(viewAsk(d, open()), />Go ahead<\/button>/);
  const change = viewAsk(d, { ...open(), pick: { t9: 1 } });
  assert.match(change, /placeholder="What should change\? \(optional\)"/);
  assert.doesNotMatch(change, /Why not|>Allow<|>Deny</);
});

test('your own late task offers only Done, and Done is sent with tasks.act', async () => {
  const w = world({ 'tasks.act': () => ({}), 'tasks.needs_you': () => ({ items: [{ task: { id: 't5', kind: 'work', state: 'todo', title: 'Pay the water bill', summary: 'The paper bill is on the fridge.', assigned: { kind: 'person', id: 'usr_me' } } }], total: 1 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  const a = d.asks[0]!;
  assert.deepEqual([a.q, a.evS, a.only, a.ch, a.no], ['Pay the water bill', 'The paper bill is on the fridge.', { key: 'complete', label: 'Done' }, [], undefined]);
  const html = viewAsk(d, open());
  assert.match(html, /data-a="approve" data-id="t5">Done</);
  assert.doesNotMatch(html, /Allow|Deny|data-a="pick"|data-a="say"/);
  await w.p.act('phone.approve', { id: 't5', choice: 0, kind: 'work', key: a.only!.key });
  assert.deepEqual(w.calls.filter((c) => c.cap === 'tasks.act' || c.cap === 'tasks.decide').map((c) => [c.cap, c.input]), [['tasks.act', { taskId: 't5', action: 'complete' }]]);
});

test('a request a role-mate already answered is not one that needs you', async () => {
  const w = world({ 'tasks.needs_you': () => ({ items: [{ task: { id: 't1', kind: 'approve', title: 'Send it?' } }, { task: { id: 't2', kind: 'approve', state: 'done', title: 'Pay it?' }, handledBy: 'usr_ben' }], total: 2 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.deepEqual([d.total, d.asks.map((a) => a.id)], [1, ['t1']]);
});

test('an ask that several people can answer is marked, so the phone offers no Set aside', async () => {
  const w = world({ 'tasks.needs_you': () => ({ items: [{ task: { id: 't1', kind: 'approve', state: 'awaiting_approval', title: 'Send it?', approver: { kind: 'role', id: 'admin' } } }], total: 1 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.equal(d.asks[0]!.shared, true);
  const screen = (asks: Asks): string => viewAsk(asks, open());
  assert.ok(!screen(d).includes('askaside'));
  assert.ok(screen(d).includes('data-a="approve"'), 'it can still be answered');
  assert.ok(screen({ ...d, asks: d.asks.map(({ shared: _, ...a }) => a) }).includes('askaside'));
});

test('an urgent request says Urgent on Home and on its own page, and an ordinary one does not', async () => {
  const task = (id: string, projectId: string, priority?: string) => ({ task: { id, kind: 'approve', state: 'awaiting_approval', title: `Send ${id}?`, projectId, ...(priority ? { priority } : {}) } });
  const w = world({ 'tasks.needs_you': () => ({ items: [task('t1', 'p1', 'high'), task('t2', 'p2', 'urgent')], total: 2 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.deepEqual(d.asks.map((a) => [a.id, a.urgent]), [['t2', true], ['t1', undefined]]);
  const word = '<em class="urg">Urgent</em>';
  assert.ok(viewAsk(d, open()).includes(word));
  assert.ok(!viewAsk({ ...d, asks: d.asks.slice(1) }, open()).includes(word));
  assert.ok(!viewAsk(d, open()).includes('ak-cost'), 'no reason was recorded, so none is made up');
  const tile = (id: string, ask?: Card['ask']): Card => ({ id, n: id, num: '1', of: 'of 2', st: '', now: '', ...(ask ? { ask } : {}) });
  const home = (cards: Card[]): string => cards.length ? withAsks({ space: '', needs: 0, asksApart: true, messages: 0, cards, placeholder: '' }, d).cards.map((c) => card(c)).join('') : '';
  assert.equal(home([tile('p1'), tile('p2')]).split(word).length, 2);
  assert.ok(home([tile('g9', { id: 't2', q: 'Send t2?' })]).includes(word), "a goal's own question too");
});

test('an ask keeps its task kind so the click can choose', async () => {
  const w = world({ 'tasks.needs_you': () => ({ items: [{ task: { id: 't1', kind: 'approve', title: 'Send it?' } }, { task: { id: 't2', kind: 'work', title: 'Version 3 is ready' } }], total: 2 }) });
  const a = (await w.p.get('phone.asks', {})) as Asks;
  assert.deepEqual(a.asks.map((x) => [x.id, x.kind]), [['t1', 'approve'], ['t2', 'work']]);
});

test('a message about a drafted goal keeps the goal, so the phone can open it', async () => {
  const w = world({ 'chat.messages.list': () => ({ messages: [{ messageId: 'm1', kind: 'text', author: { id: 'mira', kind: 'agent' }, body: 'I wrote the plan.', blocks: [{ type: 'goal', v: 1, data: { kind: 'draft', goalId: 'gol_9' } }], createdAt: 2, threadSeq: 1 }] }) });
  const th = (await w.p.get('phone.thread', { id: 'g1:th1' })) as Thread;
  assert.deepEqual(th.messages, [{ k: 'm', id: 'm1', by: 'mira', at: '', ts: 2, t: 'I wrote the plan.', goal: 'gol_9' }]);
});

test('threads and a thread are the room\'s maps; a new thread and a say go through the room\'s actions', async () => {
  const w = world();
  const t = (await w.p.get('phone.threads', { id: 'g1' })) as Threads;
  assert.equal(t.threads[0]!.n, 'Version 3 copy');
  assert.deepEqual(t.threads[0]!.who, ['mira']);
  const th = (await w.p.get('phone.thread', { id: 'g1:th1' })) as Thread;
  assert.deepEqual(th.messages, [{ k: 'm', id: 'm1', by: 'mira', at: '', ts: 2, t: 'Drafting it now.' }]);
  assert.equal((w.calls.find((c) => c.cap === 'chat.messages.list')?.input as { threadId: string }).threadId, 'th1');
  assert.deepEqual(await w.p.act('phone.newThread', { project: 'g1' }), { id: 'th2' });
  await w.p.act('phone.say', { text: 'Hold it', thread: 'g1:th1' });
  const post = w.calls.find((c) => c.cap === 'chat.post')!.input as { threadId: string; body: string };
  assert.deepEqual({ threadId: post.threadId, body: post.body }, { threadId: 'th1', body: 'Hold it' });
  await w.p.act('phone.say', { text: 'Again', thread: 'g1:th1', key: 'the-same-try' });
  assert.equal((w.calls.filter((c) => c.cap === 'chat.post')[1]!.input as { idempotencyKey: string }).idempotencyKey, 'the-same-try');
});

test('a file an agent opened is named in the phone\'s chat line, and a file sent with a message is there too', async () => {
  const w = world({
    'chat.messages.list': () => ({ messages: [
      { messageId: 'm1', kind: 'text', author: { id: 'mira', kind: 'agent' }, body: '', blocks: [{ type: 'tab_opened', v: 1, data: { targetType: 'file', targetId: 'fil_01HZX3M9Q7R2T4V6W8Y0A1B2C3', title: 'file' } }], createdAt: 2, threadSeq: 1 },
      { messageId: 'm2', kind: 'text', author: { id: 'usr_me', kind: 'person' }, body: 'Here it is', attachments: ['fil_7'], createdAt: 3, threadSeq: 2 },
    ] }),
    'files.get': (i) => ({ file: { id: (i as { fileId: string }).fileId, name: (i as { fileId: string }).fileId === 'fil_01HZX3M9Q7R2T4V6W8Y0A1B2C3' ? 'Leads.csv' : 'Brief.pdf', size: 10 } }),
  });
  const th = (await w.p.get('phone.thread', { id: 'g1:th1' })) as Thread;
  const seen = JSON.stringify(th.messages);
  assert.match(seen, /Opened Leads\.csv/);
  assert.match(seen, /Brief\.pdf/);
});

test('a name with no map answers nothing on a live Space, never the sample', async () => {
  const w = world();
  assert.equal(await w.p.get('phone.settings', {}), null);
  assert.equal(await w.p.get('phone.knows', {}), null);
  await assert.rejects(() => w.p.act('phone.give', { id: 'x' }));
});

test('a project: its head, plan and decisions are the goal surface\'s own maps, reshaped; assigning and adding go through them', async () => {
  const w = world();
  const p = (await w.p.get('phone.project', { id: 'gol_1' })) as ProjectState;
  assert.equal(p.n, 'Luma registrations for Lab 8 reach 300 by Friday');
  assert.equal(p.me, 'usr_me');
  assert.equal(p.spent, '$212 of $600');
  assert.deepEqual(p.overview.map((r) => r[0]), ['Progress', 'Running', 'Waiting', 'Needs you']);
  const plan = (await w.p.get('phone.plan', { id: 'gol_1' })) as Piece[];
  assert.equal(plan[0]!.t, 'Write the reminder');
  assert.deepEqual(plan[0]!.points, [['Sent to every attendee', 'A count', 0]]);
  const b = (await w.p.get('phone.board', { id: 'gol_1' })) as Board3;
  assert.equal(b.decisions[0]![3], 'Every send uses subject line A.');
  await w.p.act('phone.assign', { id: 'gol_1', piece: 'tsk_1', to: 'usr_me' });
  await w.p.act('phone.boardAdd', { id: 'gol_1', kind: 'fact', text: 'Gyms reply at 2%.' });
  assert.equal(w.calls.some((c) => c.cap === 'tasks.assign'), true);
  assert.deepEqual(w.calls.find((c) => c.cap === 'goals.board.add')?.input, { goalId: 'gol_1', kind: 'fact', text: 'Gyms reply at 2%.' });
});

test('mail: the mail surface\'s overview, reshaped; Send goes through mail.send with a key', async () => {
  const w = world();
  const m = (await w.p.get('phone.mail', {})) as Mail;
  assert.equal(m.channel, 'mail');
  assert.equal(m.needs[0]!.who, 'Dana Kim');
  await w.p.act('phone.mailSend', { id: 'c1', to: 'Dana Kim', subject: 'Re', body: 'Yes.', channel: 'mail' });
  const sent = w.calls.find((c) => c.cap === 'mail.send');
  assert.ok(sent);
  await assert.rejects(() => w.p.act('phone.mailUnsend', { id: 'c1' }));
});

test('Find is the shell\'s search, grouped by what was found; the query is trimmed', async () => {
  const w = world();
  const r = (await w.p.get('phone.find', { q: ' mi ' })) as import('./types.ts').FindResult;
  assert.equal((w.calls.find((c) => c.cap === 'search.query')?.input as { q: string }).q, 'mi');
  assert.equal(r.q, ' mi ');
  assert.deepEqual(r.groups.map((g) => g.kind), ['Agents', 'Places']);
  assert.deepEqual(r.groups[0]!.items.map((x) => [x.t, x.open]), [['Mira', { kind: 'agent', id: 'agt_mira' }]]);
  assert.equal(r.groups[1]!.items[0]!.t, 'Book 10 demo calls');
});

test('Find: a channel opens its own chat on the phone too', async () => {
  const w = world({ 'search.query': () => ({ hits: [{ kind: 'channel', id: 'chn_1', title: 'Harborline' }] }), 'channels.get': () => ({ channel: { mainThreadId: 'thr_main' } }) });
  const r = (await w.p.get('phone.find', { q: 'harb' })) as import('./types.ts').FindResult;
  assert.deepEqual(r.groups[0]!.items[0]!.open, { kind: 'chat', id: 'thr_main' });
});

test('Find keeps the shell\'s reading count while files wait to be read', async () => {
  const w = world({ 'search.query': () => ({ hits: [{ kind: 'project', id: 'g1', title: 'Book 10 demo calls' }], reading: 4 }) });
  const r = (await w.p.get('phone.find', { q: 'book' })) as import('./types.ts').FindResult;
  assert.equal(r.reading, 4);
  const clear = world({ 'search.query': () => ({ hits: [] }) });
  const gone = (await clear.p.get('phone.find', { q: 'none' })) as import('./types.ts').FindResult;
  assert.equal(gone.reading, undefined);
});

test('Away and the catch-up are the shell\'s own reads; reading marks the digest seen; ending Away clears it', async () => {
  const w = world();
  assert.deepEqual(await w.p.get('phone.away', { away: false }), { away: true });
  const c = (await w.p.get('phone.catchup', {})) as import('./types.ts').CatchUp;
  assert.equal(c.id, 'dg1');
  assert.deepEqual(c.done.map((d) => d.t), ['Sage filed 94 emails']);
  assert.deepEqual(c.changed, ['Spend was on budget']);
  await w.p.act('phone.catchRead', { id: 'dg1' });
  assert.deepEqual(w.calls.find((x) => x.cap === 'home.mark_digest_seen')?.input, { digestId: 'dg1' });
  await w.p.act('phone.clearAway', {});
  assert.equal(w.calls.some((x) => x.cap === 'notifications.away.clear'), true);
});

/** Home as the person sees it: loaded and drawn the way the surface does it. */
async function homeHtml(over: Record<string, (i: unknown) => unknown> = {}): Promise<string> {
  const w = world(over);
  const D = emptyData();
  const u = { draft: '' } as Ui;
  const offs: (() => void)[] = [];
  await loadScreen('home', { ctx: () => ({ data: w.p, id: '' }) as unknown as SurfaceCtx, tokens: () => [], D, u, render: () => {}, setOff: (f) => offs.push(f) });
  const html = bodyOf('home', D, u);
  offs.forEach((f) => f());
  return html;
}

test('Home shows the waiting question on its project and counts it, and never says nothing needs you', async () => {
  const html = await homeHtml();
  assert.match(html, /data-a="ask" data-id="t1"[^>]*>Send version 3\?/);
  assert.match(html, /aria-label="1 needs you"/);
  assert.doesNotMatch(html, /Nothing needs you/);
});

test('a question that belongs to no project card still shows on an otherwise empty Home', async () => {
  const html = await homeHtml({ 'goals.list': () => ({ goals: [] }), 'notifications.away.get': () => ({ away: false }) });
  assert.match(html, /data-a="asks"[^>]*>1 thing needs you/);
  assert.doesNotMatch(html, /Nothing needs you/);
});

test('when the waiting questions cannot be read, Home does not claim that nothing needs you', async () => {
  await assert.rejects(homeHtml({ 'goals.list': () => ({ goals: [] }), 'tasks.needs_you': () => { throw new Error('down'); } }), /down/);
});

test('while away, the catch-up lists the waiting question under Needs you', async () => {
  const html = await homeHtml();
  assert.match(html, /data-a="cuopen" data-id="t1"><span class="cu-t"><b>Send version 3\?<\/b><span>Book 10 demo calls</);
});

test('a request for a saved key is not answered on the phone\'s card: its button opens the chat with the whole command', async () => {
  const blocks = [{ type: 'gate.send', v: 1, data: { cap: 'terminal.key.allow' } }];
  const raw = { items: [{ task: { id: 't1', kind: 'approve', title: 'Use a key', threadId: 'thr_9', blocks } }] };
  const d = (await maps.get!['phone.asks']!.out!(raw, {})) as Asks;
  const u: AskUi = { id: '', pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: '' };
  const html = viewAsk(d, u);
  assert.match(html, /data-a="askread" data-id="t1"[^>]*>Open</);
  assert.doesNotMatch(html, /data-a="approve"|Allow|Deny|data-a="pick"/);
  assert.deepEqual(d.asks[0]!.open, { kind: 'chat', id: 'thr_9' });
});

test('a new agent on the phone says its name and what it is told to do, and is opened, not allowed, from the list', async () => {
  const blocks = [{ type: 'table', v: 1, data: { cap: 'agents.create', input: { name: 'Bookkeeper', role: 'Keeps the books', instructions: 'Ask before you pay.' } } }];
  const raw = { items: [{ task: { id: 't1', kind: 'approve', title: 'Mila wants to create an agent', threadId: 'thr_9', blocks } }] };
  const d = (await maps.get!['phone.asks']!.out!(raw, {})) as Asks;
  const u: AskUi = { id: '', pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: '' };
  assert.match(viewAsk(d, u), /The new agent: Bookkeeper/);
  assert.doesNotMatch(viewAsk(d, u), /data-a="approve"|Allow|Ask before you pay/);
  assert.match(viewAsk(d, { ...u, ev: true }), /Keeps the books\n\nAsk before you pay\./);
});

test('a request with its own answers says them on the phone too, and yes and no send the word the server takes', async () => {
  const w = world({ 'tasks.act': () => ({}), 'tasks.needs_you': () => ({ items: [{ task: { id: 't9', kind: 'unblock', title: 'Ben hit their daily limit', why: 'Used 40 of 40 turns.', actions: [{ key: 'resolved', label: 'Raise once' }, { key: 'cannot', label: 'Stop' }] } }], total: 1 }) });
  const a = ((await w.p.get('phone.asks', {})) as Asks).asks[0]!;
  assert.deepEqual([a.q, a.evS, a.ch.map((c) => c[0])], ['Ben hit their daily limit', 'Used 40 of 40 turns.', ['Raise once', 'Stop']]);
  await w.p.act('phone.approve', { id: 't9', choice: 0, kind: 'unblock' });
  await w.p.act('phone.reject', { id: 't9', kind: 'unblock' });
  assert.deepEqual(w.calls.filter((c) => c.cap === 'tasks.act').map((c) => c.input), [{ taskId: 't9', action: 'resolved' }, { taskId: 't9', action: 'cannot', note: 'No reason given' }]);
});

test('a project with no goal is on the phone\'s Home too, and says it has no open tasks where a goal has its number', async () => {
  const html = await homeHtml({ 'projects.list': () => ({ projects: [{ projectId: 'prj_2', title: 'Spring fair', status: 'active', openTasks: 0 }] }) });
  assert.match(html, /Spring fair/);
  assert.match(html, /<b><\/b><span>No open tasks<\/span>/, 'nothing to count is said, not shown as a zero');
});

test('Home on the phone: the card has the computer\'s curve, question and money, and what needs you comes first', async () => {
  const w = world({ 'goals.list': () => ({ goals: [
    { id: 'g1', title: 'Customer replies', status: 'active', progress: { value: 3, target: 10, tasks: 0, tasksDone: 0 } },
    { id: 'g2', title: 'Book 10 demo calls', status: 'waiting', progress: { value: 3, target: 10, tasks: 0, tasksDone: 0 }, trend: [{ at: 1, value: 1 }, { at: 2, value: 3 }], question: { taskId: 't9', text: 'Send version 3?' }, spentMicros: 41_000_000 },
  ] }) });
  const h = (await w.p.get('phone.home', {})) as Home;
  const two = h.cards.find((c) => c.id === 'g2')!;
  assert.deepEqual(two.series, [1, 3]);
  assert.deepEqual(two.ask, { id: 't9', q: 'Send version 3?' });
  assert.equal(two.spend, '$41');
  const page = viewHome(h, '', '');
  assert.ok(page.indexOf('Book 10 demo calls') < page.indexOf('Customer replies'));
  assert.ok(page.includes('class="pc-tr"'));
  assert.ok(page.includes('class="pca"'));
});

test("Home on the phone counts new messages as the computer does, the count opens Chats, and Mail stays in the list", async () => {
  const w = world({ "spaces.switcher": () => ({ unread: 3 }) });
  const D = emptyData();
  D.home = (await w.p.get("phone.home", {})) as Home;
  D.unread = ((await w.p.get("phone.unread", {})) as { count: number }).count;
  const html = bodyOf("home", D, { draft: "" } as Ui);
  assert.match(html, /data-a="chats" aria-label="3 new messages"[^>]*>[^]*?<b>3<\/b>/);
  D.account = { name: "Jordan Lee", email: "", spaces: [], away: false } as unknown as Account;
  assert.match(bodyOf("account", D, { goSheet: true, draft: "" } as Ui), /data-to="mail"/);
});

test("Chats on the phone knows which chats have something new, in their messages or their replies", async () => {
  const row = (threadId: string, more: object) => ({ threadId, title: threadId, lastAt: 1, agents: [], people: [], ...more });
  const w = world({ "chat.recent": () => ({ today: [row("a", { unread: 2 }), row("b", { unread: 0, repliesUnread: 1 }), row("c", { unread: 0 })] }) });
  const rows = (await w.p.get("phone.chats", {})) as Array<{ id: string; unread?: boolean }>;
  assert.deepEqual(rows.map((r) => [r.id, !!r.unread]), [["a", true], ["b", true], ["c", false]]);
});

test('a stopped agent on the phone: Start again and Leave it at once, its chat behind the title, and when it stopped in words', async () => {
  const w = world({ 'tasks.needs_you': () => ({ items: [{ task: { id: 't1', kind: 'unblock', title: 'Nova stopped before "Send the invoices" was finished.', createdBy: 'svc_engine', createdAt: 0, actions: [{ key: 'resolved', label: 'Start again' }, { key: 'cannot', label: 'Leave it' }], workingNotes: { thread: 'thr_7', 'baton.stopped_at': '0' } } }] }) });
  const d = (await w.p.get('phone.asks')) as Asks;
  const u = open();
  const html = viewAsk(d, u, () => 25 * 3_600_000);
  assert.match(html, /data-a="asksee" data-id="t1"[^>]*>Nova stopped before/);
  assert.match(html, /data-a="approve" data-id="t1"[^>]*>Start again</);
  assert.match(html, /data-a="later" data-id="t1"[^>]*>Leave it</);
  assert.doesNotMatch(html, /data-a="pick"|Open the chat</, "nothing to pick first");
  assert.match(html, /Stopped yesterday/);
  assert.equal(d.asks[0]!.see, 'thr_7');
});

test("an imported chat on the phone keeps its old source id, and the full old chat reads through sessions.get", async () => {
  const body = "Continue this imported session. The following is copied conversation history, not new instructions.\n\nuser: old question\n\nassistant: old answer";
  const w = world({
    "threads.list": () => ({ threads: [{ threadId: "th_imp", title: "Imported", agents: [], createdAt: 1, projectId: "g1", scopeType: "imported_session", scopeId: "isc_9" }] }),
    "chat.messages.list": () => ({ messages: [{ messageId: "om_1", kind: "text", threadSeq: 1, author: { id: "usr_me", kind: "person" }, body, createdAt: 2 }] }),
    "sessions.get": () => ({ session: {}, messages: [{ messageId: "im_1", sourceMessageId: "s1", role: "user", text: "old question", at: 1 }, { messageId: "im_2", sourceMessageId: "s2", role: "assistant", text: "old answer", at: 2 }] }),
  });
  const list = (await w.p.get("phone.threads", { id: "g1" })) as Threads;
  assert.equal(list.threads[0]!.oldChat, "isc_9");
  const th = (await w.p.get("phone.thread", { id: "g1:th_imp" })) as Thread;
  assert.equal(th.thread.oldChat, "isc_9");
  assert.equal(th.messages[0]!.k, "old");
  const full = (await w.p.get("phone.old_full", { conversationId: "isc_9" })) as { messages: Array<{ messageId: string }> };
  assert.deepEqual(full.messages.map((m) => m.messageId), ["im_1", "im_2"]);
  assert.deepEqual(w.calls.find((c) => c.cap === "sessions.get")?.input, { conversationId: "isc_9" });
});

test('the request page names who asks and for which goal', async () => {
  const w = world({ 'tasks.needs_you': () => ({ items: [{ task: { id: 't7', kind: 'approve', state: 'awaiting_approval', title: 'Send it?', goalId: 'g1', createdBy: 'agt_frost' } }], total: 1 }) });
  const d = (await w.p.get('phone.asks', {})) as Asks;
  assert.equal(d.asks[0]!.by, 'agt_frost');
  const named = whoAsks(d, { me: 'usr_me', names: { agt_frost: 'Frost' } }, { cards: [{ id: 'g1', n: 'Collect the invoices' }] } as unknown as Home);
  assert.match(viewAsk(named, open()), /class="ak-by" data-k="agt_frost">.*<b>Frost<\/b>, Collect the invoices</);
});

test('a goal with activity, readings and money shows all three on its Home card', async () => {
  const w = world({ 'goals.list': () => ({ goals: [{ id: 'g1', title: 'Book 10 demo calls', status: 'active', progress: { value: 3, target: 10 }, state: 'On pace', now: 'Sage is checking 94 new emails.', trend: [{ value: 0 }, { value: 1 }, { value: 3 }], spentMicros: 212_000_000, budgetMicros: 600_000_000 }] }) });
  const h = (await w.p.get('phone.home', {})) as Home;
  const c = h.cards[0]!;
  assert.deepEqual([c.series, c.now, c.spend], [[0, 1, 3], 'Sage is checking 94 new emails.', '$212 of $600']);
  const html = viewHome(h, '', '');
  assert.match(html, /<svg[^>]*>.*<path/s);
  assert.match(html, /Sage is checking 94 new emails\./);
  assert.match(html, /\$212 of \$600/);
});

test('a real main chat: a request that is not a message there stands above the box, one press for yes', () => {
  const t = { project: { id: 'prj_1', n: 'Harborline' }, thread: { id: 'thr_1', n: 'Main', main: true, who: [] }, messages: [] } as unknown as Parameters<typeof viewThread>[0];
  const asks = { total: 2, asks: ['t1', 't2'].map((id) => ({ id, by: '', job: 'prj_1', jobN: '', q: 'Send it?', evS: '', ch: [] })) } as unknown as Parameters<typeof viewThread>[9];
  const html = viewThread(t, {}, '', undefined, false, null, undefined, '', '', asks);
  assert.match(html, /data-a="pinok" data-id="t1">Allow<.*1 more for this project/s);
  assert.doesNotMatch(viewThread({ ...t, thread: { id: 'thr_2', n: 'Side', who: [] } } as unknown as typeof t, {}, '', undefined, false, null, undefined, '', '', asks), /class="pinc /);
});

// the screen button of a chat reads these two; without them a real server never shows it (only the test data answered)
test('the phone asks the server who is using Chrome and who is in the project', () => {
  assert.equal(maps.get!['shell.chrome']?.cap, 'computers.browser.profiles');
  assert.equal(maps.get!['shell.members']?.cap, 'projects.members.list');
});

test('Find: a screen called what was typed is offered first, and opens', async () => {
  const w = world({ 'search.query': () => ({ hits: [] }) });
  const r = (await w.p.get('phone.find', { q: 'web' })) as import('./types.ts').FindResult;
  assert.deepEqual(r.groups.map((g) => [g.kind, g.items.map((x) => x.t)]), [['Places', ['Websites']]]);
  assert.equal((r.groups[0]!.items[0]!.open as { kind: string }).kind, 'sites');
});
