// The sample provider: Friday 12 December, 13:45. Every query and action of queries.ts is answered here, so the surface renders fully from this alone.
// The data is the prototype's (next-run/run.js, the story in the round 7 brief). Standing trouble (limit, slept, cause, broke) is chosen by the start tokens the surface passes in `state`.
import { sample as share } from '../share/sample.ts';
import type { SampleSet } from '../provider/types.ts';
import type { Agent, Board, HistRow, Loop, Project, RestItem, Step, Steps, Tick } from './types.ts';

const NOW = 13 * 60 + 45;
/** Minutes after the window start (13:45 yesterday). */
const POS = (hm: string): number => {
  const [h = 0, m = 0] = hm.split(':').map(Number);
  const v = h * 60 + m;
  return v >= NOW ? v - NOW : v + 1440 - NOW;
};
const DAY = (hm: string): string => {
  const [h = 0, m = 0] = hm.split(':').map(Number);
  return h * 60 + m > NOW ? 'Thursday' : 'Today';
};
type TickText = string | string[] | ((t: string, i: number, n: number) => string);
const tk = (times: string[], fn: TickText): Tick[] =>
  times.map((t, i) => ({
    t,
    x: POS(t) / 1440,
    day: DAY(t),
    text: typeof fn === 'function' ? fn(t, i, times.length) : typeof fn === 'string' ? fn : (fn[i % fn.length] ?? ''),
  }));
const hourly = (): string[] => {
  const o: string[] = [];
  for (let i = 0; i < 24; i++) o.push(String((14 + i) % 24).padStart(2, '0') + ':00');
  return o;
};
const X = (t: string, s: string, o?: Partial<Step>): Step => ({ t, ex: 1, s, ...(o ?? {}) });
const AGT = (t: string, c: number, s: string, same: number, rule: string, exactText: string): Step => ({
  t,
  ex: 0,
  c,
  s,
  same,
  rule,
  exactText,
});

const PROJECTS: Project[] = [
  { id: 'calls', n: 'Book 10 demo calls', num: '3 of 10', lead: 'mira' },
  { id: 'ads', n: 'Cost per lead under $40 on Meta', num: '$52, was $71', lead: 'otto' },
  { id: 'web', n: 'New site live on 6 January', num: '4 of 9 tasks', lead: 'mira' },
  { id: 'ab', n: '15% more trial starts from pricing', num: '+9%, day 5 of 14', lead: 'mira' },
  { id: 'support', n: 'Customer replies in under 2 hours', num: '1 h 40 this week', lead: 'sage' },
  { id: 'inv', n: 'December invoices', num: '12 ready', lead: 'mira' },
  { id: 'tide', n: 'Partnership with Tidewater Group', num: 'Nothing due', lead: 'mira' },
  { id: 'space', n: 'Across Northwind', num: 'The whole Space', lead: 'rook' },
];
const HR = hourly();
const LOOPS: Loop[] = [
  { id: 'dr', p: 'calls', sum: '{Every day at 17:00|Every day at 17:00|Every weekday at 17:00|Every Monday at 09:00}, {Mira|Mira|Otto|Sage|Rook} writes Jordan a report on the goal.', steps: { list: [{ t: 'Read the {replies|replies|replies and opens} from Instantly', ex: 1, s: '0.4 s' }, { t: 'Read the bookings from Google Calendar', ex: 1, s: '0.3 s' }, { t: 'Count the leads in Leads', ex: 1, s: '0.1 s' }, { t: 'Ask {Mira|Mira|Otto|Sage|Rook} to write the report', ex: 0, c: 2, s: '0.6 s', same: 8, rule: 'write it the same way', exactText: 'Fill in the report template' }, { t: 'Send it to Jordan on Slack', ex: 1, s: '0.2 s' }] }, tl: 'Daily report', n: 'Writes the daily report', when: 'Every day 17:00', a: 'mira', last: '2 more interested, 1 booked', next: 'Today 17:00', uses: 'Leads and Instantly', ticks: tk(['17:00'], ['2 more interested, 1 booked']),
    batch: { head: 'Last run: 6 calls, 4 at once, 2 in order', calls: [['Read replies', 'Instantly', '0.4 s', 'once'], ['Count emails sent', 'Instantly', '0.4 s', 'once'], ['Read bookings', 'Google Calendar', '0.3 s', 'once'], ['Count leads', 'Leads', '0.1 s', 'once'], ['Write the report', 'Mira', '0.6 s', 'order'], ['Send it to Jordan', 'Slack', '0.2 s', 'order']] },
    hist: [['Thursday 17:00', '2 more interested, 1 booked'], ['Wednesday 17:00', '5 replies, 1 interested'], ['Tuesday 17:00', 'Version 2 sent to 120 clinics'], ['Monday 17:00', '3 clinics booked a look'], ['Sunday 17:00', 'Quiet day, 12 emails sent']] },
  { id: 'ic', p: 'calls', sum: '{Every night at 02:00|Every night at 02:00|Every night at 03:00}, Rook checks that all 8 sending inboxes are healthy.', steps: { list: [{ t: 'Sign in to Premium Inboxes with the login from the Vault', ex: 1, s: '2.0 s', mk: 'Exact, recorded' }, { t: 'Read each inbox\u2019s health', ex: 1, s: '3.1 s', mk: 'Exact, recorded' }, { t: 'If an inbox is {unhealthy|unhealthy|slow}, tell Jordan', ex: 1, s: '0.1 s' }, { t: 'Write the result to the activity record', ex: 1, s: '0.1 s' }] }, tl: 'Inbox check', n: 'Checks the sending inboxes', when: 'Every night 02:00', a: 'rook', last: '8 inboxes fine', next: 'Tonight 02:00', uses: 'The Premium Inboxes login', vault: true, ticks: tk(['02:00'], ['8 inboxes fine']),
    hist: [['Today 02:00', '8 inboxes fine'], ['Thursday 02:00', '8 inboxes fine'], ['Wednesday 02:00', '8 inboxes fine'], ['Tuesday 02:00', '8 inboxes fine'], ['Monday 02:03', 'Page changed, Rook found the new button. 8 inboxes fine']] },
  { id: 'rw', p: 'calls', spend: { total: '$26', by: [['Instantly', '$22'], ['OpenAI key', '$4']] }, sum: 'When a reply arrives, {Otto|Otto|Mira|Sage|Rook} reads it and drafts an answer.', steps: { list: [{ t: 'Read the reply', ex: 1, s: '0.2 s' }, { t: 'Ask {Otto|Otto|Mira|Sage|Rook} to sort it as interested, not now or a question', ex: 0, c: 2, s: '1.0 s', same: 31, rule: 'sort by the same few phrases', exactText: 'Sort the reply by its phrases' }, { t: 'If it asks about price, hold it for Jordan', ex: 1, s: '0.1 s' }, { t: 'Otherwise, draft an answer for {Otto|Otto|Mira} to check', ex: 1, s: '1.3 s', mk: 'Otto decides' }] }, tl: 'Reply watcher', n: 'Watches for replies', when: 'When a reply arrives', a: 'otto', last: 'Tidewater Clinic, 33 min ago', next: 'On the next reply', uses: 'Instantly', ev: true,
    ticks: tk(['14:20', '16:05', '19:40', '23:10', '09:12', '11:30', '13:12'], ['Harbor Family Dental replied. Otto drafted an answer.', 'Juniper Smiles replied. Otto drafted an answer.', 'Oakridge Dental replied. Otto drafted an answer.', 'Bluebird Orthodontics replied, not interested.', 'Westbrook Dental replied. Otto drafted an answer.', 'Lantern Hill Dental replied, interested.', 'Tidewater Clinic asked the price. Needs approval.']),
    hist: [['Today 13:12', 'Tidewater Clinic asked the price. Needs approval.'], ['Today 11:30', 'Lantern Hill Dental replied, interested'], ['Today 09:12', 'Westbrook Dental replied'], ['Thursday 23:10', 'Bluebird Orthodontics, not interested'], ['Thursday 19:40', 'Oakridge Dental replied']] },
  { id: 'bc', p: 'calls', spend: { total: '$18', by: [['Findymail', '$18']] }, sum: '{Every night at 03:00|Every night at 03:00|Every night at 02:00}, Rook removes bounced addresses from the lists.', tl: 'Bounce cleanup', n: 'Removes bounced addresses', when: 'Every night 03:00', a: 'rook', last: 'Removed 4', next: 'Tonight 03:00', uses: 'Leads', steps: { who: 'Rook', list: [{ t: 'Read the {bounced addresses|bounced addresses|bounced and risky addresses} from Instantly', ex: 1, s: '0.4 s' }, { t: 'Remove them from {Leads|Leads|every sending list}', ex: 1, s: '0.2 s' }, { t: 'Write the count to the activity record', ex: 1, s: '0.1 s' }] }, ticks: tk(['03:00'], ['Removed 4 bounced addresses']),
    hist: [['Today 03:00', 'Removed 4'], ['Thursday 03:00', 'Removed 2'], ['Wednesday 03:00', 'Removed 5'], ['Tuesday 03:00', 'Removed 1'], ['Monday 03:00', 'Removed 0']] },
  { id: 'fu', p: 'calls', spend: { total: '$38', by: [['Instantly', '$38']] }, long: true, sum: 'When {an email is sent|an email is sent|a reply arrives}, Mira waits @wait, then follows up if nobody has replied.', runs: [['Today 09:00', 'Woke at 02:00; nothing sent; sent at 09:00', ''], ['Thursday 09:00', 'Followed up with 2 clinics', ''], ['Wednesday 09:00', 'Followed up with 5 clinics, 1 needs approval', 'held'], ['Tuesday 09:00', 'Followed up with 3 clinics', ''], ['Monday 09:00', 'Followed up with 1 clinic', '']], tl: 'Follow-up', n: 'Follows up on emails nobody answered', when: 'When an email is sent', a: 'mira', last: 'Sent 12 follow-ups yesterday', next: 'On the next send', uses: 'Instantly and Leads', ev: true, editable: true,
    steps: { trigger: 'When {an email is sent|an email is sent|a reply arrives|a call is booked}', list: [{ t: 'Wait {2 days|1 day|2 days|3 days|A week}', ex: 1, s: 'Waits' }, { t: 'If there is {no reply|no reply|a reply}, send {the second email|the second email|a short nudge}, only between {9:00 and 17:00|9:00 and 17:00|8:00 and 18:00} clinic time', ex: 1, s: '0.5 s' }, { t: 'Otherwise, stop here', ex: 1, s: '0.0 s' }, { t: 'For each {lead still quiet after 5 days|lead still quiet after 5 days|lead that opened twice}, add a note in Leads', ex: 1, s: '0.3 s' }, { t: 'Ask {Mira|Mira|Otto|Sage|Rook} to write the note', ex: 0, c: 2, s: '1.2 s', same: 12, rule: 'write the same short note', exactText: 'Write the same short note' }] },
    ticks: tk(['15:40', '10:20', '12:05'], ['Followed up with Lantern Hill Dental', 'Followed up with Harbor Family Dental and 3 more', 'Followed up with Juniper Smiles']),
    hist: [['Today 12:05', 'Followed up with Juniper Smiles'], ['Today 10:20', 'Followed up with 4 clinics'], ['Thursday 15:40', 'Followed up with Lantern Hill Dental']] },
  { id: 'wh', p: 'calls', kind: 'webhook', tl: 'Instantly webhook', n: 'Mira\u2019s webhook for Instantly replies', when: 'Webhook, made by Mira', a: 'mira', last: 'Last called 4 min ago', next: 'On the next call', uses: 'Instantly', ev: true, addr: 'https://hooks.vyre.app/in/northwind/\u2022\u2022\u2022\u2022a91f', nh: 3, histLabel: 'Last three calls',
    ticks: tk(['14:30', '15:55', '17:02', '18:40', '20:15', '22:00', '23:45', '06:10', '08:05', '09:20', '10:30', '11:15', '12:00', '12:58', '13:12', '13:41'], (t) => t === '13:12' ? 'Reply from Tidewater Clinic' : t === '23:45' ? 'Reply from Bluebird Orthodontics' : 'Email opened'),
    hist: [['Today 13:41', 'Email opened by Juniper Smiles'], ['Today 13:12', 'Reply from Tidewater Clinic, passed to Otto'], ['Today 12:58', 'Email opened by Oakridge Dental']] },
  { id: 'co', p: 'calls', kind: 'out', long: true, tl: 'Booked call alert', n: 'When a call is booked, tell this address', when: 'Webhook out', a: 'mira', last: 'Told it 3 times', next: 'On the next booking', uses: 'The Zapier address', ev: true, nh: 3, histLabel: 'Last three calls', out: true, addr: 'https://hooks.zapier.com/hooks/catch/\u2022\u2022\u2022\u2022\u2022/8f3a1',
    ticks: tk(['16:12'], ['Coastline Dental booked. The address answered 200 in 0.3 s.']),
    hist: [['Thursday 16:12', 'Coastline Dental booked. Answered 200 in 0.3 s'], ['Wednesday 11:40', 'Harbor Family Dental booked. Answered 200 in 0.4 s'], ['Monday 09:55', 'Lantern Hill Dental booked. Answered 200 in 0.3 s']] },
  { id: 'sc', p: 'ads', sum: '{Every morning at 07:00|Every morning at 07:00|Every morning at 08:00}, {Otto|Otto|Mira|Sage|Rook} checks yesterday\u2019s spend and tells Jordan if it ran over.', steps: { list: [{ t: 'Sign in to Meta with the login from the Vault', ex: 1, s: '1.2 s' }, { t: 'Read yesterday\u2019s spend', ex: 1, s: '0.8 s' }, { t: 'If it is over {$220|$220|$250|the daily budget}, tell Jordan', ex: 1, s: '0.1 s' }, { t: 'Ask {Otto|Otto|Mira|Sage|Rook} to say what changed', ex: 0, c: 2, s: '1.1 s', same: 14, rule: 'name the ad whose spend moved most', exactText: 'Name the ad whose spend moved most' }] }, tl: 'Spend check', n: 'Checks yesterday’s spend', when: 'Every morning 07:00', a: 'otto', last: 'On budget. Repaired at 07:04', next: 'Tomorrow 07:00', uses: 'The Meta login from the Vault', vault: true, fixed: true,
    ticks: tk(['07:00'], ['Sign-in error. Otto signed in again from the Vault and ran it at 07:04. $208 yesterday, on budget.']).map((x) => Object.assign(x, { bad: true })),
    hist: [['Today 07:04', '$208 yesterday, on budget', 'fix'], ['Today 07:00', 'Sign-in error', 'bad'], ['Thursday 07:00', '$204 yesterday, on budget'], ['Wednesday 07:00', '$231 yesterday, on budget'], ['Tuesday 07:00', '$219 yesterday, on budget']] },
  { id: 'fw', p: 'ads', sum: '{Every 6 hours|Every 6 hours|Every 3 hours|Every 12 hours}, Otto looks for ads that have gone tired and pauses them.', tl: 'Fatigue watch', n: 'Looks for tired ads', when: 'Every 6 hours', a: 'otto', last: 'Paused 2 tired ads on Tuesday', next: 'Today 18:00', uses: 'Meta ads', steps: { who: 'Otto', list: [{ t: 'Read each ad\u2019s numbers for the {last 7 days|last 3 days|last 7 days|last 14 days}', ex: 1, s: '0.8 s' }, { t: 'Compare each with its {first week|first week|previous week}', ex: 1, s: '0.1 s' }, { t: 'Ask {Otto|Otto|Sage|Mira|Rook} to decide which ads are tired', ex: 0, c: 2, s: '1.4 s', same: 23, rule: 'pause an ad whose reply rate fell by a third', exactText: 'Mark an ad as tired when its reply rate fell by a third' }, { t: 'Pause the {tired ones|tired ones|tired ones and tell me}', ex: 1, s: '0.3 s' }] }, ticks: tk(['18:00', '00:00', '06:00', '12:00'], ['No tired ads', 'No tired ads', 'One ad is slowing, watching it', 'No tired ads']),
    hist: [['Today 12:00', 'No tired ads'], ['Today 06:00', 'One ad is slowing, watching it'], ['Today 00:00', 'No tired ads'], ['Thursday 18:00', 'No tired ads'], ['Thursday 12:00', 'No tired ads']] },
  { id: 'mn', p: 'ads', tl: 'Meta notes', n: 'Reads Meta’s update notes', when: 'Every Monday', a: 'sage', last: 'Nothing that changes the plan', next: 'Monday', uses: 'The web', ticks: [], idle: 'Mondays',
    hist: [['Monday 8 Dec', 'Nothing that changes the plan'], ['Monday 1 Dec', 'A new ad format, not needed'], ['Monday 24 Nov', 'Nothing that changes the plan']] },
  { id: 'sp', p: 'web', tl: 'Speed check', n: 'Times the home page', when: 'Every day 06:00', a: 'rook', last: 'Home page 1.8 s', next: 'Tomorrow 06:00', uses: 'The staging site', ticks: tk(['06:00'], ['Home page 1.8 s']),
    hist: [['Today 06:00', 'Home page 1.8 s'], ['Thursday 06:00', 'Home page 1.9 s'], ['Wednesday 06:00', 'Home page 2.4 s'], ['Tuesday 06:00', 'Home page 2.6 s'], ['Monday 06:00', 'Home page 3.1 s']] },
  { id: 'hk', p: 'web', kind: 'hook', long: true, tl: 'PR review', n: 'When a pull request opens, Otto reviews it.', when: 'Hook', a: 'otto', last: 'Reviewed 12 min ago', next: 'On the next one', uses: 'The code repository', ev: true, nh: 3, histLabel: 'Last three runs',
    ticks: tk(['15:20', '10:05', '13:33'], ['Pull request 478, Otto left 1 comment', 'Pull request 479, Otto approved it', 'Pull request 480, Otto left 2 comments']),
    hist: [['Today 13:33', 'Pull request 480, Otto left 2 comments'], ['Today 10:05', 'Pull request 479, Otto approved it'], ['Thursday 15:20', 'Pull request 478, Otto left 1 comment']] },
  { id: 'ck', p: 'web', kind: 'check', tl: 'Push checks', n: 'Every push runs 212 checks.', when: 'Checks, on every push', a: 'rook', last: 'Last run succeeded in 4 min', next: 'On the next push', uses: 'The code repository', ev: true, nh: 2, histLabel: 'Last run, and the failure before it',
    ticks: tk(['14:30', '16:10', '17:25', '09:40', '11:20', '13:41'], (t) => t === '11:20' ? 'Failed, 211 of 212. The checkout test timed out.' : 'Succeeded, 212 of 212'),
    hist: [['Today 13:41', 'Succeeded, 212 of 212, in 4 min'], ['Today 11:20', 'Failed, 211 of 212. The checkout test timed out. The next push fixed it.', 'bad']] },
  { id: 'ci', p: 'web', spend: { total: '$9.80', by: [['Rented machines', '$9.80']] }, tl: 'PR checks', n: 'Checks on pull requests', when: 'On a throwaway machine', a: 'rook', last: 'Succeeded in 6 min', next: 'On the next one', uses: 'The code repository', ev: true, nh: 3, histLabel: 'Last three runs', labelNote: 'Where it runs', note: 'Each run rents a fresh machine in the US, 4 cores, and deletes it when the run ends. The last run took 6 min and cost 14 cents. This month: 71 runs, $9.80.',
    ticks: tk(['15:25', '10:10', '13:35'], ['Pull request 478 succeeded in 6 min', 'Pull request 479 succeeded in 5 min', 'Pull request 480 succeeded in 6 min']),
    hist: [['Today 13:35', 'Pull request 480 succeeded in 6 min'], ['Today 10:10', 'Pull request 479 succeeded in 5 min'], ['Thursday 15:25', 'Pull request 478 succeeded in 6 min']] },
  { id: 'tc', p: 'ab', tl: 'Trial counter', n: 'Counts trial starts', when: 'Every hour', a: 'mira', last: 'B 212, A 194', next: 'Today 14:00', uses: 'Stripe and the pricing page', ticks: tk(HR, (t, i, n) => 'B ' + Math.round(212 * (i + 1) / n) + ', A ' + Math.round(194 * (i + 1) / n)),
    hist: [['Today 13:00', 'B 212, A 194'], ['Today 12:00', 'B 203, A 186'], ['Today 11:00', 'B 196, A 180'], ['Today 10:00', 'B 188, A 174'], ['Today 09:00', 'B 177, A 165']] },
  { id: 'ts', p: 'ab', tl: 'Test stopper', n: 'Stops the test if B loses badly', when: 'Every hour', a: 'mira', last: 'Not triggered', next: 'Today 14:00', uses: 'The pricing test', ticks: tk(HR, 'Not triggered'),
    hist: [['Today 13:00', 'Not triggered'], ['Today 12:00', 'Not triggered'], ['Today 11:00', 'Not triggered'], ['Today 10:00', 'Not triggered'], ['Today 09:00', 'Not triggered']] },
  { id: 'rr', p: 'support', tl: 'Reply reader', n: 'Reads new customer replies', when: 'When a reply arrives', a: 'sage', last: '4 min ago', next: 'On the next reply', uses: 'The support inbox', ev: true,
    ticks: tk(['14:10', '15:02', '15:48', '16:33', '17:30', '18:15', '19:50', '21:05', '22:40', '00:55', '05:30', '07:15', '08:20', '09:05', '10:20', '11:15', '11:45', '12:30', '13:05', '13:41'], ['Read a billing question and sorted it', 'Read a how-to question and answered it', 'Read a bug report and passed it to Sam', 'Read a thank you and filed it', 'Read a plan question and answered it']),
    hist: [['Today 13:41', 'Read a billing question and sorted it'], ['Today 13:05', 'Read a how-to question and answered it'], ['Today 12:30', 'Read a bug report and passed it to Sam'], ['Today 11:45', 'Read a thank you and filed it'], ['Today 11:15', 'Read a plan question and answered it']] },
  { id: 'ds', p: 'support', tl: 'Summary', n: 'Sends Sam the daily summary', when: 'Every day 17:00', a: 'sage', last: 'Sent yesterday', next: 'Today 17:00', uses: 'The support inbox', ticks: tk(['17:00'], ['Sent Sam the summary: 21 replies, 2 open']),
    hist: [['Thursday 17:00', 'Sent, 21 replies and 2 open'], ['Wednesday 17:00', 'Sent, 18 replies and 1 open'], ['Tuesday 17:00', 'Sent, 24 replies and 3 open'], ['Monday 17:00', 'Sent, 19 replies and 0 open']] },
  { id: 'ir', p: 'inv', tl: 'Invoice run', n: 'Prepares the invoice run', when: 'Every Friday 09:00', a: 'mira', last: '12 ready, waits for your OK', next: 'Friday 19 December', uses: 'Stripe', ticks: tk(['09:00'], ['12 invoices ready. Waiting for Jordan’s OK.']),
    hist: [['Today 09:00', '12 ready, waits for your OK'], ['Friday 5 Dec', '9 sent after Jordan’s OK'], ['Friday 28 Nov', '8 sent after Jordan’s OK']] },
  { id: 'fr', p: 'tide', tl: 'Follow-up reminder', n: 'Reminds you of follow-ups', when: 'Every weekday 09:00', a: 'mira', last: 'Nothing due', next: 'Tomorrow 09:00', uses: 'Leads', ticks: tk(['09:00'], ['Nothing due']),
    hist: [['Today 09:00', 'Nothing due'], ['Thursday 09:00', 'Nothing due'], ['Wednesday 09:00', 'One follow-up due, sent to you'], ['Tuesday 09:00', 'Nothing due'], ['Monday 09:00', 'Nothing due']] },
  { id: 'ar', p: 'space', long: true, tl: 'Access review', n: 'Every quarter, ask each owner whether these 9 people still need what they have', when: 'Every quarter', a: 'rook', last: '7 needed, 2 removed', next: '1 March', uses: 'People and access', nh: 3, histLabel: 'Last quarters', labelNote: 'How it asks', note: 'Each owner gets one question per person. An answer of no removes the access and tells the person. No answer in 7 days keeps it, and Jordan is told.', ticks: [], idle: 'Quarterly',
    hist: [['1 December', '9 asked. 7 still needed, 2 removed'], ['1 September', '8 asked. 8 still needed'], ['1 June', '8 asked. 7 still needed, 1 removed']] },
];
const NUM: Record<string, [number, number, number, number]> = { dr: [30, 1, 0, 6], ic: [30, 0, 0, 4], rw: [212, 3, 0, 5], bc: [30, 0, 0, 2], wh: [640, 0, 0, 1], fu: [88, 4, 0, 9], co: [11, 0, 0, 1], sc: [30, 0, 1, 3], fw: [120, 2, 0, 3], mn: [4, 0, 0, 1], sp: [30, 0, 0, 1], hk: [41, 0, 0, 12], ck: [96, 0, 3, 8], ci: [71, 0, 2, 10], tc: [720, 0, 0, 6], ts: [720, 0, 0, 2], rr: [310, 8, 0, 21], ds: [30, 0, 0, 5], ir: [4, 4, 0, 6], fr: [22, 0, 0, 1], ar: [1, 0, 0, 3] };
const TPL: string[] = ['Every Monday, send me last week\u2019s numbers from Stripe.', 'When a call is booked, tell this address.', 'Every night, copy the Leads table to a file.', 'Check our Google reviews every morning and tell me about any under 4 stars.', 'When a deal moves to Booked in HubSpot, Sage makes the invoice in Stripe.', 'Every quarter, ask each owner whether people still need what they have.'];
const AGENTS: Agent[] = [
  { k: 'mira', role: 'Builder', since: 'Tuesday', ctx: 61, subs: [['Write version 3 for the dental clinics', 'Claude Sonnet', '6 min', 22], ['Check Instantly\u2019s sending limits', 'Claude Haiku', '2 min', 9], ['Format the daily report', 'Claude Haiku', 'just now', 4]] },
  { k: 'otto', role: 'Reviewer', since: 'Tuesday', ctx: 34, subs: [] },
  { k: 'sage', role: 'Research', since: 'Wednesday', ctx: 48, subs: [['Check 94 new emails', 'Claude Haiku', '11 min', 31]] },
  { k: 'rook', role: 'Operations', since: 'last night', ctx: 12, subs: [] },
];
const FILL: Record<string, Partial<Loop>> = {
  mn: { sum: '{Every Monday at 09:00|Every Monday at 09:00|Every Monday at 08:00}, Sage reads Meta’s update notes and says if anything changes the plan.', steps: { list: [X('Open Meta’s page of update notes', '1.1 s'), X('Keep only what is new since last Monday', '0.4 s'), AGT('Ask {Sage|Sage|Otto|Mira|Rook} whether anything changes the plan', 3, '2.4 s', 4, 'answer the same way', 'Flag a note that mentions ads, targeting or reporting'), X('If something does, tell Otto', '0.1 s'), X('Write the answer to the activity record', '0.1 s')] } },
  sp: { sum: '{Every day at 06:00|Every day at 06:00|Every day at 07:00}, Rook times the new site’s home page and tells Mira if it gets slower.', steps: { list: [X('Load the home page on the staging site {3 times|3 times|5 times}', '3.9 s'), X('Take the middle load time', '0.0 s'), X('If it is over {2.5 s|2.5 s|2 s|3 s}, tell Mira', '0.1 s'), X('Write the time to the activity record', '0.1 s')] } },
  wh: { sum: 'When Instantly calls this address, Mira sorts the event and passes replies to Otto.', steps: { list: [X('Check the call really came from Instantly', '0.0 s'), X('Keep the event in the activity record', '0.1 s'), X('If it is a reply, pass it to Otto', '0.1 s'), X('Otherwise, count it and stop', '0.0 s')] } },
  hk: { sum: 'When {a pull request opens|a pull request opens|a pull request is updated}, Otto reviews it.', steps: { list: [X('Read the changed files', '0.9 s'), X('Read what the 212 checks say', '0.3 s'), AGT('Ask {Otto|Otto|Mira|Sage|Rook} to review the change and leave comments', 6, '38 s', 3, 'comment the same way', 'Comment on the same few things'), X('If the change touches sending, ask Jordan to look too', 'Waits', { mk: 'Waits for a person' }), X('Post the review on the pull request', '0.4 s')] } },
  ck: { sum: 'Every push runs the 212 checks, and Rook tells the author if one fails.', steps: { list: [X('Start the 212 checks on the Mac mini', '4 min'), X('Collect the results', '0.2 s'), X('If one fails, tell the author which test failed', '0.2 s'), X('Write the result next to the push', '0.1 s')] } },
  ci: { sum: 'When a pull request opens, Rook runs the checks on a rented machine that is deleted afterwards.', steps: { sentence: '5 steps. All are exact.', list: [X('Rent a fresh machine in the {US|US|EU}', '38 s', { cost: '14 cents' }), X('Copy the code to it', '12 s'), X('Run the 212 checks', '5 min'), X('Post the result on the pull request', '0.4 s'), X('Delete the machine', '4 s')] } },
  tc: { sum: '{Every hour|Every hour|Every 30 minutes}, Mira counts trial starts for both versions of the pricing page.', steps: { list: [X('Read the last hour’s trial starts from Stripe', '0.7 s'), X('Split them by version A or B', '0.1 s'), X('Add them to the running totals', '0.0 s'), X('Write the totals to the activity record', '0.1 s')] } },
  ts: { sum: '{Every hour|Every hour|Every 30 minutes}, Mira stops the test if B is losing badly.', steps: { list: [X('Read the totals for A and B', '0.1 s'), X('If B is behind A by more than {20%|20%|10%|30%} with 100 starts each, stop the test', '0.1 s'), X('Otherwise, do nothing', '0.0 s'), X('If it stopped, send everyone to A and tell Jordan', '0.5 s')] } },
  rr: { sum: 'When a customer reply arrives, Sage reads it, sorts it and answers the easy ones.', steps: { list: [X('Read the reply', '0.2 s'), AGT('Ask {Sage|Sage|Otto|Mira|Rook} to sort it as billing, how-to, bug or thanks', 2, '0.9 s', 18, 'sort by the same phrases', 'Sort by the phrases it always used'), X('If it is a bug, pass it to Sam', '0.1 s'), AGT('If it is a how-to, ask {Sage|Sage|Otto|Mira|Rook} to answer from the help pages', 4, '2.2 s', 7, 'answer the same way', 'Answer with the matching help page'), X('Otherwise, file it', '0.1 s')] } },
  ds: { script: 'Sage did this by hand three times. It became an automation on Thursday.', sum: '{Every day at 17:00|Every day at 17:00|Every weekday at 17:00}, Sage sends Sam a summary of the day\u2019s customer replies.', steps: { list: [X('Count today\u2019s replies and how many are still open', '0.3 s'), X('List the three questions customers asked most', '0.2 s'), X('Fill in the summary from the counts', '0.0 s'), X('Send it to Sam by email', '0.4 s')] } },
  ir: { sum: '{Every Friday at 09:00|Every Friday at 09:00|Every Friday at 08:00}, Mira prepares December’s invoices and waits for Jordan’s OK.', steps: { list: [X('Read the customers not yet billed from Stripe', '0.8 s'), X('Draft an invoice for each', '1.2 s'), AGT('Ask {Mira|Mira|Otto|Sage|Rook} to check each against the plan and usage', 3, '4.1 s', 6, 'check the same things', 'Check plan, seats and usage against the price list'), X('Ask Jordan to approve the batch', 'Waits', { mk: 'Waits for a person' }), X('Send the approved invoices', '2.0 s')] } },
  fr: { sum: '{Every weekday at 09:00|Every weekday at 09:00|Every Monday at 09:00}, Mira checks whether a follow-up with Tidewater Group is due and reminds Jordan.', steps: { list: [X('Read the Tidewater Group notes in Leads', '0.3 s'), X('Find follow-ups promised for today or earlier', '0.1 s'), X('If one is due, send Jordan a reminder', '0.2 s'), X('Otherwise, stop here', '0.0 s')] } },
  co: { sum: 'When a call is booked, Mira tells {the Zapier address|the Zapier address|another address}.', steps: { list: [X('Read the booking from Google Calendar', '0.3 s'), X('Write the message: clinic, person and time', '0.0 s'), X('Call the address with the message', '0.3 s'), X('If the address says no, try once more after a minute', '0.1 s'), X('Write the answer to the activity record', '0.1 s')] } },
  ar: { sum: '{Every quarter|Every quarter|Every month}, Rook asks each owner whether 9 people still need what they have.', steps: { list: [X('List who has access to what', '0.6 s'), X('Ask each owner, one question per person', 'Waits', { mk: 'Waits for a person' }), X('If an owner says no, remove that access and tell the person', '0.5 s'), X('If an owner has not answered in {7 days|7 days|14 days}, keep the access and tell Jordan', '0.1 s'), X('Write the results to the activity record', '0.1 s')] } },
};
Object.keys(FILL).forEach((k) => Object.assign(LOOPS.find((l) => l.id === k)!, FILL[k]));

for (const l of LOOPS) {
  const n = NUM[l.id];
  if (n) l.nums = n;
}

const WORD = /\{([^}]+)\}/g;
const plainOf = (t: string): string => t.replace(WORD, (_m, g: string) => g.split('|')[0] ?? '');

/** What each step would do on one real row. Nothing is sent. */
function wouldDo(x: Step): string {
  const t = plainOf(x.t);
  if (/^Wait/i.test(t)) return `Skipped the wait. It would ${t.charAt(0).toLowerCase() + t.slice(1)}.`;
  if (/^If/i.test(t)) return 'Tidewater Clinic has not replied, so it would go on. Nothing was sent.';
  if (/^Otherwise/i.test(t)) return 'Not needed for this row.';
  if (/^For each/i.test(t)) return '3 leads match. It would add a note to each.';
  if (/^Ask (Mira|Otto|Sage|Rook)/i.test(t))
    return 'Would draft: “Thanks Dana, one more note about Tuesday’s slot.” The draft was not saved.';
  if (/^Ask /i.test(t)) return 'Would ask and wait for the answer.';
  if (/^Call/i.test(t)) return 'Would call the address. Nothing was called.';
  if (/^Run code/i.test(t)) return 'Would run your code on this row. It did not.';
  if (/^(Read|Compare)/i.test(t)) return 'Read it for real: found what it needs.';
  return 'Would do this. Nothing changed.';
}

const REST0 = (): RestItem[] => [
  { id: 'v3', n: 'Send version 3', t: 'waiting for this Mac, 59 of 120 to go.', acts: [['runtime', 'Keep awake']] },
  { id: 'ir', n: 'Invoice run', t: 'scheduled for Friday 19 December, 09:00.', acts: [['runit', 'Run now']] },
  {
    id: 'fu',
    n: 'Follow-up',
    t: 'budget reached, $600 of $600.',
    am: 1,
    acts: [
      ['raise', 'Raise budget'],
      ['stop', 'Stop'],
    ],
  },
];

const byId = (loops: Loop[], id: string): Loop => {
  const l = loops.find((x) => x.id === id);
  if (!l) throw new Error('no such automation ' + id);
  return l;
};

function applySlept(b: Board): void {
  b.fail = 'slept';
  for (const id of ['ic', 'bc', 'sc']) {
    const l = byId(b.loops, id);
    const bad = id === 'sc';
    const txt = bad
      ? 'Waited for this Mac. Sign-in error, Otto signed in again from the Vault, ran at 08:12.'
      : 'Waited for this Mac. Ran once at 08:12.';
    l.ticks = tk(['08:12'], [txt]).map((x) => (bad ? { ...x, bad: true } : x));
    l.hist.unshift(['Today 08:12', txt.replace('Waited for this Mac. ', '')]);
    l.missed = true;
  }
  for (const l of b.loops)
    if (!l.missed)
      l.ticks = l.ticks.filter((x) => {
        const p = x.x * 1440;
        return p < POS('01:10') || p > POS('08:11');
      });
  b.sel = { l: 'ic', i: 0 };
  b.slept = { from: POS('01:10') / 1440, to: POS('08:11') / 1440 };
}

function applyCause(b: Board): void {
  b.fail = 'cause';
  for (const id of ['fu', 'rw', 'wh']) {
    const l = byId(b.loops, id);
    l.ticks = l.ticks
      .filter((x) => {
        const p = x.x * 1440;
        return p < POS('01:50') || p > POS('02:40');
      })
      .concat(
        tk(['02:10'], ['Instantly renamed a field. Waited for Rook’s fix at 02:31, then ran again.']).map((x) => ({
          ...x,
          bad: true,
        })),
      );
    l.cause = true;
  }
  b.sel = { l: 'fu', i: byId(b.loops, 'fu').ticks.length - 1 };
}

function applyBroke(b: Board): void {
  b.fail = 'broke';
  const l = byId(b.loops, 'sc');
  l.fixed = false;
  l.stuck = true;
  l.last = 'Stopped. Meta refused the login';
  l.ticks = tk(['07:00', '07:04'], ['Sign-in refused.', 'Signed in again from the Vault. Refused again. Stopped.']).map((x) => ({
    ...x,
    bad: true,
  }));
  l.hist.splice(0, 2, ['Today 07:04', 'Refused again. Stopped.', 'bad'], ['Today 07:00', 'Sign-in refused', 'bad']);
  b.sel = { l: 'sc', i: 1 };
}

/** The board as it stands, with the standing trouble the tokens ask for. */
export function sampleBoard(state: string[] = []): Board {
  const b: Board = {
    projects: structuredClone(PROJECTS),
    loops: structuredClone(LOOPS),
    agents: structuredClone(AGENTS),
    templates: [...TPL],
    fail: null,
    sel: null,
    slept: null,
  };
  if (state.includes('limit')) {
    b.fail = 'limit';
    byId(b.loops, 'dr').paused = true;
  }
  if (state.includes('slept')) applySlept(b);
  if (state.includes('cause')) applyCause(b);
  if (state.includes('broke')) applyBroke(b);
  if (state.includes('resting')) b.rest = REST0();
  if (state.includes('paced')) b.paced = true;
  if (state.includes('kept')) for (const l of b.loops) l.kept = true;
  return b;
}

/** The sample set: every query and action of queries.ts. The board is kept here, so an action changes what the next read says (and a watching surface is told). */
let store: Board | null = null;
const find = (id: unknown): Loop | undefined => store?.loops.find((l) => l.id === String(id));

export const sample: SampleSet = {
  ...share,
  'run.board': (input) => {
    const st = (input as { state?: string[] } | undefined)?.state;
    if (st || !store) store = sampleBoard(st ?? []);
    return store;
  },
  'run.steps': (input) => ({ steps: find((input as { id: string }).id)?.steps?.list ?? [] }),
  'run.runs': () => ({ runs: [] }),
  'run.pause': (input, h) => {
    const i = input as { id: string; paused: boolean };
    const l = find(i.id);
    if (l) l.paused = i.paused;
    h.invalidate();
    return { ok: true };
  },
  'run.runNow': (input, h) => {
    const l = find((input as { id: string }).id);
    const row: HistRow = ['Today 13:46', l?.hist[0] ? l.hist[0][1] : 'Ran, nothing new'];
    if (l) {
      l.hist.unshift(row);
      l.last = row[1];
    }
    h.invalidate();
    return { hist: row };
  },
  'run.retry': (input, h) => {
    const id = (input as { id: string }).id;
    if (id !== 'sc') return { line: 'Ran again at 13:46.' };
    const tick: Tick = { t: '13:46', x: POS('13:46') / 1440, day: 'Today', text: 'Ran again. $208 yesterday, on budget.' };
    const hist: HistRow = ['Today 13:46', '$208 yesterday, on budget'];
    const l = find(id);
    if (l) {
      l.stuck = false;
      l.last = 'On budget. Ran again at 13:46';
      l.ticks.push(tick);
      l.hist.unshift(hist);
    }
    h.invalidate();
    return { tick, hist, line: 'Ran again at 13:46. $208 yesterday, on budget.' };
  },
  'run.test': (input) => ({ lines: (find((input as { id: string }).id)?.steps?.list ?? []).map(wouldDo) }),
  'run.sendTest': { line: 'Test sent at 13:46. The address answered 200 in 0.3 s.' },
  'run.add': (input, h) => {
    const loop = (input as { loop: Loop }).loop;
    store?.loops.push(loop);
    h.invalidate();
    return { id: loop.id };
  },
  'run.save': (input, h) => {
    const i = input as { id: string; patch: { sum?: string; steps?: Steps } };
    const l = find(i.id);
    if (l && typeof i.patch.sum === 'string') l.sum = i.patch.sum;
    if (l && i.patch.steps) l.steps = structuredClone(i.patch.steps);
    h.invalidate();
    return { ok: true };
  },
  'run.ask': { ok: true },
  'run.exact': { ok: true },
  'run.switch': { ok: true },
  'run.rest': { ok: true },
};
