// The sample set for "what a project is made of". The data is the prototype's (next-make/make.js). Reads no clock: the set-up moves only when `make.replay` and `make.tick` are asked.
import type { SampleSet } from '../provider/types.ts';
import type { KindRow, Part, PartItem, Setup } from './types.ts';

const GOAL = 'Book 10 demo calls with clinic owners by 31 January';
const PARTS: Part[] = [
  { k: 'goal', n: 1, name: 'Goal', sum: 'Book 10 demo calls by 31 January', items: [[GOAL, '3 of 10 booked', 'goal', 'calls']] },
  { k: 'agents', n: 4, name: 'Agents', sum: 'Mira, Sage, Otto, Rook', items: [['Mira', 'Builder, leads the goal', 'agent', 'mira'], ['Sage', 'Research, finds and checks', 'agent', 'sage'], ['Otto', 'Reviewer, reads before sending', 'agent', 'otto'], ['Rook', 'Operations, nightly checks', 'agent', 'rook']] },
  { k: 'tasks', n: 4, name: 'Tasks', sum: 'One for each agent, right now', items: [['Checking 94 new emails', 'Sage, step 6 of 10', 'agent', 'sage'], ['Reading version 3 of the email', 'Otto, step 2 of 5', 'agent', 'otto'], ['Waiting for your OK to send version 3', 'Mira', 'agent', 'mira'], ['Inbox check', 'Rook, asleep until 02:00', 'agent', 'rook']] },
  { k: 'tools', n: 31, name: 'Tools', sum: 'Instantly 14, Findymail 3, Apollo 5, Premium Inboxes 3, Google Calendar 6', items: [['Instantly', '14 tools, API', 'learn', 'instantly'], ['Findymail', '3 tools, API', 'learn', 'findymail'], ['Apollo', '5 tools, API', 'learn', 'apollo'], ['Premium Inboxes', '3 routines, in Rook’s Chrome', 'learn', 'premium'], ['Google Calendar', '6 tools, MCP server', 'learn', 'calendar']] },
  { k: 'skills', n: 6, name: 'Skills', sum: 'How we use Instantly, Writing a first email, Reading a reply and 3 more', items: [['How we use Instantly', 'Mira'], ['Writing a first email', 'Mira'], ['Reading a reply', 'Otto'], ['Checking an address', 'Sage'], ['Keeping inboxes healthy', 'Rook'], ['Run the outreach desk', 'Mira']].map((x): PartItem => [x[0] ?? '', x[1] ?? '', 'ledger', 'lessons']) },
  { k: 'records', n: 1, name: 'Records', sum: 'Leads, 318 rows', items: [['Leads', '318 rows', 'tool', 'records']] },
  { k: 'files', n: 3, name: 'Files', sum: 'The three email versions', items: [['Email version 1', 'First draft', 'tool', 'files'], ['Email version 2', 'Replies fell to 2%', 'tool', 'files'], ['Email version 3', 'Waiting for your OK', 'tool', 'files']] },
  { k: 'loops', n: 4, name: 'Automations', sum: 'Daily report, Inbox check, Reply watcher, Bounce cleanup', items: [['Daily report', 'Every day at 17:00, Mira', 'running', 'mira'], ['Inbox check', 'Every night at 02:00, Rook', 'running', 'rook'], ['Reply watcher', 'Every hour, Mira', 'running', 'mira'], ['Bounce cleanup', 'Every night, 11 runs', 'running', 'mira']] },
  { k: 'views', n: 1, name: 'Views', sum: 'Outreach, 4 screens', items: [['Outreach', 'Pipeline, Leads, Replies, Numbers', 'app', 'outreach']] },
];
const GUARDS: Part[] = [
  { k: 'secrets', n: 5, name: 'Secrets', sum: 'What this project may reach, kept in the Vault', items: [['Instantly key', 'API', 'vault', 'instantly'], ['Findymail key', 'API', 'vault', 'findymail'], ['Apollo key', 'API, search only', 'vault', 'apollo'], ['Premium Inboxes login', 'Rook’s Chrome', 'vault', 'premium'], ['Google Calendar access', 'MCP server', 'vault', 'calendar']] },
  { k: 'asks', n: 2, name: 'Asks', sum: 'Always held for you', items: [['The first send of each new email version', 'Held', 'goal', 'calls'], ['Anything over $600', 'Held', 'goal', 'calls']] },
];

const KINDS: KindRow[] = [
  ['Agent', 'Who works. A teammate with a role, a face and a limit on what it may do.', 'Mira, who builds and runs the sending.'],
  ['Goal', 'What it is all for. A number, a date, a budget and a team.', 'Book 10 demo calls with clinic owners by 31 January.'],
  ['Task', 'One unit of work, owned by one agent, with a place in a plan.', 'Checking 94 new emails.'],
  ['Tool', 'How an agent acts in the world: an API call, an MCP tool or a routine in its own Chrome.', 'Instantly’s send tool.'],
  ['Skill', 'What an agent knows how to do, written down so any agent in the Space can use it.', 'How we use Instantly.'],
  ['Record', 'Information kept in tables, with rows an agent or a person can change.', 'Leads, 318 rows.'],
  ['File', 'A document, image or export that belongs to the work.', 'Email version 3.'],
  ['Automation', 'When something happens without being asked: on a schedule, on an event, or by watching.', 'Check every inbox at 02:00.'],
  ['View', 'What people see: a screen an agent made for the work.', 'Outreach, the app Mira built.'],
];
const KGUARD: KindRow[] = [
  ['Secret', 'What an agent may reach. Keys and logins stay in the Vault, never in the work.', 'The Instantly key.'],
  ['Ask', 'When a person decides. An agent stops here and waits.', 'Send version 3 to 120 dental clinics?'],
];

interface Step {
  ag: string;
  dur: number;
  n?: number;
  act: (k: number) => string;
  done: string;
}
const STEPS: Step[] = [
  { ag: 'mira', dur: 1.2, act: () => 'Putting the team together.', done: 'Team: Mira leads, with Sage, Otto and Rook.' },
  { ag: 'mira', dur: 4.5, n: 14, act: (k) => `Learning Instantly, ${k} of 14 tools tried.`, done: 'Learned Instantly, 14 tools.' },
  { ag: 'rook', dur: 3.2, n: 3, act: (k) => `Learning Premium Inboxes in Rook’s Chrome, ${k} of 3 routines.`, done: 'Learned Premium Inboxes in Rook’s Chrome, 3 routines.' },
  { ag: 'sage', dur: 1.6, act: () => 'Making the Leads table.', done: 'Made the Leads table.' },
  { ag: 'mira', dur: 4, n: 4, act: (k) => `Building Outreach, ${k} of 4 screens.`, done: 'Built Outreach, 4 screens.' },
  { ag: 'mira', dur: 3, n: 4, act: (k) => `Setting up automations, ${k} of 4.`, done: 'Set up 4 automations.' },
  { ag: 'otto', dur: 3, n: 5, act: (k) => `Rehearsal: ${k} of 5 emails to you.`, done: 'Rehearsal: 5 emails to you.' },
];
const GAP = 1.5;
const READY_AT = 12.4;
const READY = 'Ready. First report at 17:00.';

/** The set-up `t` seconds in. 'still' stops at "Building Outreach, 2 of 4 screens"; 'done' is finished. */
export function setupAt(t: number, mode: 'live' | 'still' | 'done' = 'live'): Setup {
  const steps = STEPS.map((s, i) => {
    if (mode === 'done') return { ag: s.ag, state: 'done' as const, text: s.done };
    if (mode === 'still') {
      if (i < 4) return { ag: s.ag, state: 'done' as const, text: s.done };
      if (i === 4) return { ag: s.ag, state: 'working' as const, text: s.act(2) };
      return { ag: s.ag, state: 'waiting' as const, text: '' };
    }
    const a = i * GAP;
    const f = (t - a) / s.dur;
    if (t < a) return { ag: s.ag, state: 'waiting' as const, text: '' };
    if (f >= 1) return { ag: s.ag, state: 'done' as const, text: s.done };
    return { ag: s.ag, state: 'working' as const, text: s.act(s.n ? Math.min(s.n - 1, Math.floor(f * s.n)) : 0) };
  });
  const all = steps.every((s) => s.state === 'done');
  const ready = all && (mode !== 'live' || t >= READY_AT);
  return { goal: GOAL, steps, ready, readyText: READY };
}

/** The set-up clock of the sample. Null: the set-up is already finished. "Watch it again" starts it at 0 and `make.tick` moves it on (a test or the harness drives it; nothing here reads the system clock). */
let clock: number | null = null;

export const sample: SampleSet = {
  'make.made': { lead: 'Nothing here was built for cold email. Mira used the standard parts.', parts: PARTS, guards: GUARDS },
  'make.kinds': { lead: 'Nine parts and two guards. Every project is made of them.', parts: KINDS, guards: KGUARD },
  'make.setup': (input) => {
    const mode = (input as { mode?: 'live' | 'still' | 'done' } | undefined)?.mode ?? 'live';
    if (mode !== 'live') return setupAt(0, mode);
    return clock === null ? setupAt(0, 'done') : setupAt(clock, 'live');
  },
  'make.replay': (_input, h) => {
    clock = 0;
    h.invalidate();
    return { ok: true };
  },
  'make.tick': (input, h) => {
    clock = (clock ?? 0) + Number((input as { sec?: number } | undefined)?.sec ?? 1.5);
    h.invalidate();
    return { ok: true };
  },
  'make.change': { ok: true },
};
