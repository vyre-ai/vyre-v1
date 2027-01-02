// Start tokens of the Automations surface: which rows are open and which words are chosen when it first draws.
import type { SurfaceCtx } from '../surface.ts';
import type { Board } from './types.ts';
import type { State } from './views.ts';
import { PRESET, wtLine } from './words.ts';
import type { Host } from './host.ts';
import type { Actions } from './host.ts';

export const tok = (t: string[], k: string): string | boolean | null => {
  const a = t.find((x) => x === k || x.startsWith(k + '='));
  return a == null ? null : a.includes('=') ? a.slice(k.length + 1) : true;
};
export const toks = (t: string[], k: string): string[] => t.filter((x) => x.startsWith(k + '=')).map((x) => x.slice(k.length + 1));
/** The tokens that change what the board holds (standing trouble), not just what is open. The provider answers them. */
export const DATA_TOKENS = ['kept', 'limit', 'slept', 'cause', 'broke', 'resting', 'paced'];

export const emptyState = (b: Board): State => ({
  b,
  paused: {},
  running: {},
  asked: {},
  askOpen: {},
  askText: {},
  board: { open: {}, subs: {}, step: {}, test: {}, testLines: {}, testState: {}, undo: null, out: {}, fail: null, add: false, addText: '', sel: null, note: '', repair: false, rest: null },
  project: {},
  page: { runOpen: {}, failed: {}, who: {}, sleep: {}, tab: {}, whoOpen: {}, spendOpen: {} },
  menu: null,
  copied: null,
  paced: false,
});


/** Start tokens apply once per view, id and token set. */
export const applyTokens = async (h: Host, a: Actions, applied: Set<string>): Promise<void> => {
  const { el, emit, open, act, R, lost } = h;
  const S = h.S;
  const c = (): SurfaceCtx => h.ctx();
  void [el, emit, open, act, R, lost, S, c];
    if (!S) return;
    const t = h.tokens();
    const key = `${c().view || 'board'}:${c().id ?? ''}:${t.join('|')}`;
    if (applied.has(key)) return;
    applied.add(key);
    if (c().view === 'loop') {
      const lid = c().id ?? 'fu';
      if (tok(t, 'edit')) {
        S.menu = { k: lid + ':0', n: 0 };
      }
      if (tok(t, 'test')) await a.runTest(lid);
      if (tok(t, 'run')) {
        S.page.runOpen[lid + 'r0'] = true;
        S.page.tab[lid] = 'runs';
      }
      if (tok(t, 'paused')) S.paused[lid] = true;
      if (tok(t, 'cause')) S.board.repair = false;
      if (tok(t, 'paced')) S.paced = true;
      if (tok(t, 'failed')) {
        S.page.failed[lid] = true;
        S.page.runOpen[lid + 'r0'] = true;
        S.page.tab[lid] = 'runs';
      }
    } else if (c().view !== 'project') {
      if (tok(t, 'add')) {
        S.board.add = true;
        S.board.addText = PRESET;
      }
      for (const x of toks(t, 'open')) S.board.open[x] = true;
      if (tok(t, 'whenthen')) {
        S.board.add = true;
        S.board.addText = wtLine();
      }
      if (tok(t, 'batch')) S.board.open['dr'] = true;
      if (tok(t, 'steps')) {
        S.board.open['fw'] = true;
        S.board.open['bc'] = true;
      }
      if (tok(t, 'edit')) {
        S.board.open['fu'] = true;
        S.menu = { k: 'fu:0', n: 0 };
      }
      if (tok(t, 'test')) S.board.open['fu'] = true;
      if (tok(t, 'templates')) {
        S.board.add = true;
        S.board.addText = '';
      }
      if (tok(t, 'numbers')) {
        S.board.open['rw'] = true;
        S.board.open['dr'] = true;
      }
      if (tok(t, 'out')) S.board.open['co'] = true;
      if (tok(t, 'ci')) S.board.open['ci'] = true;
      if (tok(t, 'review')) S.board.open['ar'] = true;
      if (tok(t, 'agents')) S.board.subs['mira'] = true;
      if (tok(t, 'cause')) S.board.repair = true;
      if (tok(t, 'broke')) S.board.open['sc'] = true;
      if (tok(t, 'paced')) S.paced = true;
    } else {
      const op = tok(t, 'open');
      if (op && op !== true) (S.project[c().id ?? ''] ??= { open: {} }).open[op] = true;
    }
  };

