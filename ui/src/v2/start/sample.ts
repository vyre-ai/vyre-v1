import type { SampleSet } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
// Sample data for the start surface: what prototypes/next-start/start.js showed (the example goals, the team, the apps a goal needs, the limits, a folder, a shared kit, an invite's messages, two people).
// It answers 'start.load'. Each call returns fresh objects, because the surface changes what it is given while a person works.

export function makeStartLoad() {
const EXAMPLES = ['Book 10 demo calls with clinic owners by 31 January', 'Get our cost per lead on Meta under $40', 'Answer every customer reply within 2 hours'];
const KINDS: Record<string, Dyn[][]> = {
  calls: [['instantly', 'Instantly', 'sends the emails', 'key', 6], ['findymail', 'Findymail', 'checks the addresses', 'key', 3], ['apollo', 'Apollo', 'finds the companies', 'in', 4]],
  meta: [['meta', 'Meta Ads', 'runs the ads', 'in', 5], ['analytics', 'Google Analytics', 'counts the leads', 'in', 3], ['sheets', 'Google Sheets', 'keeps the numbers', 'in', 2]],
  replies: [['gmail', 'Gmail', 'reads the replies', 'in', 3], ['zendesk', 'Zendesk', 'holds the tickets', 'key', 4], ['slack', 'Slack', 'hands things to people', 'in', 2]],
};
const TEAM: Record<string, string[]> = {
  mira: ['Mira', 'leads. She writes the first versions and runs the sending.'],
  sage: ['Sage', 'does the research. She finds the companies and checks the addresses.'],
  otto: ['Otto', 'reads everything before it goes out, and every reply that comes back.'],
  rook: ['Rook', 'keeps watch. He checks the inboxes every night at 02:00.'],
};
const OPTS: Record<string, Dyn> = {
  money: ['How much?', ['$20', '$30', '$40', '$50', '$60']],
  date: ['By when?', ['31 January', '28 February', '31 March', '30 April']],
  hours: ['How fast?', ['1 hour', '2 hours', '4 hours', '8 hours']],
  count: ['How many?', ['5', '10', '25', '50']],
};
const LIM: Record<string, Dyn> = {
  spend: ['How much may it spend?', ['$300', '$600', '$1,200']],
  emails: ['How many a day, from each inbox?', ['20', '40', '80']],
  ask: ['When does it ask you?', ['before the first send', 'before every send', 'only when stuck']],
};
const WHO = ['Google', 'Apple', 'Microsoft'];
const HIST = [['northwind-site', 61, 'Launch the new pricing page'], ['outreach', 48, 'Book demo calls with clinic owners'], ['billing-api', 33, 'Move invoices to the new billing service'], ['handbook', 27, 'Finish the customer handbook'], ['meta-ads', 17, 'Get cost per lead under $40'], ['support-bot', 11, 'Answer customer replies within 2 hours'], ['dotfiles', 8, 'Keep the shell setup tidy'], ['scratch', 6, 'Try ideas, no clear goal'], ['notes', 3, 'Collect reading notes']];
const KIT: Dyn | null = { sum: '3 screens, 2 loops, 1 skill, 1 table', reach: 'It reads 4 sites, writes one table and messages you. It cannot spend.', name: 'Price watch', by: 'Sam Ortiz', has: [['1 app', 'Price watch, 3 screens'], ['2 loops', 'Check prices every morning, tell me when one drops'], ['1 skill', 'Reading a competitor pricing page'], ['1 table', 'Prices, empty']], may: ['Read the pages you give it: your own site and 3 competitor sites.', 'Write to its own table, Prices.', 'Message you when a price drops. It cannot email anyone else or spend money.'] };
const HB: Record<string, Dyn> = {
  path: 'Documents/Handbook', name: 'Handbook', files: 42, looked: 5, about: 'A customer handbook, three drafts deep.',
  short: ['Writes 5 sections, fixes 2. About 2 hours.', 'One page on what changed. Then you decide.', 'Watches the folder. No writing.'],
  found: [['Draft 3', '9 of 14 sections written'], ['Drafts 1 and 2', 'older, 6 and 7 sections'], ['Outline', '14 sections planned'], ['2 sections', 'quote the old prices']],
  opts: [['Finish it from draft 3', 'I write the 5 missing sections and fix the 2 with old prices. About 2 hours of my time, one read from you.', 'Mira is writing the 5 missing sections'], ['Compare the three drafts first', 'You get one page on what changed between them, then you decide.', 'Mira is comparing the three drafts'], ['Keep it tidy for now', 'I watch the folder and tell you when something changes. No writing.', 'Mira is watching the folder']],
};
const PHS = ['Book 10 demo calls with clinic owners', 'Get our cost per lead under $40', 'Launch the new site by 6 January'];
const MSG = [
  ['mira', 'Mira', 'Yesterday 17:00', 'Version 3 is ready for your look. Replies to version 2 fell to 2%.'],
  ['otto', 'Otto', 'Yesterday 17:12', 'I read version 3 twice. It is short and clear. It waits for Jordan before it goes to 120 clinics.'],
  ['jordan', 'Jordan', 'Today 13:20', 'Mira, hold the send until I have looked at it tonight.'],
];
const PPL: Record<string, string[]> = { jordan: ['Jordan Lee', 'jordan@northwind.example'], sam: ['Sam Ortiz', 'sam@ortiz.example'] };
  /** the Space, who invited, and who is joining: the prototype's names; a real screen has its own or none */
  const SPACE: string = "Northwind", BY: string = "Jordan", YOU: string = "Priya";
  /** what only the prototype knows: the found AI account, a project's progress, what a first day measured */
  const DEMO: boolean = true, AI: string = 'Claude Max', AIS: string[] = ['Claude Max', 'ChatGPT Plus'];
  const CARD: Dyn | null = { title: 'Book 10 demo calls', done: 3, of: 10 };
  const LAND: Dyn | null = { found: '1,240 clinics found, 412 fit', done: 9, of: 14 };
  const SUM: Dyn | null = { sessions: 214, folders: 9 };
  const LATER: Dyn | null = { server: 'A server in the US, from $6 a month', disk: 'The disk is half full.' };
  return { DEMO, AI, AIS, CARD, LAND, SUM, LATER, SPACE, BY, YOU, EXAMPLES, KINDS, TEAM, OPTS, LIM, WHO, HIST, KIT, HB, PHS, MSG, PPL };
}
export type StartLoad = ReturnType<typeof makeStartLoad>;

/** The sample set: every query of queries.ts. The set-up screen is ready at once and a new device is never approved by itself. */
export const sample: SampleSet = {
  "start.load": () => makeStartLoad(),
  "start.setup": { ready: true },
  "start.device": { approved: false },
  "start.options": { name: "Walk Law", password: true, github: true, unclaimed: false },
  "start.sign-in": { ok: true },
  "start.claim": { recoveryCode: "DEVA-KM3W-DYGZ-3Q8F" },
  "start.claim-done": { ok: true },
};

/** Start with nothing answered: plain examples, and no invented people, team, apps, folder, kit, history, numbers or messages. */
export function emptyStart(): StartLoad {
  const b = makeStartLoad();
  b.DEMO = false;
  b.AI = "";
  b.AIS = [];
  b.CARD = b.LAND = b.SUM = b.LATER = b.KIT = null;
  b.SPACE = "";
  b.BY = "";
  b.YOU = "";
  b.EXAMPLES = ["Answer every customer reply the same day", "Plan the work for next week", "Tell me when a page I follow changes"];
  b.PHS = [...b.EXAMPLES];
  b.TEAM = {};
  b.KINDS = { calls: [], meta: [], replies: [] };
  b.HB = { path: "", found: [], opts: [], short: [] };
  b.HIST = [];
  b.MSG = [];
  b.PPL = { jordan: ["you", ""], sam: ["", ""] };
  return b;
}
