// Small pure helpers of the Automations surface: escaping, icons, the pressable words inside a sentence, and reading a typed sentence.
import { whoName } from "../../../../lib/who.ts";
import { castName } from '../cast.ts';
import { esc } from '../esc.ts';
import type { AgentKey, Step, Steps, Understood } from './types.ts';

/** The noun for a thing in this place. One constant (WORDS.md): change it here only. */
export const NOUN: [string, string] = ['automation', 'automations'];
export const nn = (n: number): string => NOUN[n === 1 ? 0 : 1];
export const Nn = (n: number): string => nn(n).charAt(0).toUpperCase() + nn(n).slice(1);

/** Every value that came from data goes through this before it enters markup. */
export const E = esc;

const P = (d: string, w = 1.6): string =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export { P };
export const I = {
  list: P(
    '<path d="M5.5 4.5H13M5.5 8H13M5.5 11.5H13M2.6 4.5h.01M2.6 8h.01M2.6 11.5h.01" stroke-width="1.8"/>',
  ),
  people: P(
    '<circle cx="6" cy="5.6" r="2.3"/><path d="M1.8 13c.4-2.4 2.1-3.6 4.2-3.6s3.8 1.2 4.2 3.6M10.8 3.6a2.2 2.2 0 010 4.2M12.4 9.6c1.4.5 2.3 1.6 2.6 3.2"/>',
  ),
  copyi: P(
    '<rect x="5.5" y="5.5" width="7" height="7" rx="1.5"/><path d="M10.5 5.5v-1a1.5 1.5 0 00-1.5-1.5H4.5A1.5 1.5 0 003 4.5V9a1.5 1.5 0 001.5 1.5h1"/>',
  ),
  xi: P('<path d="M4 4l8 8M12 4l-8 8"/>'),
  undoi: P('<path d="M5.5 6.5H10a3 3 0 010 6H6.5"/><path d="M7.5 4L5 6.5 7.5 9"/>'),
  open: P('<path d="M9.5 3H13v3.5M13 3L7.5 8.5M11 10v2a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1h2"/>'),
  chev: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'),
  check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'),
  plus: P('<path d="M8 3v10M3 8h10"/>'),
  pause: P('<path d="M5.5 3.5v9M10.5 3.5v9"/>'),
  play: P('<path d="M5 3.5l7 4.5-7 4.5z"/>'),
  run: P('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5"/>'),
  key: P('<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5L13 3M11 5l1.6 1.6"/>'),
  grip: P('<path d="M5.5 3.5h0M5.5 8h0M5.5 12.5h0M10.5 3.5h0M10.5 8h0M10.5 12.5h0" stroke-width="2.4"/>'),
};

export const AG: Record<string, string> = { mira: 'Mira', otto: 'Otto', sage: 'Sage', rook: 'Rook' };
/** The company's own agents, as last read. A name is only text: every view puts it through E(). */
const named = new Map<string, string>();
const assistants = new Map<string, string>();
export const nameAgents = (rows: ReadonlyArray<{ id: string; name: string; assistantOf?: string }>): void => {
  named.clear();
  assistants.clear();
  for (const r of rows) {
    named.set(r.id, r.name);
    if (r.assistantOf) assistants.set(r.assistantOf, r.id);
  }
};
export const assistantOf = (person: string): string => assistants.get(person) ?? '';
export const knownAgent = (k: string): boolean => named.has(k);
/** An agent's name as people say it. A real agent that could not be read is not shown by its id. */
export const agName = (k: AgentKey): string => named.get(k) ?? AG[k] ?? (k.startsWith('agt_') ? whoName(k) : k ? k.charAt(0).toUpperCase() + k.slice(1) : '');

/* ---------- the pressable words inside a sentence: {current|other|other} ---------- */

export const WORD = /\{([^}]+)\}/g;
export interface WordSpec {
  cur: string;
  opts: string[];
}
export const wordsOf = (t: string): WordSpec[] => {
  const o: WordSpec[] = [];
  for (const m of t.matchAll(WORD)) {
    const p = (m[1] ?? '').split('|');
    o.push({ cur: p[0] ?? '', opts: p.slice(1) });
  }
  return o;
};
export const plainOf = (t: string): string => t.replace(WORD, (_m, g: string) => g.split('|')[0] ?? '');
export const setWord = (t: string, n: number, v: string): string => {
  let i = -1;
  return t.replace(WORD, (m, g: string) => {
    i++;
    if (i !== n) return m;
    const p = g.split('|');
    p[0] = v;
    return '{' + p.join('|') + '}';
  });
};
export const stepWho = (st: Steps): string => {
  const x = st.list.find((y) => !y.ex && /^Ask \{/.test(y.t));
  return x ? (wordsOf(x.t)[0]?.cur ?? 'The agent') : (st.who ?? 'The agent');
};
export const stepsSentence = (st: Steps): string => {
  if (st.sentence) return st.sentence;
  const n = st.list.length;
  const ex = st.list.filter((x) => x.ex).length;
  const ag = n - ex;
  return ag === 0
    ? `${n} steps. All are exact.`
    : `${n} steps. ${ex} ${ex === 1 ? 'is' : 'are'} exact; ${ag} ${ag === 1 ? 'is' : 'are'} ${stepWho(st)}’s judgement.`;
};

/** What a step line says, kind by kind (Wait, If, Otherwise, For each, Ask an agent, Ask a person, Call an address, Run code). */
export function kindOf(line: string): Step {
  const t = line.trim().replace(/\.$/, '');
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^wait\s+(.+)$/i))) {
    const v = m[1] ?? '';
    return { t: `Wait {${v}|${v === '1 day' ? '' : '1 day|'}2 days|3 days|A week}`.replace('||', '|'), ex: 1, s: 'Waits' };
  }
  if ((m = t.match(/^if\s+(.+?),\s*(.+)$/i))) return { t: `If {${m[1]}|${m[1]}|there is a reply}, ${m[2]}`, ex: 1, s: '0.5 s' };
  if ((m = t.match(/^otherwise,?\s+(.+)$/i))) return { t: `Otherwise, ${m[1]}`, ex: 1, s: '0.1 s' };
  if ((m = t.match(/^(?:for each|repeat for each)\s+(.+?)(?:,\s*(.+))?$/i)))
    return {
      t: `For each {${m[1]}|${m[1]}|clinic that replied|email sent today}${m[2] ? ', ' + m[2] : ''}`,
      ex: 1,
      s: '0.3 s',
    };
  if ((m = t.match(/^ask\s+(mira|otto|sage|rook)\s*(?:to\s+)?(.*)$/i))) {
    const n = (m[1] ?? '').charAt(0).toUpperCase() + (m[1] ?? '').slice(1).toLowerCase();
    return { t: `Ask {${n}|${n}|${castName("mira")}|${castName("otto")}|${castName("sage")}|${castName("rook")}} to ${m[2] || 'decide'}`, ex: 0, c: 2, s: '1.2 s', same: 0, rule: 'run the same way' };
  }
  if ((m = t.match(/^ask\s+(jordan|priya|sam)\s*(?:to\s+)?(.*)$/i))) {
    const n = (m[1] ?? '').charAt(0).toUpperCase() + (m[1] ?? '').slice(1).toLowerCase();
    return { t: `Ask {${n}|${n}|${castName("jordan")}|${castName("priya")}|Sam} to ${m[2] || 'look at it'}`, ex: 1, mk: 'Waits for a person', s: 'Waits' };
  }
  if ((m = t.match(/^call\s+(.+)$/i))) return { t: `Call ${m[1]}`, ex: 1, s: '0.4 s' };
  if ((m = t.match(/^run code:?\s*(.*)$/i))) return { t: `Run code: ${m[1] || 'your code'}`, ex: 1, mk: 'Exact, your code', s: '0.2 s' };
  return { t: t.charAt(0).toUpperCase() + t.slice(1), ex: 1, s: '0.2 s' };
}

/** What Vyre understood from a sentence typed in the add field. */
export const PRESET = 'Check our Google reviews every morning and tell me about any under 4 stars';
export const wtLine = (): string => `When a deal moves to Booked in HubSpot, ${castName("sage")} makes the invoice in Stripe.`;

export function parse(txt: string): Understood | null {
  const t = txt.trim();
  if (!t) return null;
  const wt = t.match(/^when\s+(.+?)\s+in\s+([A-Z][\w]+),?\s+(Mira|Otto|Sage|Rook)\s+(.+?)\s+in\s+([A-Z][\w]+)\.?$/i);
  if (wt) {
    const ag = (wt[3] ?? '').toLowerCase();
    return {
      wt: true,
      ev: wt[1] ?? '',
      app1: wt[2] ?? '',
      a: ag,
      what: wt[4] ?? '',
      app2: wt[5] ?? '',
      w: wt[1] + ' in ' + wt[2],
      when: 'As it happens',
      tell: agName(ag) + ' ' + wt[4] + ' in ' + wt[5],
      name: t.replace(/\.$/, '') + '.',
      tl: 'Deal to invoice',
      next: 'On the next one',
      uses: wt[2] + ' and ' + wt[5],
    };
  }
  if ((/review/i.test(t) && /4 stars?/i.test(t)) || t === PRESET)
    return {
      w: 'Google reviews',
      when: 'Every morning 08:00',
      tell: 'When one is under 4 stars',
      a: 'sage',
      name: 'Watches Google reviews',
      tl: 'Google reviews',
      next: 'Tomorrow 08:00',
      uses: 'The web',
    };
  const when = /hour/i.test(t)
    ? 'Every hour'
    : /night/i.test(t)
      ? 'Every night 02:00'
      : /monday/i.test(t)
        ? 'Every Monday 09:00'
        : /(arrive|comes in|new)/i.test(t)
          ? 'When one arrives'
          : /week/i.test(t)
            ? 'Every week'
            : 'Every morning 08:00';
  let w = (t.split(/\s+(every|each|daily|hourly|nightly|weekly|and tell|and let|then tell)\b/i)[0] ?? '')
    .replace(/^(please\s+)?(check|watch|monitor|look at|keep an eye on)\s+/i, '')
    .replace(/[.]$/, '');
  w = w ? w.charAt(0).toUpperCase() + w.slice(1) : 'What you described';
  const m = t.match(/(?:tell|let|message|ping|email) (?:me|us)\s*(?:about|when|if)?\s*(.+)$/i);
  const tell0 = m
    ? (/^(any|when|if)/i.test(m[1] ?? '') ? (m[1] ?? '') : 'When ' + m[1]).replace(/^any\b/i, 'Any')
    : 'What it finds, once a day';
  return {
    w,
    when,
    tell: tell0.charAt(0).toUpperCase() + tell0.slice(1),
    a: /price|ad|spend/i.test(t) ? 'otto' : 'sage',
    name: 'Watches ' + w.toLowerCase(),
    tl: w.slice(0, 16),
    next: when.startsWith('When') ? 'On the next one' : 'Tomorrow 08:00',
    uses: 'The web',
  };
}

/** A step's field name as words: "webAddress" is "web address". The field's own word stays (a mail has a subject, not an "item"). */
export const fieldWords = (name: string): string => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').toLowerCase().replace(/\bur[li]\b/g, 'address');
