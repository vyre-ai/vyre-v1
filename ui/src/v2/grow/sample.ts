// The sample set for "how the agents are getting better". The data is the prototype's (next-grow/grow.js). Reads no clock.
import type { SampleSet } from '../provider/types.ts';
import type { Grow, GrowAgent } from './types.ts';

const A: Record<string, GrowAgent> = {
  mira: { name: 'Mira', role: 'Builder', ask: 6,
    head: 'Mira asks you 6 times less than a month ago and gets it right the first time more often.',
    first: [81, 96], asks: [12, 2],
    sf: [81, 84, 87, 90, 93, 95, 96], sa: [12, 10, 8, 6, 4, 3, 2], 
    knows: [['Instantly', '14 tools', 'learn', 'instantly'], ['Outreach', 'The app Mira built', 'app', 'outreach'], ['Stripe', '5 tools', 'learn', 'stripe'], ['Google Calendar', '6 tools', 'learn', 'calendar']],
    skills: [['How we use Instantly', 'Written by Mira', 'skill', 'instantly-use'], ['Writing a first email', 'Written by Mira', 'skill', 'first-email'], ['Run the outreach desk', 'Written by Mira', 'skill', 'outreach-desk']],
    set: [['Reply watcher', 'Reads new replies every hour, so nobody has to ask.'], ['Bounce cleanup', 'Removes bounced addresses every night. 11 runs.']],
    rules: [['Dental clinics only.', '8 Dec'], ['Images under 20% of ad spend.', '3 Dec']],
    sum: 'Asks 6 times less than a month ago.' },
  otto: { name: 'Otto', role: 'Reviewer', ask: 3,
    head: 'Otto asks you 3 times less than a month ago and catches more before an email goes out.',
    first: [88, 97], asks: [9, 3],
    sf: [88, 90, 92, 94, 95, 96, 97], sa: [9, 8, 7, 6, 5, 4, 3], 
    knows: [['Instantly', '3 tools', 'learn', 'instantly'], ['Outreach', 'Reads its Replies queue', 'app', 'outreach'], ['Gmail', '4 tools', 'learn', 'gmail']],
    skills: [['Reading a reply', 'Written by Otto', 'skill', 'reading-a-reply']],
    set: [['Version reader', 'Reads every new email version before it can send.'], ['Price flag', 'Sends price questions to you, as your rule says.']],
    rules: [['A reply that asks about price goes to Jordan.', '1 Dec'], ['Never promise a discount.', '6 Dec']],
    sum: 'Reads faster and needs you less on replies.' },
  sage: { name: 'Sage', role: 'Research', ask: 5,
    head: 'Sage asks you 5 times less than a month ago and checks addresses right the first time more often.',
    first: [79, 94], asks: [14, 3],
    sf: [79, 82, 85, 88, 91, 93, 94], sa: [14, 12, 9, 7, 5, 4, 3], 
    knows: [['Findymail', '3 tools', 'learn', 'findymail'], ['Apollo', '5 tools', 'learn', 'apollo'], ['Customer replies', 'The app Sage built', 'app', 'customer-replies']],
    skills: [['Checking an address', 'Written by Sage', 'skill', 'checking-an-address']],
    set: [['New clinic search', 'Looks for new dental clinics every Monday.'], ['Risky address list', 'Keeps rejected addresses so nobody emails them.']],
    rules: [['Only clinics with an owner name.', '5 Dec'], ['Skip clinics that belong to a chain.', '9 Dec']],
    sum: 'Checks addresses without asking about each batch.' },
  rook: { name: 'Rook', role: 'Operations', ask: 5,
    head: 'Rook asks you 5 times less than a month ago and runs the night check on its own.',
    first: [83, 95], asks: [10, 2],
    sf: [83, 85, 88, 90, 92, 94, 95], sa: [10, 9, 7, 5, 4, 3, 2], 
    knows: [['Premium Inboxes', '3 routines', 'learn', 'premium'], ['Price watch', 'The app Rook built', 'app', 'price-watch'], ['Instantly', 'Reads inbox health', 'learn', 'instantly']],
    skills: [['Keeping inboxes healthy', 'Written by Rook', 'skill', 'inbox-health']],
    set: [['Night inbox check', 'Checks all 8 inboxes at 02:00 and writes the bounce rate down.'], ['Price page watcher', 'Reads 6 competitor pages every morning.']],
    rules: [['Never order an inbox without asking.', '1 Dec'], ['Stay at 8 inboxes.', '2 Dec']],
    sum: 'Runs the nightly check on its own.' },
};
const ORDER = ['mira', 'otto', 'sage', 'rook'];

const removed = new Set<string>();

export const sample: SampleSet = {
  'grow.board': () => {
    const agents = structuredClone(A);
    for (const k of Object.keys(agents)) agents[k]!.rules = agents[k]!.rules.filter((r) => !removed.has(k + ':' + r[0]));
    const g: Grow = { order: ORDER, agents, teamLead: 'Every agent asks you less than a month ago.' };
    return g;
  },
  'grow.removeRule': (input, h) => {
    const i = input as { agent: string; rule: string };
    removed.add(i.agent + ':' + i.rule);
    h.invalidate();
    return { ok: true };
  },
};
