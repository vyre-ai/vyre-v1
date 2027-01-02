// The Versions tab of a kept automation: who changed it and when, and going back to an older one, asked twice.
import { when } from '../files/view.ts';
import { said } from './one-run.ts';
import { E } from './words.ts';
import type { Host } from './host.ts';

export interface VersionRow {
  id: string;
  n: number;
  by: string;
  at: number;
  reason?: string;
}
export interface Versions {
  /** Whose rows these are. */
  id: string;
  /** undefined while it is read */
  rows?: Array<{ id: string; n: number; line: string }>;
  /** Why they could not be read. */
  failed?: string;
  /** The version being asked about a second time, or gone back to right now. */
  sure?: string;
  busy?: boolean;
  note?: string;
}

export function versionsHtml(v: Versions | undefined, canChange: boolean): string {
  if (!v || (!v.rows && !v.failed)) return '<p class="rn-ln1">Reading its versions.</p>';
  if (!v.rows) return `<p class="rn-ln1">${E(v.failed ?? '')}</p>`;
  const now = v.rows[0]?.n;
  const rows = v.rows
    .map((r) => {
      const current = r.n === now;
      const back = current || !canChange || v.sure === r.id ? '' : `<button class="rn-tb" data-a="verask" data-k="${E(r.id)}">Go back to this</button>`;
      const sure = v.sure !== r.id ? '' : v.busy
        ? '<p class="rn-ln1" role="status">Going back.</p>'
        : `<p class="rn-ln1">Go back to version ${r.n}? It becomes a new version. Runs already going keep the one they started with.</p><div class="rn-acts"><button class="rn-btn pri" data-a="vergo" data-k="${E(r.id)}">Go back</button><button class="rn-tb" data-a="verkeep">Cancel</button></div>`;
      return `<div class="rn-start"><span class="rn-lt">Version ${r.n}${current ? ', in use' : ''} · ${E(r.line)}</span>${back}</div>${sure}`;
    })
    .join('');
  return `<div class="rn-starts">${rows || '<p class="rn-ln1">This is the first version.</p>'}${v.note ? `<p class="rn-ln1" role="status">${E(v.note)}</p>` : ''}</div>`;
}

/** Reading and going back. `after` reads the automation again once the product changed it. */
export function makeVersions(h: Host, automationId: () => string, after: () => Promise<void>): { load(): Promise<void>; press(what: string, key: string): void } {
  const load = async (): Promise<void> => {
    const id = automationId();
    if (h.S.versions?.id !== id) h.S.versions = { id };
    const v = h.S.versions;
    try {
      const [got, who] = (await Promise.all([h.ctx().data.get('run.versions', { id }), h.ctx().data.get('run.people', {}).catch(() => ({ names: {} as Record<string, string> }))])) as [
        { versions: VersionRow[] },
        { names: Record<string, string> } ,
      ];
      const now = h.ctx().now();
      v.rows = [...got.versions]
        .sort((a, b) => b.n - a.n)
        .map((r) => ({ id: r.id, n: r.n, line: [who.names[r.by], when(r.at, now), r.reason].filter(Boolean).join(', ') }));
      delete v.failed;
    } catch (e) {
      v.failed = said(e, 'Its versions could not be read.');
    }
    if (h.S.versions === v) h.R();
  };

  const go = async (key: string): Promise<void> => {
    const v = h.S.versions;
    if (!v || v.sure !== key || v.busy) return;
    v.busy = true;
    delete v.note;
    h.R();
    try {
      await h.act('run.restore', { id: v.id, versionId: key });
      delete v.sure;
      v.note = 'Done. It runs the older steps again.';
      await after();
      await load();
    } catch (e) {
      delete v.sure;
      v.note = said(e, 'Nothing was changed.');
    }
    v.busy = false;
    h.R();
  };

  return {
    load,
    press(what, key) {
      const v = h.S.versions;
      if (what === 'vergo') return void go(key);
      if (!v) return;
      if (what === 'verask') v.sure = key;
      else delete v.sure;
      delete v.note;
      h.R();
    },
  };
}
