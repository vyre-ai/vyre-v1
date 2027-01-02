// What starts a kept automation: shown above its steps, and changed, added or removed there. It saves the same way a step does, so an automation that is on keeps the change as a draft.
import { E } from './words.ts';
import { said } from './one-run.ts';
import type { Host } from './host.ts';
import type { Definition, RefPick, StepBuild } from './queries.ts';
import { fieldsFor, optionWords, triggerSummary, triggerText, triggerValue, writeTriggerField } from '../../../../lib/trigger-fields.ts';
import type { Pick, RefNames, TriggerField } from '../../../../lib/trigger-fields.ts';
import { DAY_SHORT, EVERY_CHOICES, configFromDraft, deviceTimeZone, draftProblem, scheduleOf } from '../../../../lib/schedule-draft.ts';
import type { ScheduleDraft } from '../../../../lib/schedule-draft.ts';

export type Trigger = Definition['triggers'][number];
export type Picks = Partial<Record<Pick, RefPick[]>>;

export interface StartEdit {
  automationId: string;
  /** The place in the list; -1 while a new one is being added. */
  at: number;
  /** The kinds that can be added, and what is saved into. Missing while it is read. */
  build?: StepBuild;
  trigger?: Trigger;
  schedule?: ScheduleDraft;
  /** What was typed in each box, by field name. */
  values: Record<string, string>;
  picks: Picks;
  /** The place of the one Remove was pressed on once. */
  sure?: number;
  failed?: boolean;
  busy?: boolean;
  note?: string;
}

/** A kind of start in a few words, for a list row and for one that is not set up yet. */
const KIND: Record<string, string> = {
  schedule: 'On a schedule', manual: 'When you run it', button: 'A button', webhook: 'A web request', record_change: 'A record changes', form_submit: 'A form is sent',
  email_received: 'An email arrives', chat_message: 'A chat message', spreadsheet_row: 'A spreadsheet row', ci_check: 'A code check', meeting_transcript_ready: 'A meeting transcript',
  journey_stage_entered: 'A stage is entered', journey_stage_left: 'A stage is left', happening: 'Something happens',
};
export const startKind = (key: string): string => KIND[key] ?? 'Something happens';

const namesOf = (picks: Picks): RefNames => {
  const of = (from: Pick) => (value: string): string => picks[from]?.find((p) => p.value === value)?.label ?? value;
  return { type: of('types'), form: of('forms'), journey: of('journeys') };
};

export const startLine = (t: Trigger, picks: Picks): string => {
  const s = triggerSummary(t, namesOf(picks));
  return s.ok ? s.text : `${startKind(t.key)}: not set up yet`;
};

/** The lists the boxes of these starts are picked from. */
export const picksNeeded = (triggers: readonly Trigger[]): Pick[] => [...new Set(triggers.flatMap((t) => fieldsFor(t).flatMap((f) => (f.from ? [f.from] : []))))];

const button = (what: string, text: string, key = '', more = ''): string => `<button class="rn-btn plain" data-a="${what}" data-k="${E(key)}"${more}>${E(text)}</button>`;
const chips = (what: string, rows: Array<[string, string, boolean]>, name = ''): string =>
  `<div class="rn-acts">${rows.map(([k, text, on]) => `<button class="rn-btn${on ? ' pri' : ' plain'}" data-a="${what}" data-k="${E(name || k)}" data-v="${E(k)}" aria-pressed="${on}">${E(text)}</button>`).join('')}</div>`;
const boxed = (label: string, control: string, help = ''): string => `<label class="rn-sef"><span>${E(label)}</span>${control}${help ? `<span>${E(help)}</span>` : ''}</label>`;
const input = (name: string, value: string, more = ''): string => `<input class="rn-inp" data-sf="1" data-k="${E(name)}" value="${E(value)}"${more}>`;

const fieldHtml = (o: StartEdit, t: Trigger, f: TriggerField): string => {
  const value = o.values[f.name] ?? triggerText(f, triggerValue(t, f));
  if (f.name === 'label') return boxed('Name, if you like', input(f.name, value));
  if (f.kind === 'choice') {
    const rows: Array<[string, string, boolean]> = [...(f.required ? [] : [['', 'Any', value === ''] as [string, string, boolean]]), ...(f.options ?? []).map((v): [string, string, boolean] => [v, optionWords(f, v), v === value])];
    return `<div class="rn-sef"><span>${E(f.label)}</span>${chips('startset', rows, f.name)}</div>`;
  }
  const list = f.from ? o.picks[f.from] : undefined;
  if (list?.length) {
    const rows = [{ value: '', label: f.required ? 'Choose one' : 'Any' }, ...list, ...(value && !list.some((p) => p.value === value) ? [{ value, label: value }] : [])];
    return boxed(f.label, `<select class="rn-inp" data-sf="1" data-k="${E(f.name)}">${rows.map((p) => `<option value="${E(p.value)}"${p.value === value ? ' selected' : ''}>${E(p.label)}</option>`).join('')}</select>`, f.help);
  }
  if (f.kind === 'list' || f.kind === 'json') return boxed(f.label, `<textarea class="rn-inp" rows="3" data-sf="1" data-k="${E(f.name)}" placeholder="${E(f.placeholder ?? '')}">${E(value)}</textarea>`, f.help);
  return boxed(f.label, input(f.name, value, ` placeholder="${E(f.placeholder ?? '')}"`), f.help);
};

const scheduleHtml = (d: ScheduleDraft, timezone: string, values: Record<string, string>): string => {
  const every = chips('startevery', [...EVERY_CHOICES.map((c): [string, string, boolean] => [c.key, c.key === 'minutes' ? 'Minutes' : c.key === 'hours' ? 'Hours' : c.label, c.key === d.every]), ['cron', 'Cron line', d.every === 'cron']]);
  const parts = [`<div class="rn-sef"><span>How often</span>${every}</div>`];
  if (d.every === 'minutes' || d.every === 'hours') parts.push(boxed(d.every === 'minutes' ? 'Every how many minutes' : 'Every how many hours', input('n', values['n'] ?? String(d.n), ' inputmode="numeric"')));
  if (d.every === 'week') parts.push(`<div class="rn-sef"><span>On</span>${chips('startday', DAY_SHORT.map((w, i): [string, string, boolean] => [String(i), w, d.days.includes(i)]))}</div>`);
  if (d.every === 'month') parts.push(boxed('Day of the month', input('day', values['day'] ?? String(d.day), ' inputmode="numeric"')));
  if (d.every === 'cron') parts.push(boxed('Cron line', input('cron', values['cron'] ?? d.cron), 'Minute, hour, day, month, weekday.'));
  else if (d.every !== 'minutes') parts.push(boxed(d.every === 'hours' ? 'Starting at' : 'At', input('time', values['time'] ?? d.time, ' placeholder="09:00"'), `Time zone: ${timezone}`));
  return parts.join('');
};

const editHtml = (o: StartEdit): string => {
  const cancel = button('startcancel', 'Cancel');
  const note = o.note ? `<p class="rn-ln1" role="status">${E(o.note)}</p>` : '';
  if (o.failed) return `<div class="rn-se"><p class="rn-ln1">This could not be read.</p><div class="rn-acts">${cancel}</div></div>`;
  if (!o.build) return '<div class="rn-se"><p class="rn-ln1">Reading.</p></div>';
  const t = o.trigger;
  if (!t) return `<div class="rn-se"><div class="rn-acts">${o.build.kinds.map((k) => `<button class="rn-btn" data-a="startkind" data-k="${E(k.key)}">${E(k.title)}</button>`).join('')}${cancel}</div></div>`;
  const schedule = t.key === 'schedule' && o.schedule ? scheduleHtml(o.schedule, scheduleOf(t.config, deviceTimeZone()).timezone, o.values) : '';
  const hint = t.key === 'manual' ? '<p class="rn-ln1">Starts when you press Run now.</p>' : t.key === 'button' ? '<p class="rn-ln1">Starts when someone presses its button on a record. The record type needs a Button field.</p>' : '';
  return `<div class="rn-se">${hint}${schedule}${fieldsFor(t).map((f) => fieldHtml(o, t, f)).join('')}<div class="rn-acts"><button class="rn-btn pri" data-a="startsave"${o.busy ? ' disabled' : ''}>Save</button>${cancel}</div>${note}</div>`;
};

/** A new address for a web request, asked twice: whatever still sends to the old one stops getting through. */
const hookHtml = (state: string | undefined): string => {
  if (state === 'busy') return '<p class="rn-ln1" role="status">Making a new address.</p>';
  if (state === 'ask') return `<p class="rn-ln1">The old address stops working.</p><div class="rn-acts"><button class="rn-btn pri" data-a="hooksure">Make a new address</button><button class="rn-tb" data-a="hookkeep">Keep this one</button></div>`;
  return `<p class="rn-ln1"><button class="rn-tb" data-a="hooknew">New address</button>${state ? ` <span role="status">${E(state)}</span>` : ''}</p>`;
};

export function startsHtml(o: { triggers: readonly Trigger[]; picks: Picks; edit?: StartEdit; canChange: boolean; address?: string; hook?: string }): string {
  const e = o.edit;
  const rows = o.triggers
    .map((t, i) => {
      const line = `<span class="rn-lt">${E(startLine(t, o.picks))}</span>`;
      const acts = !o.canChange
        ? ''
        : e?.sure === i
          ? `<span class="rn-acts"><button class="rn-btn pri" data-a="startrm" data-k="${i}">Remove it</button>${button('startcancel', 'Keep it')}</span>`
          : `<span class="rn-acts">${button('startedit', 'Change', String(i))}${button('startrm', 'Remove', String(i))}</span>`;
      const address = t.key === 'webhook' && o.address ? `<p class="rn-ln1">Send the request to <span class="rn-addr">${E(o.address)}</span></p>${o.canChange ? hookHtml(o.hook) : ''}` : '';
      return `<div class="rn-start">${line}${acts}</div>${address}${e && e.at === i && e.sure === undefined ? editHtml(e) : ''}`;
    })
    .join('');
  const none = o.triggers.length ? '' : '<p class="rn-ln1">Nothing starts it by itself. It runs when you press Run now.</p>';
  const add = !o.canChange ? '' : e && e.at === -1 ? editHtml(e) : `<p class="rn-ln1"><button class="rn-tb" data-a="startadd">${o.triggers.length ? 'Add another way to start' : 'Add a way to start'}</button></p>`;
  const failed = e?.sure !== undefined && e.note ? `<p class="rn-ln1" role="status">${E(e.note)}</p>` : '';
  return `<div class="rn-starts"><p class="rn-ss1">Starts</p>${none}${rows}${add}${failed}</div>`;
}

/** A list that can not be read answers nothing: the box is typed instead. */
export const readPicks = (h: Host, from: Pick): Promise<RefPick[] | undefined> =>
  h.ctx().data.get(`run.${from}`, {}).then((r) => (r as { picks: RefPick[] }).picks, () => undefined);

/** Opening, choosing and saving. `after` reads the automation again once the product changed it. */
export function makeStarts(h: Host, automationId: () => string, after: () => Promise<void>): { press(what: string, key: string, value: string): void; type(key: string, value: string): void } {
  const read = async (o: StartEdit): Promise<void> => {
    try {
      o.build = (await h.ctx().data.get('run.startForm', { id: o.automationId })) as StepBuild;
    } catch {
      o.failed = true;
    }
  };
  const lists = async (o: StartEdit): Promise<void> => {
    if (!o.trigger) return;
    for (const from of picksNeeded([o.trigger])) {
      const picks = await readPicks(h, from);
      if (picks) o.picks[from] = picks;
    }
    if (h.S.start === o) h.R();
  };
  const begin = async (o: StartEdit): Promise<void> => {
    h.S.start = o;
    h.R();
    await read(o);
    if (o.build && o.at >= 0) take(o, o.build.definition.triggers[o.at]);
    if (h.S.start !== o) return;
    h.R();
    await lists(o);
  };
  const take = (o: StartEdit, t: Trigger | undefined): void => {
    if (!t) {
      o.failed = true;
      return;
    }
    o.trigger = structuredClone(t);
    if (t.key === 'schedule') o.schedule = scheduleOf(t.config, deviceTimeZone()).draft;
  };

  /** The trigger as the boxes say it, or what is wrong. */
  const made = (o: StartEdit, t: Trigger): Trigger | { problem: string } => {
    let next = t;
    for (const f of fieldsFor(t)) {
      const v = o.values[f.name];
      if (v === undefined) continue;
      const wrote = writeTriggerField(next, f, v);
      if ('problem' in wrote) return wrote;
      next = wrote;
    }
    const missing = fieldsFor(next).find((f) => f.required && !triggerValue(next, f));
    if (missing) return { problem: `${missing.label} is needed.` };
    if (next.key !== 'schedule' || !o.schedule) return next;
    const d: ScheduleDraft = { ...o.schedule, ...(o.values['n'] === undefined ? {} : { n: Number(o.values['n']) }), ...(o.values['day'] === undefined ? {} : { day: Number(o.values['day']) }), ...(o.values['time'] === undefined ? {} : { time: o.values['time'].trim() }), ...(o.values['cron'] === undefined ? {} : { cron: o.values['cron'] }) };
    const config = configFromDraft(next.config, d, scheduleOf(next.config, deviceTimeZone()).timezone);
    return config ? { ...next, config } : { problem: draftProblem(d) ?? 'Finish the schedule.' };
  };

  const write = async (o: StartEdit, triggers: Trigger[]): Promise<void> => {
    const b = o.build!;
    o.busy = true;
    delete o.note;
    h.R();
    try {
      await h.act('run.saveStep', { id: o.automationId, definition: { ...b.definition, triggers }, ...(b.rev === undefined ? { expectedVersion: b.version } : { expectedRev: b.rev }) });
      if (h.S.start === o) delete h.S.start;
      if (h.S.draft) delete h.S.draft.note;
      await after();
    } catch (e) {
      o.busy = false;
      o.note = `${said(e, "It was not saved.")}`;
    }
    h.R();
  };

  const remove = async (at: number): Promise<void> => {
    const was = h.S.start;
    const o: StartEdit = { automationId: automationId(), at, values: {}, picks: {}, sure: at };
    h.S.start = o;
    if (was?.sure !== at || was.automationId !== o.automationId) return h.R();
    o.busy = true;
    await read(o);
    if (o.build) return write(o, o.build.definition.triggers.filter((_, i) => i !== at));
    o.note = 'Not removed. It could not be read.';
    h.R();
  };

  const newAddress = async (): Promise<void> => {
    const s = h.S.starts;
    if (!s || s.hook !== 'ask') return;
    s.hook = 'busy';
    h.R();
    try {
      s.address = ((await h.act('run.newWebhook', { id: s.id })) as { url: string }).url;
      s.hook = 'Made. Give the new one to whatever sends to it.';
    } catch (e) {
      s.hook = said(e, 'No new address was made. The old one still works.');
    }
    h.R();
  };

  return {
    press(what, key, value) {
      const o = h.S.start;
      const fresh = (at: number): StartEdit => ({ automationId: automationId(), at, values: {}, picks: {} });
      if (what === 'hooksure') void newAddress();
      else if (what === 'hooknew' || what === 'hookkeep') {
        if (!h.S.starts) return;
        if (what === 'hooknew') h.S.starts.hook = 'ask';
        else delete h.S.starts.hook;
        h.R();
      } else if (what === 'startedit') void begin(fresh(Number(key)));
      else if (what === 'startadd') void begin(fresh(-1));
      else if (what === 'startrm') void remove(Number(key));
      else if (what === 'startcancel') {
        delete h.S.start;
        h.R();
      } else if (!o) return;
      else if (what === 'startkind') {
        take(o, { key } as Trigger);
        h.R();
        void lists(o);
      } else if (what === 'startset') {
        o.values[key] = value;
        h.R();
      } else if (what === 'startevery' && o.schedule) {
        o.schedule.every = value as ScheduleDraft['every'];
        h.R();
      } else if (what === 'startday' && o.schedule) {
        const day = Number(value);
        const days = o.schedule.days;
        o.schedule.days = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort();
        h.R();
      } else if (what === 'startsave' && o.trigger && o.build && !o.busy) {
        const t = made(o, o.trigger);
        if ('problem' in t) {
          o.note = t.problem;
          return h.R();
        }
        const triggers = [...o.build.definition.triggers];
        if (o.at < 0) triggers.push(t);
        else triggers[o.at] = t;
        void write(o, triggers);
      }
    },
    type(key, value) {
      if (h.S.start) h.S.start.values[key] = value;
    },
  };
}
