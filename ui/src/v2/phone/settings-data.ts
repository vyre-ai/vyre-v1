// Sample data for Settings: the desktop's page of sentences (next-settings/settings.js), at phone size. Built from the current values so a change shows at once.
import type { Block, Choice, Seg, Settings, SettingsPart } from './types.ts';

export const DEFAULTS: Record<string, string> = {
  'k-files': 'Studio Mac mini disk', 'k-back': 'Backblaze B2', 'k-pack': 'Studio Mac mini disk', 'm-day': 'Claude Sonnet 5.5', 'm-hard': 'Claude Opus 5.5', 'm-quick': 'Claude Haiku 5.5',
  'pr-look': 'Match my phone', 'no-need': 'Phone and email', 'no-sum': 'Every morning at 08:00', 'no-away': '15 minutes', 'se-step': 'Authenticator app', 'se-lock': 'After 1 hour away',
  'ge-zone': 'Pacific Time', 'ge-week': 'Monday', 'tg-budget': 'on', 'tg-tell': 'on', dial: 'mile', renewed: 'no',
};
const MENUS: Record<string, [string, string[]]> = {
  'k-files': ['Files are kept on', ['Studio Mac mini disk']],
  'k-back': ['Backs up every night to', ['Backblaze B2', 'Studio Mac mini disk']],
  'k-pack': ['Packed history lives on', ['Studio Mac mini disk']],
  'm-day': ['Everyday work uses', ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'Claude Haiku 5.5', 'GPT-5']],
  'm-hard': ['Hard thinking uses', ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'GPT-5']],
  'm-quick': ['Quick checks use', ['Claude Haiku 5.5', 'Claude Sonnet 5.5', 'GPT-5 mini']],
  'pr-look': ['It looks', ['Match my phone', 'Light', 'Dark']],
  'no-need': ['Urgent asks reach you by', ['Phone and email', 'Phone only', 'Email only', 'Nothing']],
  'no-sum': ['A summary', ['Every morning at 08:00', 'Every evening', 'Never']],
  'no-away': ['Away starts after', ['15 minutes', '30 minutes', '1 hour', 'Never']],
  'se-step': ['A second step by', ['Authenticator app', 'Text message', 'Off']],
  'se-lock': ['Vyre locks', ['After 1 hour away', 'After 8 hours away', 'Never']],
  'ge-zone': ['Northwind runs in', ['Pacific Time', 'Eastern Time', 'London', 'Berlin']],
  'ge-week': ['The week starts on', ['Monday', 'Sunday']],
  dial: ['How often agents check in', ['step', 'mile', 'stuck']],
};
const DIAL: Record<string, [string, string]> = { step: ['Every step', 'Agents check in before each step.'], mile: ['At milestones', 'Agents check in when a stage of a goal is done.'], stuck: ['Only when stuck', 'Agents carry on and ask when they cannot.'] };
const ACCTS: Array<[string, string, number]> = [['Claude Work', '64% of this session, resets 18:00', 64], ['Claude Personal', '38% of the week, resets Monday', 38], ['ChatGPT Plus, through Codex', '22% of the week, resets Sunday', 22], ['OpenAI key', '$14 of a $50 limit this month', 28]];
const INTEG: Array<{ id: string; job: string; who: string; sub: string; used: string; may: string; warn?: boolean }> = [
  { id: 'send', job: 'Sending email', who: 'Resend', sub: 'Mail sent from updates.northwind.example', used: 'Today 13:20', may: 'Every agent' },
  { id: 'email', job: 'Reading your email', who: 'Google', sub: 'Jordan and Priya signed in', used: 'Today 13:42', may: 'Jordan and Priya, each on their own mail' },
  { id: 'phone', job: 'Phone and text', who: 'Twilio', sub: 'One number, +1 555 010 0142', used: 'Yesterday 17:05', may: 'Mira and Rook' },
  { id: 'voice', job: 'Voice', who: 'ElevenLabs', sub: 'Used for calls and read-aloud', used: 'Tue 14:30', may: 'Mira' },
  { id: 'pay', job: 'Payments', who: 'Stripe', sub: 'The key expires in 6 days', used: 'Today 09:02', may: 'Jordan only', warn: true },
  { id: 'cal', job: 'Calendar', who: 'Google', sub: 'Three calendars', used: 'Today 13:30', may: 'Every agent' },
];

export function buildSettings(v: Record<string, string>): Settings {
  const val = (id: string): string => v[id] ?? DEFAULTS[id] ?? '';
  const w = (label: string, to: string, am?: boolean): Seg => ({ w: label, to, ...(am ? { am } : {}) });
  const ch = (id: string): Seg => ({ w: id === 'dial' ? (DIAL[val(id)]?.[0] ?? val(id)) : val(id), choice: id });
  const renewed = val('renewed') === 'yes';
  const tg = (id: string): Seg => ({ w: val(id), toggle: id });
  const p = (segs: Seg[], o: { grey?: boolean; am?: boolean } = {}): Block => ({ k: 'p', segs, ...o });

  const space: Seg[][] = [
    ['Runs on ', w('Studio Mac mini', 'servers'), ' and ', w('Jordan’s MacBook', 'servers'), '. Both fine.'],
    ['Keeps files on ', w('this disk', 'storage'), ', 96 GB free, and backs up every night to ', w(val('k-back') === 'Studio Mac mini disk' ? 'this disk' : val('k-back'), 'storage'), '.'],
    ['Agents think with ', w('Claude Work', 'ai'), ', then ', w('Claude Personal', 'ai'), ', then ', w('ChatGPT Plus', 'ai'), '. ', w('41% of this week', 'ai'), ' used.'],
    ['Sends email through ', w('Resend', 'integrations'), ', texts through ', w('Twilio', 'integrations'), ', speaks with ', w('ElevenLabs', 'integrations'), ', takes payments with ', w('Stripe', 'integrations'), ...(renewed ? [] : [' (its key ', w('expires in 6 days', 'integrations', true), ')']), '.'],
    ['Agents ask before ', w('the first send of something new', 'permissions'), ', ', w('money over a budget', 'permissions'), ', and ', w('anything that cannot be undone', 'permissions'), '.'],
    [w('3 people', 'members'), ': Jordan owns it, Priya is an ', w('admin', 'members'), ', Sam is a ', w('member', 'members'), '. ', w('4 agents', 'members'), '.'],
    ['Everything done is in the ', w('audit log', 'audit'), '.'],
  ];
  const you: Seg[][] = [
    ['You are ', w('Jordan Lee', 'profile'), ', signed in on ', w('this phone', 'security'), ' and ', w('a Mac', 'security'), '.'],
    ['Vyre reaches you as asks come, on this phone and by ', w('email after 20 minutes', 'notifications'), '.'],
    ['It looks the way ', { w: 'you set it', to: 'customize' }, '.'],
    ['You sign in with ', w('Google and a passkey', 'security'), '.'],
  ];

  const parts: Record<string, SettingsPart> = {
    general: { title: 'Northwind', blocks: [p(['Northwind runs in ', ch('ge-zone'), '. The week starts on ', ch('ge-week'), '.']), p(['Northwind has 3 people and 4 agents.'], { grey: true })] },
    servers: { title: 'Computers', blocks: [p([{ w: 'Studio Mac mini', sub: 'srv' }, ' is the main computer. It is always on and runs Vyre, Mira, Sage, Otto and Rook.']), p(['Jordan’s MacBook helps when awake.']), p(['Vyre spreads agents’ computers across servers by itself. ', { w: 'Add a server', sub: 'adds' }, '.'], { grey: true })] },
    storage: { title: 'Storage and backup', blocks: [p(['Files are kept on ', ch('k-files'), ', 96 GB free.']), p(['Backs up every night to ', ch('k-back'), '.']), p(['Packed history lives on ', ch('k-pack'), '.']), p(['Google Drive and OneDrive are mounted as drives.'], { grey: true })] },
    ai: { title: 'AI accounts', blocks: [...ACCTS.flatMap(([n, s, pct], i): Block[] => [p([`${i === 0 ? 'First' : i === 3 ? 'Last' : 'Then'}: ${n}, ${s.charAt(0).toLowerCase()}${s.slice(1)}.`]), { k: 'gauge', pct }]), p(['When one is full, work continues on the next.'], { grey: true }), p(['Everyday work uses ', ch('m-day'), ', hard thinking ', ch('m-hard'), ', quick checks ', ch('m-quick'), '. Agents pick by the task unless you choose.']), p(['A goal stops at its budget: ', tg('tg-budget'), '. Vyre tells you at 85% of a plan: ', tg('tg-tell'), '.'])] },
    integrations: { title: 'Email and texts', blocks: [...INTEG.map((x): Block => ({ k: 'row', n: x.job, l: x.who, ...(x.warn && !renewed ? { am: 'Its key expires in 6 days' } : {}), sub: 'int-' + x.id })), p(['Your agents learned 8 apps. They also use 3 MCP servers.'], { grey: true })] },
    permissions: { title: 'Approvals', blocks: [{ k: 'h', t: 'Always asked' }, ...['The first send of something new', 'Money over a budget', 'Anything that cannot be undone'].map((t): Block => p([t])), { k: 'h', t: 'How often agents check in' }, p([ch('dial')])] },
    members: { title: 'Team', blocks: [p(['Jordan Lee, Owner. jordan@northwind.example']), p(['Priya Nair, Admin. priya@northwind.example']), p(['Sam Ortiz, Member. sam@northwind.example']), p(['Invite someone by ', { w: 'email or link', act: 'copylink' }, '.'], { grey: true }), { k: 'h', t: 'Agents' }, p(['Mira writes and sends the outreach.']), p(['Otto reads and checks the work.']), p(['Sage keeps the inbox in order.']), p(['Rook runs the nightly checks.'])] },
    audit: { title: 'Audit log', blocks: [p(['1,284 actions this week. Every one is kept.'], { grey: true }), p(['13:42  Mira sent 12 emails for Book 10 demo calls']), p(['13:20  Sage filed 94 emails']), p(['11:48  Rook ran the inbox check, nothing new']), p(['09:02  Priya changed Sam’s role to Member']), p([{ w: 'Earlier days, and every act with its cost', to: 'activity' }])] },
    profile: { title: 'Profile', blocks: [p(['You are Jordan Lee. jordan@northwind.example. Owner of Northwind.']), p(['It looks ', ch('pr-look'), '. ', { w: 'Customize', to: 'customize' }, '.'], { grey: true })] },
    notifications: { title: 'Notifications', blocks: [p(['Urgent asks reach you by ', ch('no-need'), '.']), p(['Everything else waits in the app.'], { grey: true }), p(['A summary ', ch('no-sum'), '.']), p(['Away starts after ', ch('no-away'), ' without you on your computer.'])] },
    security: { title: 'Security', blocks: [p(['You sign in with Google and a passkey.']), p(['A second step by ', ch('se-step'), '.']), p(['Vyre locks ', ch('se-lock'), '.']), p(['Signed in on this phone and a Mac.'], { grey: true })] },
  };

  const subs: Record<string, SettingsPart> = {};
  for (const x of INTEG)
    subs['int-' + x.id] = { title: x.job, blocks: [p([`${x.who}. ${x.sub}.`]), p([`Last used ${x.used}. May use it: ${x.may}.`], { grey: true }), ...(x.warn && !renewed ? [p(['Its key expires in 6 days. ', { w: 'Renew', act: 'renew' }], { am: true })] : [])] };
  subs['adds'] = { title: 'Add a server', blocks: [p(['A computer you own. Paste one line in its Terminal.']), p(['A cloud server. Vyre rents one, you pick the size.']), p(['A server you already rent. Give its address and a key.'])] };
  subs['srv'] = { title: 'Studio Mac mini', blocks: [p(['The main computer. Always on.'])] };

  const choices: Record<string, Choice> = {};
  for (const [id, [title, opts]] of Object.entries(MENUS))
    choices[id] = id === 'dial' ? { title, current: val(id), options: opts.map((o) => ({ v: o, t: DIAL[o]?.[0] ?? o, s: DIAL[o]?.[1] ?? '' })) } : { title, current: val(id), options: opts.map((o) => ({ v: o })) };
  return { space, you, parts, choices, subs };
}
