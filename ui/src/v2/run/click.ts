// Every press on the Automations surface, by its data-a name.
import { whoName } from "../../../../lib/who.ts";
import { castName } from '../cast.ts';
import type { SurfaceCtx } from '../surface.ts';
import type { Loop } from './types.ts';
import { openOld } from '../older.ts';
import type { OlderId } from '../older.ts';
import { SLEEP0, who0, ensureSteps, loopById, sumText } from './views.ts';
import { AG, E, parse, plainOf, setWord } from './words.ts';
import type { Host } from './host.ts';
import type { Actions } from './host.ts';

export function makeClick(h: Host, a: Actions, one: { press(what: string, key: string): void }, edit: { press(what: string, key: string): void }, starts: { press(what: string, key: string, value: string): void }, versions: { load(): Promise<void>; press(what: string, key: string): void }, alerts: { load(): Promise<void>; press(what: string, key: string): void }): (e: MouseEvent) => void {
  const { el, emit, open, act, R, lost } = h;
  const S = h.S;
  const c = (): SurfaceCtx => h.ctx();
  void [el, emit, open, act, R, lost, S, c];
  const { runTest, stopTest, saveSteps, doPause, doRun, doRetry } = a;
  void [runTest, stopTest, saveSteps, doPause, doRun, doRetry];
  return (e: MouseEvent): void => {
    if (!S) return;
    const target = e.target as HTMLElement;
    const b = target.closest<HTMLElement>('[data-a]');
    if (S.menu && (!b || (b.dataset['a'] !== 'word' && b.dataset['a'] !== 'pick'))) {
      S.menu = null;
      if (!b) {
        R();
        return;
      }
    }
    if (!b || !el.contains(b)) return;
    const a = b.dataset['a'];
    if (a !== 'copy' && S.copied) S.copied = null;
    const id = b.dataset['id'] ?? '';
    const k = b.dataset['k'] ?? '';
    const i = Number(b.dataset['i']);
    switch (a) {
      case 'agent':
        e.stopPropagation();
        open({ kind: 'agent', id: k });
        break;
      case 'row':
        if (target.closest('[data-a=agent]')) return;
        S.board.open[id] = !S.board.open[id];
        R();
        break;
      case 'prow': {
        const st = (S.project[c().id ?? ''] ??= { open: {} });
        st.open[id] = !st.open[id];
        R();
        break;
      }
      case 'tick':
        S.board.sel = { l: b.dataset['l'] ?? '', i };
        R();
        break;
      case 'step':
        S.board.step[k] = !S.board.step[k];
        R();
        break;
      case 'exact': {
        const l = loopById(S, id);
        const x = l?.steps?.list[i];
        if (!l || !x) return;
        x.ex = 1;
        x.made = 1;
        x.s = '0.2 s';
        x.t = x.exactText ?? x.t;
        S.board.step[id + i] = false;
        S.board.note = `Done. “${plainOf(x.t)}” now runs the same way every time, without an agent.`;
        emit({ type: 'exact', id, step: i });
        void act('run.exact', { id, step: i }).catch(() => lost('That change was not saved.'));
        R();
        break;
      }
      case 'word': {
        const n = Number(b.dataset['n']);
        S.menu = S.menu && S.menu.k === k && S.menu.n === n ? null : { k, n };
        R();
        break;
      }
      case 'pick': {
        const n = Number(b.dataset['n']);
        const [lid = '', part = ''] = k.split(':');
        const l = loopById(S, lid);
        const v = b.dataset['v'] ?? '';
        if (l) {
          const patch: { sum?: string; steps?: Loop['steps']; who?: string; sleep?: string } = {};
          if (part === 't') {
            const st = ensureSteps(l);
            st.trigger = setWord(st.trigger ?? '', n, v);
            patch.steps = st;
          } else if (part === 's') {
            l.sum = setWord(sumText(l), n, v);
            patch.sum = l.sum;
          } else if (part === 'w') {
            S.page.who[lid] = setWord(S.page.who[lid] ?? who0(), n, v);
            patch.who = S.page.who[lid];
          } else if (part === 'z') {
            S.page.sleep[lid] = setWord(S.page.sleep[lid] ?? SLEEP0, n, v);
            patch.sleep = S.page.sleep[lid];
          } else {
            const x = ensureSteps(l).list[Number(part)];
            if (x) x.t = setWord(x.t, n, v);
            patch.steps = l.steps;
          }
          emit({ type: 'step', id: lid, text: v });
          void act('run.save', { id: lid, patch }).catch(() => lost('That change was not saved.'));
        }
        S.menu = null;
        R();
        break;
      }
      case 'test':
        void runTest(id).then(R);
        break;
      case 'testx':
        stopTest(id);
        S.board.test[id] = false;
        R();
        break;
      case 'rm': {
        const l = loopById(S, id);
        if (!l?.steps) return;
        const x = l.steps.list.splice(i, 1)[0];
        if (x) S.board.undo = { l: id, i, x };
        emit({ type: 'removestep', id });
        saveSteps(l);
        R();
        break;
      }
      case 'undo': {
        const u = S.board.undo;
        const l = u ? loopById(S, u.l) : undefined;
        if (u && l?.steps) {
          l.steps.list.splice(u.i, 0, u.x);
          S.board.undo = null;
          saveSteps(l);
          R();
        }
        break;
      }
      case 'sendtest':
        emit({ type: 'sendtest', id });
        void act('run.sendTest', { id }).then(
          (r) => {
            if (S) S.board.out[id] = (r as { line: string }).line;
            R();
          },
          () => lost('The test was not sent.'),
        );
        break;
      case 'onerun':
      case 'onestep':
      case 'again':
      case 'notagain':
      case 'stoprun':
      case 'resume':
        one.press(b.dataset['a'] ?? '', k);
        break;
      case 'startedit':
      case 'startadd':
      case 'startkind':
      case 'startsave':
      case 'startcancel':
      case 'startrm':
      case 'startevery':
      case 'startday':
      case 'startset':
      case 'hooknew':
      case 'hooksure':
      case 'hookkeep':
        starts.press(b.dataset['a'] ?? '', k, b.dataset['v'] ?? '');
        break;
      case 'verask':
      case 'vergo':
      case 'verkeep':
        versions.press(b.dataset['a'] ?? '', k);
        break;
      case 'addstep':
      case 'newstep':
      case 'movestep':
      case 'rmstep':
      case 'keepstep':
      case 'editstep':
      case 'savestep':
      case 'golive':
      case 'dropdraft':
        edit.press(b.dataset['a'] ?? '', k);
        break;
      case 'older':
        openOld(c().older, id as OlderId);
        break;
      case 'loop':
        e.stopPropagation();
        open({ kind: 'loop', id });
        break;
      case 'spend':
        S.page.spendOpen[id] = !S.page.spendOpen[id];
        R();
        break;
      case 'ptab':
        S.page.tab[id] = b.dataset['v'] ?? 'steps';
        S.menu = null;
        R();
        if (S.page.tab[id] === 'versions') void versions.load();
        if (S.page.tab[id] === 'settings') void alerts.load();
        break;
      case 'aladd':
      case 'alwho':
      case 'alperson':
      case 'alwhen':
      case 'alwhere':
      case 'alchan':
      case 'alstep':
      case 'alhours':
      case 'alto':
      case 'alshare':
      case 'alundo':
        alerts.press(b.dataset['a'] ?? '', k);
        break;
      case 'who':
        S.page.whoOpen[id] = !S.page.whoOpen[id];
        R();
        break;
      case 'runopen':
        S.page.runOpen[k] = !S.page.runOpen[k];
        R();
        break;
      case 'pretry':
        S.board.note = '';
        void doRetry(id);
        break;
      case 'grip':
        break;
      case 'subs':
        S.board.subs[id] = !S.board.subs[id];
        R();
        break;
      case 'copy': {
        S.copied = id;
        const l = loopById(S, id);
        emit({ type: 'copy', id, text: l?.addr ?? '' });
        R();
        break;
      }
      case 'switch':
        S.paused['dr'] = false;
        S.board.fail = null;
        S.board.note = 'Running on ChatGPT Plus now. Nothing was lost.';
        emit({ type: 'switch', id: 'dr', to: 'ChatGPT Plus' });
        void act('run.switch', { id: 'dr', to: 'ChatGPT Plus' }).catch(() => lost('Could not switch. Nothing was changed.'));
        R();
        break;
      case 'repair':
        S.board.repair = !S.board.repair;
        R();
        break;
      case 'connectai':
        open({ kind: 'settings', id: 'ai' });
        break;
      case 'share':
        open({ kind: 'settings', id: 'ai' });
        break;
      case 'rest': {
        const v = b.dataset['v'] ?? '';
        const x = (S.board.rest ?? []).find((y) => y.id === k);
        if (v === 'runtime') {
          open({ kind: 'sys', id: 'runtime' });
          return;
        }
        if (!x) return;
        if (v === 'runit') {
          x.done = true;
          S.board.note = `Invoice run started. It still waits for ${castName("jordan")}’s OK before anything is sent.`;
          emit({ type: 'run', id: 'ir' });
        }
        if (v === 'raise') {
          x.done = true;
          S.board.note = 'Follow-up budget raised to $800. It is running again.';
          emit({ type: 'raise', id: 'fu' });
        }
        if (v === 'stop') {
          x.done = true;
          S.paused['fu'] = true;
          S.board.note = 'Follow-up stopped. Nothing it did is undone.';
          emit({ type: 'stop', id: 'fu' });
        }
        void act('run.rest', { id: k, v }).catch(() => lost('That did not go through. Nothing was changed.'));
        R();
        break;
      }
      case 'showslept':
        for (const x of ['ic', 'bc', 'sc']) S.board.open[x] = true;
        S.board.sel = { l: 'ic', i: 0 };
        R();
        el.querySelector('.rn-row.open')?.scrollIntoView({ block: 'start' });
        break;
      case 'retry':
        void doRetry('sc');
        break;
      case 'askotto':
        open({ kind: 'agent', id: 'otto' });
        break;
      case 'proj':
        open({ kind: 'project', id });
        break;
      case 'vault':
        open({ kind: 'vault' });
        break;
      case 'ledger':
        open({ kind: 'ledger', id: 'all' });
        break;
      case 'pause':
        doPause(id, !S.paused[id]);
        break;
      case 'runnow':
        void doRun(id);
        break;
      case 'addopen':
        S.board.add = !S.board.add;
        S.board.note = '';
        R();
        el.querySelector<HTMLInputElement>('[data-in=add]')?.focus();
        break;
      case 'usetpl':
        S.board.addText = S.b.templates[i] ?? '';
        R();
        break;
      case 'addx':
        S.board.add = false;
        S.board.addText = '';
        R();
        break;
      case 'addgo': {
        const typed = S.board.addText;
        const u = parse(typed);
        if (!u) return;
        const nid = 'n' + S.b.loops.length;
        const P0 = u.wt ? 'inv' : 'support';
        const nl: Loop = {
          id: nid,
          p: P0,
          tl: u.tl,
          n: u.name,
          when: u.when,
          a: u.a,
          last: 'Not run yet',
          next: u.next,
          uses: u.uses,
          ticks: [],
          hist: [],
          ev: u.when.startsWith('When'),
          long: !!u.wt,
        };
        if (u.wt) nl.whenHtml = `<b class="rn-an">${E(u.app1 ?? '')}</b> then <b class="rn-an">${E(u.app2 ?? '')}</b>`;
        const at = S.b.loops.map((l) => l.p).lastIndexOf(P0);
        S.b.loops.splice(at + 1, 0, nl);
        S.board.add = false;
        S.board.addText = '';
        S.board.open[nid] = true;
        S.board.note = '';
        emit({ type: 'added', id: nid, text: u.name });
        void act('run.add', { text: u.name, loop: nl }).then(
          () => {
            S.board.note = `Started. ${whoName(u.a, AG[u.a])} will run it ${u.next.toLowerCase()}.`;
            R();
          },
          () => {
            S.b.loops = S.b.loops.filter((x) => x.id !== nid);
            delete S.board.open[nid];
            // The typed sentence goes back in the box, unless a new one is already there.
            if (!S.board.addText) {
              S.board.add = true;
              S.board.addText = typed;
            }
            lost('It was not started. Nothing was changed.');
          },
        );
        R();
        break;
      }
      case 'askopen':
        S.askOpen[id] = !S.askOpen[id];
        R();
        break;
      case 'askgo': {
        const v = (S.askText[id] ?? '').trim();
        if (!v) return;
        delete S.asked[id];
        // "Understood" is said only once the change was taken
        void act('run.ask', { id, text: v }).then(
          () => {
            S.asked[id] = 'Understood. Vyre will change it and tell you when it is done.';
            emit({ type: 'ask', id, text: v });
            R();
          },
          () => lost('That was not sent.'),
        );
        S.askText[id] = '';
        R();
        break;
      }
      default:
        break;
    }
  };

}
