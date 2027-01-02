// One step of a kept automation, opened under its row: its own fields, saved as a draft when the automation is on, and then made live or thrown away.
import { E, fieldWords } from './words.ts';
import { said } from './one-run.ts';
import type { Host } from './host.ts';
import { addStep, canRemove, lastStep, moveStep, removeStep } from './step-graph.ts';
import type { Definition, SeatAgent, StepBuild, StepForm } from './queries.ts';

export interface EditField {
  name: string;
  kind: 'text' | 'number' | 'yesno' | 'choice' | 'fixed';
  choices: string[];
  /** What the box shows. */
  value: string;
}

export interface StepEdit {
  automationId: string;
  step: string;
  form: StepForm | null;
  failed?: boolean;
  agents?: SeatAgent[];
  /** What is in each box now, by field name; `title` is the step's name. */
  values: Record<string, string>;
  busy?: boolean;
  note?: string;
  /** Remove was pressed once: the page has said what it will do and waits for the second press. */
  sure?: boolean;
}

export interface StepAdd {
  automationId: string;
  /** The step it goes after; empty at the end of the list. */
  after: string;
  build?: StepBuild;
  failed?: boolean;
  busy?: boolean;
  note?: string;
}

/** The accounts a step uses are picked where the app is connected, never typed here. */
const ACCOUNT = new Set(['connectionId', 'mailboxId', 'numberId', 'connector']);

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const kindOf = (prop: Record<string, unknown>, value: unknown): Pick<EditField, 'kind' | 'choices'> => {
  const choices = Array.isArray(prop['enum']) ? prop['enum'].filter((x): x is string => typeof x === 'string') : [];
  const raw = Array.isArray(prop['type']) ? prop['type'].find((x) => x !== 'null') : prop['type'];
  if (value !== undefined && value !== null && typeof value === 'object') return { kind: 'fixed', choices: [] };
  if (choices.length) return { kind: 'choice', choices };
  if (raw === 'boolean') return { kind: 'yesno', choices: [] };
  if ((raw === 'number' || raw === 'integer') && typeof value !== 'string') return { kind: 'number', choices: [] };
  if (raw === 'string' || typeof value === 'string') return { kind: 'text', choices: [] };
  return { kind: 'fixed', choices: [] };
};

const shown = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : String(v));

/** The fields this kind of step takes, then anything else the step already holds. */
export function fieldsOf(schema: unknown, input: Record<string, unknown>): EditField[] {
  const props = record(record(schema)['properties']);
  const names = [...new Set([...Object.keys(props), ...Object.keys(input)])].filter((n) => !ACCOUNT.has(n));
  return names.map((name) => ({ name, ...kindOf(record(props[name]), input[name]), value: shown(input[name]) }));
}

/** The definition with only what was really changed in this one step. An emptied number or choice is taken out, an emptied text stays as empty text. */
export function withChanges(definition: Definition, step: string, fields: readonly EditField[], values: Record<string, string>): Definition | { wrong: string } {
  const next = structuredClone(definition);
  const node = next.nodes.find((n) => n.id === step);
  if (!node) return { wrong: 'This step is not there any more.' };
  if (values['title'] !== undefined && values['title'] !== (node.title ?? '')) {
    if (values['title'].trim()) node.title = values['title'].trim();
    else delete node.title;
  }
  const input: Record<string, unknown> = { ...node.input };
  for (const f of fields) {
    const v = values[f.name];
    if (f.kind === 'fixed' || v === undefined || v === f.value) continue;
    if (f.kind === 'text') input[f.name] = v;
    else if (v.trim() === '') delete input[f.name];
    else if (f.kind === 'yesno') input[f.name] = v === 'true';
    else if (f.kind === 'number') {
      if (!Number.isFinite(Number(v))) return { wrong: `${label(f.name)} needs a number.` };
      input[f.name] = Number(v);
    } else input[f.name] = v;
  }
  node.input = input;
  const who = values['who'];
  if (who !== undefined && who !== 'keep') {
    // the same two fields the old page wrote: the seat, and the agent it is run by
    const ai = { ...(node.ai as Record<string, unknown> | undefined) };
    delete ai['assigned'];
    delete ai['agentId'];
    node.ai = (who ? { ...ai, assigned: { kind: 'agent', id: who }, agentId: who } : ai) as NonNullable<typeof node.ai>;
  }
  return next;
}

/** Nobody's Assistant, and no agent from somebody's own computer, may be given a shared automation's work; in your own, yours may. The server decides the same. */
const seatPick = (o: StepEdit): string => {
  const seat = o.form?.seat;
  if (!seat || !o.agents) return '';
  const may = o.agents.filter((a) => (a.kind !== 'assistant' && a.runtime !== 'outside') || (seat.kind === 'personal' && a.ownerId === seat.ownerId));
  const now = o.values['who'] ?? seat.value ?? 'keep';
  const rows: Array<[string, string]> = [...(seat.value === null ? [['keep', 'A person or a group, as now'] as [string, string]] : []), ['', 'Not chosen'], ...may.map((a): [string, string] => [a.id, a.name])];
  if (now && now !== 'keep' && !may.some((a) => a.id === now)) rows.push([now, o.agents.find((a) => a.id === now)?.name ?? 'An agent that is no longer here']);
  return `<label class="rn-sef"><span>Who does this</span><select class="rn-inp" data-se="1" data-k="who">${rows.map(([v, t]) => `<option value="${E(v)}"${v === now ? ' selected' : ''}>${E(t)}</option>`).join('')}</select></label>`;
};

const label = (name: string): string => {
  const said = fieldWords(name);
  return said.charAt(0).toUpperCase() + said.slice(1);
};

const box = (f: EditField, value: string): string => {
  const at = `data-se="1" data-k="${E(f.name)}"`;
  const options = (rows: Array<[string, string]>): string => rows.map(([v, t]) => `<option value="${E(v)}"${v === value ? ' selected' : ''}>${E(t)}</option>`).join('');
  if (f.kind === 'fixed') return `<span class="rn-sefix">${E(f.value || 'Nothing set')}. This one is set up elsewhere.</span>`;
  if (f.kind === 'choice') return `<select class="rn-inp" ${at}>${options([['', 'Not set'], ...f.choices.map((c): [string, string] => [c, fieldWords(c)])])}</select>`;
  if (f.kind === 'yesno') return `<select class="rn-inp" ${at}>${options([['', 'Not set'], ['true', 'Yes'], ['false', 'No']])}</select>`;
  if (f.kind === 'number') return `<input class="rn-inp" inputmode="decimal" ${at} value="${E(value)}">`;
  return `<textarea class="rn-inp" rows="${Math.min(6, Math.max(1, value.split('\n').length))}" ${at}>${E(value)}</textarea>`;
};

export function stepEditHtml(o: StepEdit): string {
  if (o.failed) return '<div class="rn-se"><p class="rn-ln1">This step could not be read.</p></div>';
  const form = o.form;
  if (!form) return '<div class="rn-se"><p class="rn-ln1">Reading this step.</p></div>';
  const fields = form.fields.map((f) => `<label class="rn-sef"><span>${E(label(f.name))}</span>${box(f, o.values[f.name] ?? f.value)}</label>`).join('');
  const name = `<label class="rn-sef"><span>Name of this step</span><input class="rn-inp" data-se="1" data-k="title" value="${E(o.values['title'] ?? form.title)}" placeholder="${E(form.kindWords)}"></label>`;
  const mv = (by: -1 | 1, what: string): string => (moveStep(form.definition, o.step, by) ? `<button class="rn-btn plain" data-a="movestep" data-k="${by}"${o.busy ? ' disabled' : ''}>${what}</button>` : '');
  const remove = !canRemove(form.definition, o.step)
    ? ''
    : o.sure
      ? `<span class="rn-ln1">This step is taken out of the automation.</span><button class="rn-btn pri" data-a="rmstep"${o.busy ? ' disabled' : ''}>Remove it</button><button class="rn-btn plain" data-a="keepstep">Keep it</button>`
      : '<button class="rn-btn plain" data-a="rmstep">Remove step</button>';
  const shape = `<div class="rn-acts">${mv(-1, 'Move up')}${mv(1, 'Move down')}<button class="rn-btn plain" data-a="addstep" data-k="${E(o.step)}">Add a step below</button>${remove}</div>`;
  return `<div class="rn-se">${name}${seatPick(o)}${fields}<div class="rn-acts"><button class="rn-btn pri" data-a="savestep"${o.busy ? ' disabled' : ''}>Save</button><button class="rn-btn plain" data-a="editstep" data-k="${E(o.step)}">Cancel</button></div>${shape}${o.note ? `<p class="rn-ln1" role="status">${E(o.note)}</p>` : ''}</div>`;
}

/** The kinds of step that can be added, opened where "Add a step" was pressed. */
export function stepAddHtml(a: StepAdd): string {
  const body = a.failed
    ? '<p class="rn-ln1">The kinds of step could not be read.</p>'
    : !a.build
      ? '<p class="rn-ln1">Reading what can be added.</p>'
      : `<div class="rn-acts">${a.build.kinds.map((k) => `<button class="rn-btn" data-a="newstep" data-k="${E(k.key)}"${a.busy ? ' disabled' : ''}>${E(k.title)}</button>`).join('')}<button class="rn-btn plain" data-a="addstep" data-k="${E(a.after)}">Cancel</button></div>`;
  return `<div class="rn-se">${body}${a.note ? `<p class="rn-ln1" role="status">${E(a.note)}</p>` : ''}</div>`;
}

const OVERTAKEN = 'This automation was changed after your edits, so they can not go live. Throw them away to go on.';

/** The line above the steps while a change waits to be made live. An overtaken one can only be thrown away. */
export function draftLine(busy: boolean, note: string, stale?: boolean): string {
  const live = stale ? '' : `<button class="rn-btn pri" data-a="golive"${busy ? ' disabled' : ''}>Make it live</button>`;
  return `<div class="rn-draft"><span>${stale ? OVERTAKEN : 'Your changes are saved but not live. It still runs the way it did.'}</span><span class="rn-acts">${live}<button class="rn-btn plain" data-a="dropdraft"${busy ? ' disabled' : ''}>Throw changes away</button></span>${note ? `<span role="status">${E(note)}</span>` : ''}</div>`;
}

/** Opening, saving and putting live. `after` reads the automation's steps again once the product changed them. */
export function makeStepEdit(h: Host, automationId: () => string, after: () => Promise<void>): { press(what: string, key: string): void; type(key: string, value: string): void } {
  const open = async (step: string): Promise<void> => {
    if (h.S.edit?.step === step) {
      delete h.S.edit;
      return h.R();
    }
    const o: StepEdit = { automationId: automationId(), step, form: null, values: {} };
    h.S.edit = o;
    h.R();
    try {
      o.form = (await h.ctx().data.get('run.stepForm', { id: o.automationId, step })) as StepForm;
      // without the list the rest of the step can still be changed
      const seats = o.form.seat ? ((await h.ctx().data.get('run.seats', {}).catch(() => null)) as { agents: SeatAgent[] } | null) : null;
      if (seats) o.agents = seats.agents;
    } catch {
      o.failed = true;
    }
    h.R();
  };
  const save = async (o: StepEdit): Promise<void> => {
    const form = o.form;
    if (!form || o.busy) return;
    if (h.S.draft?.stale) {
      o.note = `Not saved. ${OVERTAKEN}`;
      return h.R();
    }
    const next = withChanges(form.definition, o.step, form.fields, o.values);
    if ('wrong' in next) {
      o.note = next.wrong;
      return h.R();
    }
    o.busy = true;
    delete o.note;
    h.R();
    try {
      await h.act('run.saveStep', { id: o.automationId, definition: next, ...(form.rev === undefined ? { expectedVersion: form.version } : { expectedRev: form.rev }) });
      if (h.S.edit === o) delete h.S.edit;
      if (h.S.draft) delete h.S.draft.note;
      await after();
    } catch (e) {
      o.busy = false;
      const clash = (e as { code?: unknown } | null)?.code === 'validation.version_conflict';
      // it may have been overtaken while this page was open: read it again, so the line above the steps is true
      if (clash) await after();
      o.note = !clash ? said(e, 'It was not saved.') : h.S.draft?.stale ? `Not saved. ${OVERTAKEN}` : 'Not saved. Someone else changed this automation. Close the step and open it again.';
    }
    h.R();
  };
  const settle = async (what: 'run.goLive' | 'run.dropDraft', failed: string): Promise<void> => {
    const id = automationId();
    const rev = h.S.draft?.rev;
    if (h.S.draft) h.S.draft.busy = true;
    h.R();
    try {
      await h.act(what, { id, ...(what === 'run.goLive' && rev !== undefined ? { rev } : {}) });
      delete h.S.edit;
    } catch (e) {
      if (h.S.draft) h.S.draft.note = said(e, failed);
    }
    if (h.S.draft) h.S.draft.busy = false;
    await after();
  };
  /** Add, move or remove: the whole definition is saved, with what it was read at, so a change made meanwhile is never written over. */
  const reshape = async (from: { automationId: string; busy?: boolean; note?: string }, at: { version: number; rev?: number }, definition: Definition): Promise<boolean> => {
    if (h.S.draft?.stale) {
      from.note = `Not saved. ${OVERTAKEN}`;
      h.R();
      return false;
    }
    from.busy = true;
    delete from.note;
    h.R();
    try {
      await h.act('run.saveStep', { id: from.automationId, definition, ...(at.rev === undefined ? { expectedVersion: at.version } : { expectedRev: at.rev }) });
      delete h.S.edit;
      delete h.S.add;
      if (h.S.draft) delete h.S.draft.note;
      await after();
      return true;
    } catch (e) {
      from.busy = false;
      const clash = (e as { code?: unknown } | null)?.code === 'validation.version_conflict';
      if (clash) await after();
      from.note = clash ? 'Not saved. Someone else changed this automation. Close this and try again.' : said(e, 'It was not saved.');
      h.R();
      return false;
    }
  };
  const openAdd = async (key: string): Promise<void> => {
    if (h.S.add?.after === key) {
      delete h.S.add;
      return h.R();
    }
    const a: StepAdd = { automationId: automationId(), after: key };
    h.S.add = a;
    delete h.S.edit;
    h.R();
    try {
      a.build = (await h.ctx().data.get('run.build', { id: a.automationId })) as StepBuild;
    } catch {
      a.failed = true;
    }
    h.R();
  };
  const addNew = async (a: StepAdd, kind: string): Promise<void> => {
    if (!a.build || a.busy) return;
    const next = addStep(a.build.definition, a.after || lastStep(a.build.definition), kind);
    if (await reshape(a, a.build, next.def)) await open(next.id);
  };
  const move = async (o: StepEdit, by: -1 | 1): Promise<void> => {
    const next = o.form && !o.busy ? moveStep(o.form.definition, o.step, by) : null;
    if (o.form && next && (await reshape(o, o.form, next))) await open(o.step);
  };
  const remove = async (o: StepEdit): Promise<void> => {
    if (!o.form || o.busy) return;
    if (!o.sure) {
      o.sure = true;
      return h.R();
    }
    await reshape(o, o.form, removeStep(o.form.definition, o.step));
  };
  return {
    press(what, key) {
      if (what === 'addstep') return void openAdd(key);
      if (what === 'newstep' && h.S.add) return void addNew(h.S.add, key);
      if (what === 'movestep' && h.S.edit) return void move(h.S.edit, key === '-1' ? -1 : 1);
      if (what === 'rmstep' && h.S.edit) return void remove(h.S.edit);
      if (what === 'keepstep' && h.S.edit) {
        h.S.edit.sure = false;
        return h.R();
      }
      if (what === 'editstep') delete h.S.add;

      if (what === 'editstep') void open(key);
      else if (what === 'savestep' && h.S.edit) void save(h.S.edit);
      else if (what === 'golive') void settle('run.goLive', 'It was not made live.');
      else if (what === 'dropdraft') void settle('run.dropDraft', 'The changes were not thrown away.');
    },
    type(key, value) {
      if (h.S.edit) h.S.edit.values[key] = value;
    },
  };
}
