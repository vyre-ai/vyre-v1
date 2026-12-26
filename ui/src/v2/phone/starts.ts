// Goals that wait for this person, on the phone: one nobody has started yet, and one that missed its date. They stand among the questions.
import type { SurfaceData } from '../surface.ts';
import { MISSED, readMissed } from '../missed.ts';
import { figure, kind } from '../shell/tile.ts';
import { DRAFT_LINE, READY, readDrafts, startAllows } from '../start.ts';
import type { AskFull, Asks, Card, Home, Piece, ProjectState } from './types.ts';

export async function readStarts(data: SurfaceData, home: Home | null): Promise<AskFull[]> {
  const cards = (home?.cards ?? []).filter((c) => c.draft);
  const late = (home?.cards ?? []).filter((c) => c.missed);
  const [may, missed] = await Promise.all([readDrafts(data, 'phone.pause', cards.map((c) => c.id)), readMissed(data, 'phone.pause', late.map((c) => c.id))]);
  const starts = await Promise.all(cards.filter((c) => may[c.id]).map((c) => startOf(data, c.id, c.n, startAllows(may[c.id] || []))));
  return [...starts, ...late.filter((c) => missed.includes(c.id)).map(missedOf)];
}

/** How far a goal got: its number or its stages. A word or a day says nothing of that, so then there is nothing. */
function gotTo(c: Card): string {
  if (!c.facts) return c.word ? '' : `${c.num} ${c.of}`.trim();
  if (kind(c.facts) !== 'stops') return '';
  const f = figure(c.facts, 0); // stages do not read the clock
  return `${f.big} ${f.of}`;
}

/** A goal that missed its date, with how far it got. */
const missedOf = (c: Card): AskFull => ({ id: `missed:${c.id}`, missed: c.id, by: '', job: c.id, jobN: c.n, q: MISSED, evS: gotTo(c), more: [], reach: {}, ch: [], reply: 'none', done: '' });

/** What Start will begin: who leads, the steps, and the budget when there is one. What cannot be read is left out. */
async function startOf(data: SurfaceData, id: string, name: string, allows: string): Promise<AskFull> {
  const [project, pieces] = await Promise.all([data.get('phone.project', { id }).catch(() => null), data.get('phone.plan', { id }).catch(() => null)]);
  const head = project as ProjectState | null;
  const plan = Array.isArray(pieces) ? (pieces as Piece[]).map((x) => x.t) : [];
  const budget = head?.budget ? `Budget ${head.budget}` : '';
  const by = head?.lead ?? '';
  return { id: `start:${id}`, start: id, by, ...(head?.leadName ? { byName: head.leadName } : {}), job: id, jobN: name, q: READY, evS: budget || (by || plan.length ? '' : DRAFT_LINE), ...(plan.length ? { plan } : {}), ...(allows ? { allows } : {}), more: [], reach: {}, ch: [], reply: 'none', done: 'Started' };
}

export function withStarts(asks: Asks | null, starts: AskFull[] | undefined): Asks | null {
  return asks && starts?.length ? { ...asks, asks: [...asks.asks, ...starts], total: asks.total + starts.length } : asks;
}
