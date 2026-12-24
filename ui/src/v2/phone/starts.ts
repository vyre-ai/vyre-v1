// Goals nobody has started yet, on the phone: those this person may start wait among the questions.
import type { SurfaceData } from '../surface.ts';
import { DRAFT_LINE, READY, readDrafts } from '../start.ts';
import type { AskFull, Asks, Home, Piece, ProjectState } from './types.ts';

export async function readStarts(data: SurfaceData, home: Home | null): Promise<AskFull[]> {
  const cards = (home?.cards ?? []).filter((c) => c.draft);
  const may = await readDrafts(data, 'phone.pause', cards.map((c) => c.id));
  return Promise.all(cards.filter((c) => may[c.id]).map((c) => startOf(data, c.id, c.n)));
}

/** What Start will begin: who leads, the steps, and the budget when there is one. What cannot be read is left out. */
async function startOf(data: SurfaceData, id: string, name: string): Promise<AskFull> {
  const [project, pieces] = await Promise.all([data.get('phone.project', { id }).catch(() => null), data.get('phone.plan', { id }).catch(() => null)]);
  const head = project as ProjectState | null;
  const plan = Array.isArray(pieces) ? (pieces as Piece[]).map((x) => x.t) : [];
  const budget = head?.budget ? `Budget ${head.budget}` : '';
  const by = head?.lead ?? '';
  return { id: `start:${id}`, start: id, by, ...(head?.leadName ? { byName: head.leadName } : {}), job: id, jobN: name, q: READY, evS: budget || (by || plan.length ? '' : DRAFT_LINE), ...(plan.length ? { plan } : {}), more: [], reach: {}, ch: [], reply: 'none', done: 'Started' };
}

export function withStarts(asks: Asks | null, starts: AskFull[] | undefined): Asks | null {
  return asks && starts?.length ? { ...asks, asks: [...asks.asks, ...starts], total: asks.total + starts.length } : asks;
}
