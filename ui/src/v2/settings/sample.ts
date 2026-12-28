import type { SampleSet } from "../provider/types.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { sampleUsage } from "./usage-sample.ts";
import type { Dyn } from "./dyn.ts";
// Sample data for the settings surface: what the prototype showed (prototypes/next-settings/settings.js). It answers 'settings.load' and nothing else.
// Each call returns fresh objects, because the surface changes what it is given while a person works.

export function makeSettingsLoad() {
/** the workspace's own name */
const SPACE: string = 'Northwind';
const GROUPS = [
  { id: 'you', label: 'You', items: [['profile', 'Profile'], ['preferences', 'Preferences'], ['notifications', 'Notifications'], ['security', 'Security']] },
  { id: 'space', label: 'Northwind', items: [['general', 'General'], ['members', 'Members'], ['ai', 'AI models'], ['servers', 'Servers'], ['storage', 'Storage'], ['integrations', 'Integrations'], ['permissions', 'Permissions'], ['audit', 'Audit log']] },
];
const NAME: Record<string, string> = {}; GROUPS.forEach((g: Dyn) => g.items.forEach(([id, n]: Dyn) => { NAME[id] = n; }));
const ORDER: string[] = ['home'].concat(...GROUPS.map((g: Dyn) => g.items.map((x: Dyn) => x[0])));

const BASE_SERVERS = [
  { id: 'mini', n: 'Studio Mac mini', ic: 'mini', sub: 'Main computer, always on', use: 31, spec: '8 cores, 16 GB', runs: ['Vyre', 'Mira', 'Sage', 'Otto', 'Rook'], awake: true },
  { id: 'mb', n: 'Jordan’s MacBook', ic: 'laptop', sub: 'Helps when awake', use: 0, spec: '10 cores, 32 GB', runs: [], awake: false },
];
const LOAD = [22, 24, 20, 18, 16, 15, 14, 16, 24, 34, 41, 38, 33, 36, 40, 44, 38, 31, 29, 33, 35, 30, 27, 31];
const SIZES = [['s', 'Small', '2 cores, 4 GB', '$9'], ['m', 'Medium', '4 cores, 8 GB', '$24'], ['l', 'Large', '8 cores, 16 GB', '$58']];
const PROVIDERS = ['Hetzner', 'DigitalOcean', 'AWS'];
const SETUP_LINES = ['Signed in.', 'Installed Vyre.', 'Moved Rook’s computer to it.', 'Ready.'];
const VAULT_KEYS = ['Backblaze key', 'AWS key', 'Cloudflare R2 key', 'Hetzner key'];
const INTEG = [
  { id: 'send', job: 'Sending email', who: 'Resend', sub: 'Mail sent from updates.northwind.example', alts: ['Resend', 'Postmark', 'Sendgrid'], used: 'Today 13:20', may: 'Every agent' },
  { id: 'email', job: 'Reading your email', who: 'Google', sub: 'Jordan and Priya signed in', note: 'Each person grants their own.', alts: ['Google', 'Microsoft'], used: 'Today 13:42', may: 'Jordan and Priya, each on their own mail' },
  { id: 'phone', job: 'Phone and text', who: 'Twilio', sub: 'One number, +1 555 010 0142', alts: ['Twilio', 'Telnyx'], used: 'Yesterday 17:05', may: 'Mira and Rook' },
  { id: 'voice', job: 'Voice', who: 'ElevenLabs', sub: 'Used for calls and read-aloud', alts: ['ElevenLabs', 'OpenAI voice'], used: 'Tue 14:30', may: 'Mira' },
  { id: 'pay', job: 'Payments', who: 'Stripe', sub: 'The key expires in 6 days', warn: true, alts: ['Stripe', 'Paddle'], used: 'Today 09:02', may: 'Jordan only', renew: true },
  { id: 'cal', job: 'Calendar', who: 'Google', sub: 'Three calendars', alts: ['Google', 'Microsoft'], used: 'Today 13:30', may: 'Every agent' },
  { id: 'web', job: 'Web search', who: 'Brave', sub: 'Plan: free', alts: ['Brave', 'Bing', 'Google'], used: 'Today 11:48', may: 'Every agent' },
  { id: 'login', job: 'Sign-in for members', who: 'Google or a password', sub: 'Members choose how to sign in', alts: ['Google or a password', 'Google only', 'Password only'], used: 'Today 08:15', may: 'Every member' },
];
const MCPS = [['Linear', 11], ['Notion', 9], ['Figma', 6]];
const ACCTS = [
  { n: 'Claude Work', sub: '64% of this session, resets 18:00', pct: 64 },
  { n: 'Claude Personal', sub: '38% of the week, resets Monday', pct: 38 },
  { n: 'ChatGPT Plus, through Codex', sub: '22% of the week, resets Sunday', pct: 22 },
  { n: 'OpenAI key', sub: '$14 of a $50 limit this month', pct: 28, right: '$14' },
];
const PEOPLE = [['jordan', 'Jordan Lee', 'jordan@northwind.example', 'Owner'], ['priya', 'Priya Nair', 'priya@northwind.example', 'Admin'], ['sam', 'Sam Ortiz', 'sam@northwind.example', 'Member']];
const ROLES = [['Owner', 'Everything, including billing and removing people.'], ['Admin', 'Manages members, servers and integrations.'], ['Member', 'Works with agents and everything they share.'], ['Guest', 'Sees only what is shared with them.']];
const DIAL = [['step', 'Every step', 'Agents check in before each step.'], ['mile', 'At milestones', 'Agents check in when a stage of a goal is done.'], ['stuck', 'Only when stuck', 'Agents carry on and ask when they cannot.']];
const ASKS = ['A first send', 'Money over budget', 'Anything that cannot be undone'];
const ALLOWED0 = ['Read your mail and calendar', 'Draft emails and documents', 'Search the web', 'Move work between servers'];
const MENUS: Record<string, Dyn> = {
  'k-files': ['Studio Mac mini disk'], 'k-back': ['Backblaze B2', 'Studio Mac mini disk'], 'k-pack': ['Studio Mac mini disk'],
  'm-day': ['Claude Sonnet', 'Claude Opus', 'Claude Haiku', 'GPT-5'], 'm-hard': ['Claude Opus', 'Claude Sonnet', 'GPT-5'], 'm-quick': ['Claude Haiku', 'Claude Sonnet', 'GPT-5 mini'],
  'pr-look': ['Match my Mac', 'Light', 'Dark'], 'pr-lang': ['English', 'Español', 'Deutsch', 'Français'], 'pr-time': ['24 hour', '12 hour'], 'pr-start': ['Last place I was', 'The Floor', 'Library'],
  'no-need': ['Phone and email', 'Phone only', 'Email only', 'Nothing'], 'no-done': ['Phone', 'Email', 'Nothing'], 'no-sum': ['Every morning at 08:00', 'Every evening', 'Never'], 'no-quiet': ['22:00 to 07:00', 'Off', '23:00 to 06:00'],
  'se-step': ['Authenticator app', 'Text message', 'Off'], 'se-lock': ['After 1 hour away', 'After 8 hours away', 'Never'],
  'ge-zone': ['Pacific Time', 'Eastern Time', 'London', 'Berlin'], 'ge-week': ['Monday', 'Sunday'],
  'pf-zone': ['Pacific Time', 'Eastern Time', 'London', 'Berlin'],
};
const DEF: Record<string, string> = { 'k-files': 'Studio Mac mini disk', 'k-back': 'Backblaze B2', 'k-pack': 'Studio Mac mini disk', 'm-day': 'Claude Sonnet', 'm-hard': 'Claude Opus', 'm-quick': 'Claude Haiku',
  'pr-look': 'Match my Mac', 'pr-lang': 'English', 'pr-time': '24 hour', 'pr-start': 'Last place I was', 'no-need': 'Phone and email', 'no-done': 'Email', 'no-sum': 'Every morning at 08:00', 'no-quiet': '22:00 to 07:00',
  'se-step': 'Authenticator app', 'se-lock': 'After 1 hour away', 'ge-zone': 'Pacific Time', 'ge-week': 'Monday', 'pf-zone': 'Pacific Time' };
const ROLEVAL = (id: Dyn) => 'role-' + id;
Object.assign(MENUS, { 'nt-when': ['as they come', 'twice a day'], 'nt-idle': ['5 minutes', '15 minutes', '30 minutes', 'never'], 'nt-sched': ['none', 'nights', 'nights and weekends', 'custom'], 'pf-pay': ['Northwind', 'me'], 'pf-teach': ['nothing', 'up to 5 notes a day', 'up to 20 notes a day', 'up to 50 notes a day'],
  'sg-how': ['Google or a password', 'Google only', 'your company login'], 'sg-step': ['not required', 'required for admins', 'required for everyone'],
  'po-ant': ['tables and files marked work', 'everything except what is marked client', 'nothing'], 'po-oai': ['nothing', 'tables and files marked work'],
  'po-models': ['every model in your accounts', 'Claude models only', 'Claude Sonnet and Haiku only'], 'po-net': ['browse and search the web', 'search only', 'stay offline'], 'po-mem': ['teach memory', 'never teach memory'],
  'cp-from': ['Northwind Labs', 'Personal'], 'ex-who': ['everything in Northwind', 'Jordan Lee’s data', 'Priya Nair’s data', 'Sam Ortiz’s data'], 'k-may': ['read tables', 'read and write tables', 'read files', 'run loops'],
  'tm-cc': ['everything Jordan can reach', 'one project at a time', 'read only'], 'tm-cu': ['everything Priya can reach', 'one project at a time', 'read only'] });
Object.assign(DEF, { 'nt-when': 'as they come', 'nt-idle': '15 minutes', 'nt-sched': 'nights', 'pf-pay': 'Northwind', 'pf-teach': 'up to 20 notes a day', 'sg-how': 'Google or a password', 'sg-step': 'required for admins', 'po-ant': 'tables and files marked work', 'po-oai': 'nothing',
  'po-models': 'every model in your accounts', 'po-net': 'browse and search the web', 'po-mem': 'teach memory', 'cp-from': 'Northwind Labs', 'ex-who': 'everything in Northwind', 'k-may': 'read tables', 'tm-cc': 'everything Jordan can reach', 'tm-cu': 'everything Priya can reach' });
const LICENSE: Dyn = { state: 'active', customer: 'Northwind', seats: 12, features: [], expiresAt: Date.UTC(2027, 11, 1, 0, 0), spaceKey: 'SPK-7F3A-91C2-D40E', sends: 'To activate and renew, your Space sends Vyre only four things: the license code, the Space’s public key, how many people it has, and the Vyre version. Vyre never sees anything about your work.', lastTry: { at: Date.UTC(2026, 11, 16, 3, 0), ok: true, text: 'Renewed.' } };
const TOOLS = [
  { id: 'cc', name: 'Claude Code', on: 'Jordan’s MacBook', last: 'Today 12:10', setupBy: 'Jordan Lee', setupExpiresAt: Date.UTC(2026, 11, 18, 9, 30), setupEnded: false },
  { id: 'cu', name: 'Cursor', on: 'Priya’s MacBook', last: 'Yesterday 16:40', setupBy: 'Priya Nair', setupExpiresAt: Date.UTC(2026, 11, 18, 8, 0), setupEnded: false },
  { id: 'cd', name: 'Claude Desktop', on: 'Jordan’s iMac', last: 'Mon 10:05', setupBy: 'Jordan Lee', setupExpiresAt: Date.UTC(2026, 11, 15, 10, 0), setupEnded: true },
  { id: 'wb', name: 'Windsurf', on: 'Sam’s laptop', last: 'Tue 14:30' },
];
Object.assign(MENUS, { 'tm-cd': ['everything Jordan can reach', 'one project at a time', 'read only'], 'tm-wb': ['everything Sam can reach', 'one project at a time', 'read only'] });
Object.assign(DEF, { 'tm-cd': 'everything Jordan can reach', 'tm-wb': 'everything Sam can reach' });
const LONG_PROJECTS = [['site', 'Website'], ['outreach', 'Outreach']];
const LT = ['after 200 steps', 'after 100 steps', 'after 500 steps', 'never'];
Object.assign(MENUS, { 'lt-space': LT, 'lt-p-site': ['as the Space does'].concat(LT), 'lt-p-outreach': ['as the Space does'].concat(LT) });
Object.assign(DEF, { 'lt-space': 'after 200 steps', 'lt-p-site': 'as the Space does', 'lt-p-outreach': 'as the Space does' });
const POL = ['po-ant', 'po-oai', 'po-models', 'po-net', 'po-mem'];
const REPOS = [['site', 'northwind/site', [['212', 'Fix the pricing table', 'Otto', '1 h'], ['209', 'New hero copy', 'Mira', 'Yesterday']]], ['outreach', 'northwind/outreach', [['31', 'Add a reply-rate chart', 'Otto', '3 d']]], ['docs', 'northwind/docs', [['7', 'Update the terms page', 'Sage', '4 d']]]];
const RMDATA = { priya: { n: 'Priya Nair', p: 4, l: 5, k: 2, to: ['you', 'Sam Ortiz'] }, sam: { n: 'Sam Ortiz', p: 3, l: 2, k: 1, to: ['you', 'Priya Nair'] } };
const NT_RULES = ['Waiting would cost something', 'Something is broken and still spending', 'Security', 'A person mentions or calls me', 'My own rules'];
const AIPROV = [{ n: 'Anthropic', sign: true, models: ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'] }, { n: 'OpenAI', sign: true, models: ['GPT-5', 'GPT-5 mini'] }, { n: 'Google', sign: true, models: ['Gemini Pro', 'Gemini Flash'] }, { n: 'xAI', models: ['Grok'] }, { n: 'OpenRouter', models: ['Every model OpenRouter lists'] }, { n: 'A compatible endpoint', addr: true, models: ['Found when tested'] }, { n: 'A local model', addr: true, local: true, models: ['Found when tested'] }];
  return { SPACE, SAMPLE: true as boolean, 
    LICENSE, ME: 'Jordan Lee', MEID: 'Jordan Lee', TOOLS, LONG_PROJECTS, GROUPS, NAME, ORDER, BASE_SERVERS, LOAD, SIZES, PROVIDERS, SETUP_LINES, VAULT_KEYS, INTEG, MCPS, ACCTS, PEOPLE, ROLES, DIAL, ASKS, ALLOWED0, MENUS, DEF, POL, REPOS, RMDATA, NT_RULES, AIPROV,
    ai: {
      order: ['cw', 'cp', 'gp', 'ok'],
      accts: {
        cw: { n: 'Claude Work', kind: 'Claude subscription', own: 'Yours', week: '41% this week', signed: '1 December', models: ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'] },
        cp: { n: 'Claude Personal', kind: 'Claude subscription', own: 'Yours', week: '38% this week', signed: '1 December', models: ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'] },
        gp: { n: 'ChatGPT Plus', kind: 'ChatGPT subscription', own: 'Yours', week: '22% this week', signed: '2 December', models: ['GPT-5', 'GPT-5 Codex'] },
        ok: { n: 'OpenAI key', kind: 'OpenAI key', own: 'Northwind’s', week: '$14 this month', signed: '4 December', models: ['GPT-5', 'GPT-5 mini'] },
      } as Record<string, Dyn>,
    },
    keys: [{ id: 'k1', n: 'Zapier flow', may: 'read tables', made: '3 Dec', used: 'Today 08:30' }, { id: 'k2', n: 'Nightly export script', may: 'read files', made: '9 Dec', used: 'Yesterday 02:10' }] as Dyn[],
    teams: [{ id: 'outreach', n: 'Outreach', m: ['priya', 'sam'] }, { id: 'leadership', n: 'Leadership', m: ['jordan', 'priya'] }] as Dyn[],
  };
}
export type SettingsLoad = ReturnType<typeof makeSettingsLoad>;

/** The sample set: every query of queries.ts, answered from what the prototype showed. A name set to null is read by the surface and has no sample answer (it falls back to the page's own). */
export const sample: SampleSet = {
  "settings.load": () => makeSettingsLoad(),
  "sys.load": () => makeSysLoad(),
  "usage.week": () => sampleUsage(),
  "settings.setup-set": { setup: true, expiresAt: Date.UTC(2026, 11, 19, 7, 0) },
  "settings.tools": null,
  "settings.license": () => ({ ...makeSettingsLoad().LICENSE, state: "active", notice: undefined }),
  "settings.license-activate": { ok: true },
  "settings.providers": null,
  "sys.accounts": null,
  "sys.talk": null,
  "settings.people": null,
  "settings.join-link": null,
  "settings.asking": null,
  "settings.roles": null,
  "settings.checkpoint": null,
  "settings.projects": null,
};
