// How the agents are getting better: one agent's trend lines, what it knows, learned, set up and was taught; and one row per agent.
// Ported from prototypes/next-grow. State lives inside mount(); every value from data is escaped; every effect goes through ctx.data.act.
import { faceSvg, normState } from '../faces/draw.ts';
import { esc } from '../esc.ts';
import type { Surface, SurfaceCtx } from '../surface.ts';
import type { Grow, GrowAgent } from './types.ts';
const AGENTS = ['mira', 'otto', 'sage', 'rook'];

const E = esc;
const CHEV = `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>`;

interface Faces {
  face?: (k: string, o: { size: number; state: string }) => string;
  scan?: (e: HTMLElement) => void;
}
const faces = (): Faces => (globalThis as unknown as { VyFaces?: Faces }).VyFaces ?? {};
const face = (k: string, s: number, state: string): string =>
  `<span class="vf v2-faces" data-agent="${E(k)}" data-size="${s}" data-state="${E(state)}" style="--s:${s}px">${AGENTS.includes(k) ? faceSvg(k, s, normState(state)) : ''}</span>`;

/** A thin ink line: no axes, a small dot at the end. */
function line(pts: number[]): string {
  const w = 120;
  const h = 30;
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const n = pts.length - 1;
  const xy = pts.map((v, i): [number, number] => [2 + (n ? i / n : 0) * (w - 4), 3 + (1 - (v - lo) / (hi - lo || 1)) * (h - 6)]);
  const last = xy[n] ?? [0, 0];
  return `<svg class="gw-sp" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xy.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg><i class="gw-dot" style="left:${((last[0] / w) * 100).toFixed(2)}%;top:${((last[1] / h) * 100).toFixed(2)}%"></i>`;
}
const trend = (label: string, text: string, pts: number[]): string => `<div class="gw-tr"><small>${E(label)}</small><b>${E(text)}</b><div class="gw-ln">${line(pts)}</div></div>`;

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx: SurfaceCtx = { ...ctx0 };
  const ac = new AbortController();
  let alive = true;
  let off: () => void = () => undefined;
  let g: Grow | null = null;
  /** The product has answered, even with nothing: then an empty board says so in one quiet line. */
  let heard = false;

  const opn = (kind: string, id: string, inner: string): string => `<button class="gw-row" data-ga="open" data-kind="${E(kind)}" data-k="${E(id)}">${inner}</button>`;
  const tx = (b: string, s: string): string => `<span class="tx"><b>${E(b)}</b><span>${E(s)}</span></span>${CHEV}`;

  const agentId = (): string => (g && g.agents[ctx.id ?? ''] ? (ctx.id as string) : (g?.order[0] ?? 'mira'));
  const agent = (k: string, a: GrowAgent): string => `<div class="gw-pane">
  <header class="gw-hd"><div class="gw-who">${face(k, 36, 'awake')}<div><h1>${E(a.name)}</h1><p>${E(a.role)}</p></div></div>
    <p class="gw-lead">${E(a.head)}</p></header>
  ${a.sf.length > 1 ? `<section class="gw-trs">${trend('Right the first time', `${a.first[0]}% to ${a.first[1]}%`, a.sf)}${trend('Asks per 100 calls', `${a.asks[0]} to ${a.asks[1]}`, a.sa)}</section>` : ''}
  ${a.knows.length ? `<section class="gw-sec"><h2>What ${E(a.name)} knows</h2>${a.knows.map((x) => opn(x[2], x[3], tx(x[0], x[1]))).join('')}</section>` : ''}
  ${a.skills.length ? `<section class="gw-sec"><h2>Skills</h2>${a.skills.map((x) => opn(x[2], x[3], tx(x[0], x[1]))).join('')}</section>` : ''}
  ${a.set.length ? `<section class="gw-sec"><h2>Set up without being asked</h2>${a.set.map((x) => opn('running', k, tx(x[0], x[1]))).join('')}</section>` : ''}
  <section class="gw-sec"><h2>What you taught ${E(a.name)}</h2>${
    a.rules.length
      ? a.rules
          .map(
            (r, i) =>
              `<div class="gw-row gw-rule"><span class="tx"><b>${E(r[0])}</b><span>${E(r[1])}</span></span><button class="gw-rm" data-ga="rm" data-k="${i}" aria-label="Remove ${E(r[0])}">Remove</button></div>`,
          )
          .join('')
      : `<p class="gw-none">No rules from you right now.</p>`
  }</section>
  </div>`;
  const team = (x: Grow): string => `<div class="gw-pane">
  <header class="gw-hd"><p class="gw-lead">${E(x.teamLead)}</p></header>
  <section class="gw-sec gw-team">${x.order
    .map((k) => {
      const a = x.agents[k];
      if (!a) return '';
      return `<button class="gw-trow" data-ga="open" data-kind="agent" data-k="${E(k)}">${face(k, 32, 'awake')}<span class="tx"><b>${E(a.name)}</b><span>${E(a.sum)}</span></span><span class="nums">${a.first[1]}% first time, ${a.asks[1]} asks per 100</span>${CHEV}</button>`;
    })
    .join('')}</section>
  </div>`;

  const render = (): void => {
    if (!alive) return;
    if (!g) {
      if (!heard) return;
      el.classList.add('v2', 'v2-grow');
      el.dataset['theme'] = ctx.theme;
      el.innerHTML = '<div class="gw-pane"><p class="gw-none">Nothing here yet. It fills in as the work goes.</p></div>';
      return;
    }
    const v = ctx.view === 'team' ? 'team' : 'agent';
    const top = el.scrollTop;
    el.classList.add('v2', 'v2-grow');
    el.dataset['theme'] = ctx.theme;
    el.classList.toggle('v-team', v === 'team');
    el.classList.toggle('v-agent', v === 'agent');
    const k = agentId();
    const a = g.agents[k];
    el.innerHTML = v === 'team' ? team(g) : a ? agent(k, a) : ''; // standard-ok: every value is escaped with E() where the markup is built
    faces().scan?.(el);
    el.scrollTop = top;
  };

  void (async () => {
    try {
      g = ((await ctx.data.get('grow.board', {})) ?? null) as Grow | null;
      heard = true;
      render();
      if (alive && !el.firstElementChild) {
        el.classList.add('v2', 'v2-grow');
        el.innerHTML = '<div class="gw-pane"><p class="gw-lead">Nothing here yet. It fills in as the work goes.</p></div>';
      }
      off = ctx.data.watch('grow.board', {}, (v) => {
        g = (v ?? null) as Grow | null;
        heard = true;
        render();
      });
    } catch {
      if (!alive) return;
      el.classList.add('v2', 'v2-grow');
      el.innerHTML = '<div class="gw-pane"><p class="gw-lead">This could not be read. Nothing was changed.</p></div>';
    }
  })();

  el.addEventListener(
    'click',
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ga]');
      if (!b || !el.contains(b) || !g) return;
      const k = b.dataset['k'] ?? '';
      if (b.dataset['ga'] === 'open') ctx.onOpen({ kind: b.dataset['kind'] ?? '', id: k });
      else if (b.dataset['ga'] === 'rm') {
        const id = agentId();
        const a = g.agents[id];
        const i = Number(k);
        const r = a?.rules[i];
        if (!a || !r) return;
        a.rules.splice(i, 1);
        render();
        ctx.onAction({ type: 'remove-rule', agent: id, rule: r[0] });
        void ctx.data.act('grow.removeRule', { agent: id, index: i, rule: r[0] }).catch(() => {
          a.rules.splice(i, 0, r);
          render();
        });
      }
    },
    { signal: ac.signal },
  );

  return {
    update(next: Partial<SurfaceCtx>): void {
      ctx = { ...ctx, ...next };
      render();
    },
    hint: () => 'Ask how the team is getting better',
    unmount(): void {
      alive = false;
      ac.abort();
      off();
      el.innerHTML = '';
      el.classList.remove('v2', 'v2-grow', 'v-team', 'v-agent');
      delete el.dataset['theme'];
    },
  };
}
