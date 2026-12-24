// Sample data for the ask sheet, the lock screen and the Away catch-up (the prototype's story, Friday 12 December 14:20).
import type { AskFull, CatchUp, Urgent } from './types.ts';

export const ASKS: AskFull[] = [
  {
    id: 'g-v3', by: 'mira', job: 'calls', jobN: 'Book 10 demo calls', q: 'Send version 3 to 120 dental clinics?', urgent: 'window closes 17:00',
    evT: 'The email that would go out', evS: '120 dental clinics',
    ev: 'Subject: Fewer no-shows at {clinic}\n\nHi {first_name},\n\nMost dental clinics lose 4 to 6 visits a week to no-shows. We set up a text reminder that fills most of those chairs again.\n\nWorth a 15 minute call this week?\n\nJordan, Northwind',
    more: ['Version 2 fell to 2% replies after day 9.', 'Version 3 has a shorter first line and no price in the email, as Otto asked.', 'Sending to 120 clinics uses 3 days of the 8 inboxes, mornings only.', 'Spent $212 of $600 so far; this send adds no cost.'],
    reach: { self: 'The first send of a new email version is always held, and no rule lets Mira approve her own.', asked: [{ who: 'otto', t: 'Read version 3, left two notes, and approved the wording. A first send is not his to approve.' }], wait: 'Waited 25 minutes so it could wait for Otto’s notes.', cost: 'Each day of waiting is 40 emails later, and 7 to 8 replies.', rule: 'The first send of anything new always reaches you.' },
    ch: [['Send to all 120', '120 emails from 8 inboxes, mornings only, over 3 days', 1], ['Send to 40 first', 'Mira reports the replies on Monday and asks again'], ['Hold version 3', 'Mira keeps sending version 2']],
    done: 'Mira is sending version 3.',
  },
  {
    id: 'g-price', by: 'otto', job: 'calls', jobN: 'Book 10 demo calls', q: 'Dana Kim at Tidewater Clinic asked the price for 40 seats. Send this answer?',
    evT: 'Dana’s message and the drafted reply', evS: 'Tidewater Clinic',
    ev: 'Dana wrote: “What would this cost for 40 seats?”\n\nDrafted answer: Hi Dana, 40 seats is the Business plan at $59 a seat a month, so $2,360. Happy to walk through it on a short call. Does Tuesday morning suit you?',
    more: ['Dana asked what 40 seats would cost.', 'The drafted answer is $2,360 a month on the Business plan.', 'A reply that asks about price always comes to you before it goes.'],
    reach: { self: 'Replies about price are yours to answer, and Otto does not set prices.', asked: [{ who: 'mira', t: 'Confirmed 40 seats is the Business plan and checked the sum.' }], cost: 'Dana wrote 3 hours ago; leads that wait a day are far less likely to book.', rule: 'A reply that asks about price always reaches you.' },
    ch: [['Send this answer', 'Sent from Mira’s inbox; Otto watches for the reply', 1], ['I will answer it myself', 'The reply moves to your inbox']],
    done: 'Otto sent the answer to Dana.',
  },
  {
    id: 'g-auto', by: 'mira', job: 'calls', jobN: 'Book 10 demo calls', q: 'Let Mira send follow-ups without asking?', evS: 'Mira has sent 240 emails. None was sent back.',
    more: ['Mira has sent 240 emails and none was sent back.', 'Limits stay on: 40 emails per inbox a day and never to the Do not contact list.', 'Saves about 10 minutes of your day.'],
    reach: { self: 'This changes what Mira may do without asking, and only you can widen that.', cost: 'Until you decide, each follow-up waits for you, about 10 minutes a day.', rule: 'A change to what an agent may do without asking always reaches a person.' },
    ch: [['Yes, up to 40 a day', 'Follow-ups go out on their own, inside the limits', 1], ['Keep asking', 'Each follow-up still waits for you']],
    done: 'Mira may send up to 40 follow-ups a day.',
  },
  {
    id: 'inv', by: 'mira', job: 'inv', jobN: 'December invoices', q: 'Send the 12 December invoices on Friday?',
    evT: 'The 12 invoices', evS: '$18,420 in all',
    ev: 'Made from the Plans table: Starter 9, Team 29, Business 59.\n\nTotal $18,420. Tidewater moved to Business this month, so theirs is higher. Each invoice goes from billing@northwind with its own PDF.',
    more: ['12 invoices, $18,420 in all, made from the Plans table.', 'Tidewater moved to Business this month, so theirs is higher.', 'Mira checked every amount against the plan.'],
    reach: { self: 'Anything that bills a customer is always held for a person.', cost: 'Invoices that go out late are paid later.', rule: 'Anything that bills a customer always reaches a person.' },
    ch: [['Send on Friday 09:00', '12 emails, one per customer', 1], ['Send now', 'The 12 go out in a minute'], ['Hold them', 'Mira keeps them ready']],
    done: 'The invoices go out Friday at 09:00.',
  },
];

/** Things that are not asks of an agent but still reach the person while away. */
export const OTHER_URGENT: Urgent[] = [
  { id: 'x-key', t: 'Renew the Stripe key', why: 'expires today', where: 'December invoices', decide: true },
  { id: 'x-priya', t: 'Priya mentioned you', why: 'asked about the 40 seats', where: 'Pricing test', decide: false },
];

export const CATCHUP: Omit<CatchUp, 'needs' | 'more'> = {
  done: [
    { id: 'd1', t: 'Sage filed 94 emails', undone: false },
    { id: 'd2', t: 'Otto paused 2 tired ads on Meta', undone: false },
  ],
  changed: ['Demo calls: 3 of 10 booked, 1 more', 'Meta spend was $208 yesterday, on budget', 'Sam is away until Monday'],
};
