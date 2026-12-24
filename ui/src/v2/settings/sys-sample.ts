import type { Dyn } from "./dyn.ts";
// Sample data for the system views (AI accounts, Network, Storage, Performance, Computers): what prototypes/next-sys/sys.js showed. Answers 'sys.load'.
// Each call returns fresh objects, because the surface changes what it is given while a person works.

export function makeSysLoad() {
const SPACE: string = 'Northwind';
const ACCTS: Record<string, Dyn> = {
  cw: { id: 'cw', n: 'Claude Work', kind: 'sub', pct: 64, sub: '64% of this session, resets 18:00', runs: ['mira', 'rook'], models: ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'], signed: '1 December, 09:12', meter: ['This session 64%, resets 18:00', 'This week 41%'], who: 'jordan' },
  cp: { id: 'cp', n: 'Claude Personal', kind: 'sub', pct: 38, sub: '38% of the week, resets Monday', runs: ['sage'], models: ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'], signed: '1 December, 09:14', meter: ['This week 38%, resets Monday'] },
  gp: { id: 'gp', n: 'ChatGPT Plus, through Codex', kind: 'sub', pct: 22, sub: '22% of the week, resets Sunday', runs: ['otto'], models: ['GPT-5', 'GPT-5 Codex'], signed: '2 December, 18:30', meter: ['This week 22%, resets Sunday'] },
  ok: { id: 'ok', n: 'OpenAI key', kind: 'key', pct: 28, right: '$14', sub: '$14 of a $50 limit this month', runs: [], models: ['GPT-5', 'GPT-5 mini'], signed: '4 December, 10:05', meter: ['$14 of $50 this month', 'Used when a subscription cannot take a task'] },
};
const MORE: Record<string, Dyn> = {
  gm: { id: 'gm', n: 'Gemini key', kind: 'key', pct: 0, right: '$0', sub: 'Used for long documents and pictures', used: 'Reading long documents and looking at pictures, when an agent asks for it.', runs: [], models: ['Gemini Pro', 'Gemini Flash'], signed: '6 December, 11:20', meter: ['$0 this month'] },
  xa: { id: 'xa', n: 'xAI key', kind: 'key', pct: 0, right: '$0', sub: 'Used for quick research when others are full', used: 'Quick research, and as a place to continue when the first accounts are full.', runs: [], models: ['Grok'], signed: '6 December, 11:24', meter: ['$0 this month'] },
  or: { id: 'or', n: 'OpenRouter key', kind: 'key', pct: 4, right: '$2', sub: 'Used for any other model, by name', used: 'Any other model an agent names. One key reaches them all.', runs: [], models: ['Any model OpenRouter lists'], signed: '6 December, 11:31', meter: ['$2 of a $20 limit this month'] },
  lm: { id: 'lm', n: 'Local model', kind: 'local', pct: 0, right: 'Free', sub: 'On this Mac, at localhost:11434', used: 'Private work that must not leave this computer.', runs: [], models: ['Llama 3 (8B)'], signed: '8 December, 16:02', meter: ['No limit. It runs on this Mac.'], see: 'Everything it is given. It never leaves this Mac.' },
};
const RUN: Record<string, Dyn> = { mira: ['Mira', 'Writing the emails for Book 10 demo calls', 'goal', 'calls'], rook: ['Rook', 'The nightly inbox check', 'goal', 'calls'], sage: ['Sage', 'Checking 94 new emails', 'goal', 'calls'], otto: ['Otto', 'Reading version 3 of the email', 'goal', 'calls'] };
const DEVICES = [
  { id: 'jm', n: 'Jordan’s MacBook', ic: 'laptop', how: 'Same network', note: 'On the same network as the Mac mini. The fastest way.', last: 'Here now' },
  { id: 'jp', n: 'Jordan’s iPhone', ic: 'phone', how: 'Direct', note: 'A direct link, encrypted from the phone to the Mac mini.', last: 'Here now' },
  { id: 'pm', n: 'Priya’s MacBook', ic: 'laptop', how: 'Direct', note: 'A direct link, encrypted from the laptop to the Mac mini.', last: 'Here now' },
  { id: 'sp', n: 'Sam’s iPhone', ic: 'phone', how: 'Through Vyre', note: 'This network blocks direct links. Still private; nothing is stored on the way.', last: 'Here now' },
];
const KEPT = [
  { id: 'chats', n: 'Chats and sessions', size: '1.1 GB', note: 'Every message and session since 1 December.' },
  { id: 'act', n: 'Activity and decisions', size: '84 MB', note: 'Every action, every question asked of you, and what you chose.' },
  { id: 'rec', n: 'Records', size: '210 MB', open: { kind: 'tool', id: 'records' } },
  { id: 'files', n: 'Files', size: '12.4 GB', open: { kind: 'tool', id: 'files' } },
];
const FAILS = [
  { id: 'f1', n: 'Instantly call failed three times', when: 'Tuesday 9 December, 09:41', size: '212 KB', until: '8 January', lines: ['09:36:12  Add leads to a campaign  ok', '09:41:02  Add leads to a campaign  error 429', '09:41:05  retry 1 of 3  error 429', '09:41:11  retry 3 of 3  error 429', '09:41:58  Mira stopped and asked for the new reference'] },
  { id: 'f2', n: 'Premium Inboxes page changed', when: 'Monday 8 December, 02:03', size: '148 KB', until: '7 January', lines: ['02:02:40  Check inbox health  step 2 of 5', '02:03:01  button “Inboxes” not found', '02:03:04  Rook looked again, found “Mailboxes”', '02:03:09  routine repaired, replay ok'] },
  { id: 'f3', n: 'Sam’s iPhone lost its direct link', when: 'Friday 5 December, 15:12', size: '64 KB', until: '4 January', lines: ['15:11:48  direct link timed out', '15:11:52  switched to Vyre relay', '15:11:53  caught up 31 events'] },
];

  return { SPACE, SAMPLE: true as boolean, UNREAD: false as boolean, ACCTS, MORE, RUN, DEVICES, KEPT, FAILS };
}
export type SysLoad = ReturnType<typeof makeSysLoad>;
