// What a project is made of: the nine parts and two guards (made), how a project is put together as it happens (assemble), and the plain explanation (parts).
// Ported from prototypes/next-make. State lives inside mount(); every value from data is escaped; every effect goes through ctx.data.act.
import { CastName, castName } from '../cast.ts';
import { faceSvg, normState } from '../faces/draw.ts';
import { esc } from '../esc.ts';
import type { Surface, SurfaceCtx } from '../surface.ts';
import type { Kinds, KindRow, Made, Part, Setup } from './types.ts';
const AGENTS = ['mira', 'otto', 'sage', 'rook'];

const E = esc;
const P = (d: string, w = 1.6): string =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CHEV = P('<path d="M6 4l4 4-4 4"/>');
const TICK = P('<path d="M3.5 8.5l3 3 6-7" />', 2);

interface Faces {
  face?: (k: string, o: { size: number; state: string }) => string;
  scan?: (e: HTMLElement) => void;
}
const faces = (): Faces => (globalThis as unknown as { VyFaces?: Faces }).VyFaces ?? {};
const face = (k: string, s: number, state: string): string =>
  `<span class="vf v2-faces" data-agent="${E(k)}" data-size="${s}" data-state="${E(state)}" style="--s:${s}px">${AGENTS.includes(k) ? faceSvg(k, s, normState(state)) : ''}</span>`;
const scan = (el: HTMLElement): void => faces().scan?.(el);

const VIEWS = ['made', 'assemble', 'parts'];

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx: SurfaceCtx = { ...ctx0 };
  const ac = new AbortController();
  let alive = true;
  let off: () => void = () => undefined;
  let cancel: () => void = () => undefined;
  const open: Record<string, boolean> = {};
  const seeded = new Set<string>();
  let draft = '';
  let sent = '';
  let made: Made | null = null;
  let kinds: Kinds | null = null;
  let setup: Setup | null = null;
  /** The product has answered this view, even with nothing: then the view says so in one quiet line. */
  let heard = false;

  const view = (): string => (VIEWS.includes(ctx.view) ? ctx.view : 'made');
  const id = (): string => ctx.id ?? 'calls';
  const tokens = (): string[] => (ctx.start ?? []).map(String);
  const mode = (): 'live' | 'still' | 'done' => (tokens().includes('done') ? 'done' : tokens().includes('still') ? 'still' : 'live');

  const row = (p: Part): string => {
    const o = !!open[p.k];
    const its = o
      ? `<div class="mk-its">${p.items
          .map(
            (x) =>
              `<button class="mk-it" data-a="open" data-kind="${E(x[2] ?? '')}" data-k="${E(x[3] ?? '')}">${x[2] === 'agent' && p.k === 'agents' ? face(x[3] ?? '', 22, 'resting') : ''}<span class="t">${E(x[0])}</span><span class="d">${E(x[1])}</span>${CHEV}</button>`,
          )
          .join('')}</div>`
      : '';
    return `<div class="mk-part${o ? ' open' : ''}"><button class="mk-hd" data-a="tog" data-k="${E(p.k)}" aria-expanded="${o}"><span class="mk-n">${p.n}</span><span class="mk-tx"><b>${E(p.name)}</b><span>${E(p.sum)}</span></span>${CHEV}</button>${its}</div>`;
  };
  const viewMade = (m: Made): string => `<div class="mk-pane">
  <header>
  <p class="mk-lead" style="font-weight:600">${E(m.lead)}</p></header>
  <section class="mk-sec"><h2>Parts</h2>${m.parts.map(row).join('')}</section>
  <section class="mk-sec"><h2>Guards</h2>${m.guards.map(row).join('')}</section>
  <section class="mk-ask"><p class="mk-sent" data-sent>${E(sent)}</p></section></div>`;
  const prow = (r: KindRow): string => `<div class="mk-pr"><b>${E(r[0])}</b><p>${E(r[1])}</p>${r[2] ? `<small>In this Space: ${E(r[2])}</small>` : ""}</div>`;
  const viewParts = (k: Kinds): string => `<div class="mk-pane">
  <header>
  <p class="mk-lead">${E(k.lead)}</p>
  </header>
  <section class="mk-sec mk-pl"><h2>Parts</h2>${k.parts.map(prow).join('')}</section>
  <section class="mk-sec"><h2>Guards</h2>${k.guards.map(prow).join('')}</section></div>`;
  const viewAssemble = (s: Setup): string => `<div class="mk-pane">
  <header><p class="mk-eyebrow">Your goal</p><h1 class="mk-goal">${E(s.goal)}</h1>
  <p class="mk-sub" data-r="sub"></p></header>
  <div class="mk-ar-list" data-r="list"></div><div data-r="ready"></div></div>`;

  /** Rows are patched in place, so a working face keeps moving while its words change. */
  const paint = (): void => {
    if (!setup) return;
    const list = el.querySelector<HTMLElement>('[data-r=list]');
    const rd = el.querySelector<HTMLElement>('[data-r=ready]');
    const sub = el.querySelector<HTMLElement>('[data-r=sub]');
    if (!list || !rd) return;
    setup.steps.forEach((s, i) => {
      let r = list.children[i] as HTMLElement | undefined;
      if (s.state === 'waiting') {
        r?.remove();
        return;
      }
      if (!r) {
        r = document.createElement('div');
        r.className = 'mk-ar';
        r.innerHTML = '<span class="mk-lead2"></span><span class="t"></span>';
        list.appendChild(r);
      }
      if (r.dataset['s'] !== s.state) {
        r.dataset['s'] = s.state;
        r.classList.toggle('done', s.state === 'done');
        (r.firstElementChild as HTMLElement).innerHTML = s.state === 'done' ? `<span class="mk-tick">${TICK}</span>` : face(s.ag, 26, 'working'); // standard-ok: every value is escaped with E() where the markup is built
        if (s.state !== 'done') scan(r);
      }
      const t = r.lastElementChild as HTMLElement;
      if (t.textContent !== s.text) t.textContent = s.text;
    });
    const all = setup.steps.every((s) => s.state === 'done');
    if (sub) sub.textContent = all ? 'Everything is set up.' : `${CastName("mira")} is setting up the workspace. It takes about a minute.`;
    if (setup.ready && !rd.firstChild) {
      rd.innerHTML = `<div class="mk-ready"><button class="mk-rd" data-a="open" data-kind="goal" data-k="${E(id())}"><b>${E(setup.readyText)}</b><span class="mk-btn">Open the project</span></button>${mode() === 'live' ? '<button class="mk-again" data-a="again">Watch it again</button>' : ''}</div>`; // standard-ok: every value is escaped with E() where the markup is built
    } else if (!setup.ready && rd.firstChild) rd.innerHTML = '';
  };

  const nothing = (): void => {
    el.innerHTML = '<div class="mk-pane"><p class="mk-lead">Nothing here yet. It fills in as the work goes.</p></div>';
  };

  const render = (): void => {
    if (!alive) return;
    const v = view();
    const top = el.scrollTop;
    el.classList.add('v2', 'v2-make');
    el.dataset['theme'] = ctx.theme;
    for (const x of VIEWS) el.classList.toggle('v-' + x, x === v);
    el.classList.toggle('still', tokens().includes('still'));
    if (v === 'parts') {
      if (kinds) el.innerHTML = viewParts(kinds); // standard-ok: every value is escaped with E() where the markup is built
      else if (heard) nothing();
    } else if (v === 'assemble') {
      if (setup) {
        const had = el.querySelector('[data-r=list]');
        if (!had) el.innerHTML = viewAssemble(setup); // standard-ok: every value is escaped with E() where the markup is built
        paint();
      } else if (heard) nothing();
    } else if (made) el.innerHTML = viewMade(made); // standard-ok: every value is escaped with E() where the markup is built
    else if (heard) nothing();
    scan(el);
    el.scrollTop = top;
  };

  const subscribe = (): void => {
    off();
    off = () => undefined;
    if (view() === 'assemble' && mode() === 'live')
      off = ctx.data.watch('make.setup', { id: id(), mode: 'live' }, (v) => {
        setup = (v ?? null) as Setup | null;
        heard = true;
        render();
      });
  };

  const load = async (): Promise<void> => {
    const v = view();
    const at = id();
    const left = (): boolean => !alive || view() !== v || id() !== at; // another one was opened while this was read
    heard = false;
    try {
      if (v === 'parts') {
        const got = ((await ctx.data.get('make.kinds', {})) ?? null) as Kinds | null;
        if (left()) return;
        kinds = got;
      } else if (v === 'assemble') {
        el.innerHTML = '';
        const got = ((await ctx.data.get('make.setup', { id: at, mode: mode() })) ?? null) as Setup | null;
        if (left()) return;
        setup = got;
        subscribe();
      } else {
        const got = ((await ctx.data.get('make.made', { id: at })) ?? null) as Made | null;
        if (left()) return;
        made = got;
        const key = `${id()}:${tokens().join('|')}`;
        if (!seeded.has(key)) {
          seeded.add(key);
          for (const x of tokens()) if (x.startsWith('open=')) for (const k of x.slice(5).split('+')) open[k] = true;
        }
      }
      heard = true;
      render();
      if (alive && !el.firstElementChild) {
        el.classList.add('v2', 'v2-make');
        el.innerHTML = '<div class="mk-pane"><p class="mk-lead">Nothing here yet. It fills in as the work goes.</p></div>';
      }
    } catch {
      if (left()) return;
      el.classList.add('v2', 'v2-make');
      el.innerHTML = '<div class="mk-pane"><p class="mk-lead">This could not be read. Nothing was changed.</p></div>';
    }
  };

  /** While a set-up is under way, ask for the next moment every 200 ms on the shared clock until it is ready. */
  const pump = (): void => {
    cancel();
    if (!alive || view() !== 'assemble' || setup?.ready) return;
    cancel = ctx.later(200, () => {
      void ctx.data.act('make.tick', { sec: 0.2 }).then(pump);
    });
  };

  const send = (): void => {
    const text = draft.trim();
    if (!text) return;
    draft = '';
    sent = `Sent to ${castName("mira")}. She will add it, tell you when it is done, and ask first if it needs a new access.`;
    render();
    ctx.onAction({ type: 'change', id: id(), text });
    void ctx.data.act('make.change', { id: id(), text }).catch(() => {
      sent = 'That was not sent. Nothing was changed.';
      render();
    });
  };

  el.addEventListener(
    'click',
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!b || !el.contains(b)) return;
      const a = b.dataset['a'];
      const k = b.dataset['k'] ?? '';
      if (a === 'tog') {
        open[k] = !open[k];
        render();
      } else if (a === 'open') ctx.onOpen({ kind: b.dataset['kind'] ?? '', id: k });
      else if (a === 'again') {
        void ctx.data
          .act('make.replay', { id: id() })
          .then(() => load())
          .then(pump);
      }
    },
    { signal: ac.signal },
  );

  void load();

  return {
    update(next: Partial<SurfaceCtx>): void {
      const before = `${view()}:${id()}`;
      ctx = { ...ctx, ...next };
      if (before !== `${view()}:${id()}`) {
        el.innerHTML = '';
        void load();
      } else render();
    },
    say(text: string): boolean {
      const v = String(text || '').trim();
      if (!v || !el.isConnected || view() !== 'made') return false;
      draft = v;
      send();
      return true;
    },
    hint: () => 'Ask or change what this is made of',
    unmount(): void {
      alive = false;
      ac.abort();
      off();
      cancel();
      el.innerHTML = '';
      el.classList.remove('v2', 'v2-make', 'still', ...VIEWS.map((x) => 'v-' + x));
      delete el.dataset['theme'];
    },
  };
}
