// The one composer is the host's: it hands a sentence here and this does what the module's own fields did.
import type { SurfaceCtx } from '../surface.ts';
import type { Step } from './types.ts';
import { ensureSteps, loopById, sumText } from './views.ts';
import { kindOf, setWord, wordsOf } from './words.ts';
import type { Host } from './host.ts';
import type { Actions } from './host.ts';
import { moveStep as move } from './actions.ts';

export function makeSay(h: Host, a: Actions): (text: string) => boolean {
  const { el, emit, open, act, R, lost } = h;
  const S = h.S;
  const c = (): SurfaceCtx => h.ctx();
  void [el, emit, open, act, R, lost, S, c];
  const { runTest, saveSteps, doPause } = a;
  void [runTest, saveSteps, doPause];
  /** The one composer is the host's: it hands a sentence here and this does what the module's own fields did. */
  const say = (text: string): boolean => {
    const t = String(text || '').trim();
    if (!t || !S || !el.isConnected) return false;
    const v = c().view || 'board';
    if (v === 'loop') {
      const id = c().id ?? 'fu';
      const l = loopById(S, id) ?? loopById(S, 'fu');
      if (!l) return false;
      const st = ensureSteps(l);
      const low = t.toLowerCase().replace(/[.!]$/, '');
      let m: RegExpMatchArray | null;
      if (/^(test|try)( it)?( on one row)?$/.test(low)) {
        S.page.tab[id] = 'steps';
        void runTest(id).then(R);
        return true;
      }
      if (/^pause( it)?$/.test(low)) {
        doPause(id, true);
        return true;
      }
      if (/^resume( it)?$/.test(low)) {
        doPause(id, false);
        return true;
      }
      /* a kept loop's steps are only read here: nothing can save an edit, so none is made */
      if (l.kept) return false;
      if ((m = low.match(/^(?:make (?:this |the )?(?:step )?(\d+)?\s*exact|automate (?:this |the )?(?:step )?(\d+)?)$/))) {
        const n0 = m[1] ?? m[2];
        const i = n0 ? Number(n0) - 1 : st.list.findIndex((x) => !x.ex);
        const x = st.list[i];
        if (!x || x.ex) return false;
        if ((x.same ?? 0) < 20) {
          S.board.note = `Not yet. It has run the same way ${x.same ?? 0} times. At 20 it can be made exact.`;
          R();
          return true;
        }
        x.ex = 1;
        x.made = 1;
        x.s = '0.2 s';
        x.t = x.exactText ?? x.t;
        emit({ type: 'exact', id, step: i });
        void act('run.exact', { id, step: i }).catch(() => lost('That change was not saved.'));
        R();
        return true;
      }
      if ((m = low.match(/^(?:remove|delete) step (\d+)$/)) && st.list[Number(m[1]) - 1]) {
        const i = Number(m[1]) - 1;
        const x = st.list.splice(i, 1)[0] as Step;
        S.board.undo = { l: id, i, x };
        emit({ type: 'removestep', id });
        S.page.tab[id] = 'steps';
        saveSteps(l);
        R();
        return true;
      }
      if ((m = low.match(/^move step (\d+) (up|down)$/))) {
        const i = Number(m[1]) - 1;
        const j = i + (m[2] === 'up' ? -1 : 1);
        if (!st.list[i] || !st.list[j]) return false;
        move(l, i, j);
        S.page.tab[id] = 'steps';
        saveSteps(l);
        R();
        return true;
      }
      if ((m = t.match(/^(?:change |set )step (\d+) to (.+)$/i)) && st.list[Number(m[1]) - 1]) {
        st.list[Number(m[1]) - 1] = kindOf(m[2] ?? '');
        emit({ type: 'step', id, text: m[2] });
        S.page.tab[id] = 'steps';
        saveSteps(l);
        R();
        return true;
      }
      if ((m = t.match(/^(?:change |set )?(?:the )?(?:when|schedule)(?: to| is)?:?\s+(.+)$/i)) || (m = t.match(/^(?:run|start)\s+((?:every|at|when|each|on)\b.+)$/i))) {
        const sum = l.sum ?? sumText(l);
        const w = wordsOf(sum)[0];
        const v2 = (m[1] ?? '').replace(/[.]$/, '');
        const up = v2.charAt(0).toUpperCase() + v2.slice(1);
        l.sum = w ? setWord(sum, 0, up) : sum.replace(/^[^,]+/, up);
        emit({ type: 'step', id, text: v2 });
        void act('run.save', { id, patch: { sum: l.sum } }).catch(() => lost('That change was not saved.'));
        R();
        return true;
      }
      if (/^(?:add (?:a )?step:?\s*)?(wait|if|otherwise|for each|repeat for each|ask|call|run code)\b/i.test(t)) {
        t.replace(/^add (?:a )?step:?\s*/i, '')
          .split(/,?\s+then\s+/i)
          .forEach((p) => {
            if (p.trim()) st.list.push(kindOf(p));
          });
        S.board.undo = null;
        S.page.tab[id] = 'steps';
        emit({ type: 'addstep', id, text: t });
        saveSteps(l);
        R();
        return true;
      }
      return false;
    }
    if (v !== 'board') return false;
    if (/^(add (?:a |an )?(?:loop|automation)|new (?:loop|automation)|check|watch|monitor|keep an eye|every|when|each|tell me)\b/i.test(t)) {
      S.board.add = true;
      S.board.addText = t.replace(/^(?:add|new) (?:a |an )?(?:loop|automation) (?:that |to )?/i, '');
      S.board.note = '';
      R();
      return true;
    }
    const bo = S.board.open;
    const openId = Object.keys(bo).find((k) => bo[k]);
    if (openId) {
      delete S.asked[openId];
      // "Understood" is said only once the change was taken
      void act('run.ask', { id: openId, text: t }).then(
        () => {
          S.asked[openId] = 'Understood. Vyre will change it and tell you when it is done.';
          emit({ type: 'ask', id: openId, text: t });
          R();
        },
        () => lost('That was not sent.'),
      );
      R();
      return true;
    }
    return false;
  };

  return say;
}
