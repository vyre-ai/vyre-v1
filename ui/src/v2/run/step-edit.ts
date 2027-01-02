// One step of a kept automation, opened under its row: its own fields, saved as a draft when the automation is on, and then made live or thrown away.
import { E, fieldWords } from './words.ts';
import { said } from './one-run.ts';
import type { Host } from './host.ts';
import { addStep, canRemove, lastStep, moveStep, removeStep } from './step-graph.ts';
import type { Definition, SeatAgent, StepBuild, StepForm } from './queries.ts';

export interface EditField {
  name: string;
  /** list: one per line. people: one email per line, each kept as the step had it. pairs: "name: value" per line. json: as written. */
  kind: 'text' | 'number' | 'yesno' | 'choice' | 'who' | 'list' | 'people' | 'pairs' | 'json' | 'fixed';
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
  /** Who can be named for a task or an approval. */
  who?: WhoLists;
  /** What is in each box now, by field name; `title` is the step's name. */
  values: Record<string, string>;
  busy?: boolean;
  note?: string;
  /** Remove was pressed once: the page has said what it will do and waits for the second press. */
  sure?: boolean;
}

export interface WhoLists {
  people: Array<{ id: string; name: string }>;
  groups: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>;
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

type Plain = string | number | boolean;
const isPlain = (v: unknown): v is Plain => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
/** Fits on one line of a box and reads back the same. */
const oneLine = (v: Plain): boolean => !String(v).includes('\n') && String(v) === String(v).trim();
const oneEntry = (v: unknown): boolean => typeof v === 'string' && oneLine(v) && !v.includes(',');

/** A list or a set of names and values, when the box can hold what is there now without losing any of it. Record and file ids are picked, never typed. */
const manyOf = (prop: Record<string, unknown>, value: unknown): EditField['kind'] => {
  if (prop['type'] === 'array') {
    const items = record(prop['items']);
    if (typeof items['pattern'] === 'string' && /^\^(rec|fil)_/.test(items['pattern'])) return 'fixed';
    const now = value === undefined || value === null ? [] : value;
    if (!Array.isArray(now)) return 'fixed';
    if (items['type'] === 'string') return now.every(oneEntry) ? 'list' : 'fixed';
    const needs = Array.isArray(items['required']) ? items['required'] : [];
    return needs.length === 1 && needs[0] === 'email' && now.every((x) => oneEntry(record(x)['email'])) ? 'people' : 'fixed';
  }
  if (prop['type'] === 'object' && prop['additionalProperties']) {
    return Object.entries(record(value)).every(([k, v]) => oneLine(k) && !k.includes(':') && isPlain(v) && oneLine(v)) ? 'pairs' : 'json';
  }
  // a step's schema with no type at all takes any JSON value
  return prop['type'] === undefined && prop['enum'] === undefined && Object.keys(prop).length ? 'json' : 'fixed';
};

const kindOf = (prop: Record<string, unknown>, value: unknown): Pick<EditField, 'kind' | 'choices'> => {
  const choices = Array.isArray(prop['enum']) ? prop['enum'].filter((x): x is string => typeof x === 'string') : [];
  const raw = Array.isArray(prop['type']) ? prop['type'].find((x) => x !== 'null') : prop['type'];
  // a whole field filled from an earlier step is one line of text, whatever the step expects
  if (typeof value === 'string' && raw !== 'boolean' && !choices.length) return { kind: 'text', choices: [] };
  const named = record(prop['properties']);
  if (named['kind'] && named['id']) return { kind: 'who', choices: [] };
  if (raw === 'array' || raw === 'object' || (value !== null && typeof value === 'object') || (raw === undefined && !choices.length)) return { kind: manyOf(prop, value), choices: [] };
  if (choices.length) return { kind: 'choice', choices };
  if (raw === 'boolean') return { kind: 'yesno', choices: [] };
  if (raw === 'number' || raw === 'integer') return { kind: 'number', choices: [] };
  if (raw === 'string') return { kind: 'text', choices: [] };
  return { kind: 'fixed', choices: [] };
};

/** A field the page cannot change yet, said for a person: its own words where it is words, never ids or code. */
const fixedWords = (v: unknown): string => {
  const words = (Array.isArray(v) ? v : [v]).map((x) => (isPlain(x) && !/^[a-z]{2,5}_/i.test(String(x)) ? String(x) : null));
  return words.length && words.every((x) => x !== null) ? words.join(', ') : 'Already set';
};

const shown = (v: unknown, kind: EditField['kind']): string => {
  if (v === undefined || v === null) return '';
  if (kind === 'fixed') return fixedWords(v);
  if (kind === 'who') return `${String(record(v)['kind'])}:${String(record(v)['id'])}`;
  if (kind === 'list') return (v as string[]).join('\n');
  if (kind === 'people') return (v as unknown[]).map((x) => String(record(x)['email'])).join('\n');
  if (kind === 'pairs') return Object.entries(record(v)).map(([k, x]) => `${k}: ${String(x)}`).join('\n');
  if (kind === 'json') return JSON.stringify(v, null, 2);
  return typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : String(v);
};

/** What the box says, as the step holds it. A value that was a number or a yes/no stays one. */
const manyFrom = (f: EditField, text: string, had: unknown): { value: unknown } | { wrong: string } => {
  const entries = (): string[] => text.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  if (f.kind === 'list') return { value: entries() };
  if (f.kind === 'people') {
    const before = Array.isArray(had) ? had.map(record) : [];
    return { value: entries().map((email) => before.find((x) => x['email'] === email) ?? { email }) };
  }
  if (f.kind === 'json') {
    try {
      return { value: JSON.parse(text) as unknown };
    } catch {
      return { wrong: `${label(f.name)} is not complete JSON yet.` };
    }
  }
  const out: Record<string, unknown> = {};
  for (const line of text.split('\n').filter((x) => x.trim())) {
    const at = line.indexOf(':');
    const key = line.slice(0, Math.max(0, at)).trim();
    if (!key) return { wrong: `${label(f.name)}: write each one as name: value.` };
    const v = line.slice(at + 1).trim();
    const old = record(had)[key];
    out[key] = typeof old === 'number' && v && Number.isFinite(Number(v)) ? Number(v) : typeof old === 'boolean' && (v === 'true' || v === 'false') ? v === 'true' : v;
  }
  return { value: out };
};

/** The fields this kind of step takes, then anything else the step already holds. */
export function fieldsOf(schema: unknown, input: Record<string, unknown>, o: { pickWho?: boolean } = { pickWho: true }): EditField[] {
  const props = record(record(schema)['properties']);
  const names = [...new Set([...Object.keys(props), ...Object.keys(input)])].filter((n) => !ACCOUNT.has(n));
  return names.map((name) => {
    let k = kindOf(record(props[name]), input[name]);
    // an AI step keeps who does it beside its fields (the "Who does this" list), so these are not written here
    if (k.kind === 'who' && !o.pickWho) k = { kind: 'fixed', choices: [] };
    return { name, ...k, value: shown(input[name], k.kind) };
  });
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
    else if (f.kind === 'who') input[f.name] = { kind: v.slice(0, v.indexOf(':')), id: v.slice(v.indexOf(':') + 1) };
    else if (f.kind === 'list' || f.kind === 'people' || f.kind === 'pairs' || f.kind === 'json') {
      const got = manyFrom(f, v, input[f.name]);
      if ('wrong' in got) return got;
      input[f.name] = got.value;
    }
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

/** People, groups and roles; an agent only where work is done or looked over, never as the one who approves. */
const whoBox = (o: StepEdit, f: EditField, value: string): string => {
  const seat = (kind: string, list: Array<{ id: string; name: string }>, mark: string): Array<[string, string]> => list.map((x): [string, string] => [`${kind}:${x.id}`, mark ? `${x.name} (${mark})` : x.name]);
  const agents = f.name === 'approver' ? [] : (o.agents ?? []).filter((a) => a.kind !== 'assistant' && a.runtime !== 'outside');
  const rows: Array<[string, string]> = [['', 'Not chosen'], ...seat('person', o.who?.people ?? [], ''), ...seat('agent', agents, 'agent'), ...seat('group', o.who?.groups ?? [], 'group'), ...seat('role', o.who?.roles ?? [], 'role')];
  // what the step names now is never dropped from its own list, even when nobody here may see who it is
  if (value && !rows.some(([v]) => v === value)) rows.push([value, o.who ? 'Somebody who is not on this list' : 'Reading names']);
  return `<select class="rn-inp" data-se="1" data-k="${E(f.name)}">${rows.map(([v, t]) => `<option value="${E(v)}"${v === value ? ' selected' : ''}>${E(t)}</option>`).join('')}</select>`;
};

const box = (f: EditField, value: string): string => {
  const at = `data-se="1" data-k="${E(f.name)}"`;
  const options = (rows: Array<[string, string]>): string => rows.map(([v, t]) => `<option value="${E(v)}"${v === value ? ' selected' : ''}>${E(t)}</option>`).join('');
  if (f.kind === 'fixed') return `<span class="rn-sefix">${E(f.value || 'Nothing set')}. This one cannot be changed here yet. It stays as it is.</span>`;
  if (f.kind === 'choice') return `<select class="rn-inp" ${at}>${options([['', 'Not set'], ...f.choices.map((c): [string, string] => [c, fieldWords(c)])])}</select>`;
  if (f.kind === 'yesno') return `<select class="rn-inp" ${at}>${options([['', 'Not set'], ['true', 'Yes'], ['false', 'No']])}</select>`;
  const how = f.kind === 'list' || f.kind === 'people' ? 'One per line' : f.kind === 'pairs' ? 'One per line, as name: value' : f.kind === 'json' ? 'Written as JSON' : '';
  if (how) return `<textarea class="rn-inp" rows="${Math.min(8, Math.max(2, value.split('\n').length))}" placeholder="${how}" aria-label="${E(label(f.name))}. ${how}." ${at}>${E(value)}</textarea>`;
  if (f.kind === 'number') return `<input class="rn-inp" inputmode="decimal" ${at} value="${E(value)}">`;
  return `<textarea class="rn-inp" rows="${Math.min(6, Math.max(1, value.split('\n').length))}" ${at}>${E(value)}</textarea>`;
};

export function stepEditHtml(o: StepEdit): string {
  if (o.failed) return '<div class="rn-se"><p class="rn-ln1">This step could not be read.</p></div>';
  const form = o.form;
  if (!form) return '<div class="rn-se"><p class="rn-ln1">Reading this step.</p></div>';
  const fields = form.fields.map((f) => `<label class="rn-sef"><span>${E(label(f.name))}</span>${f.kind === 'who' ? whoBox(o, f, o.values[f.name] ?? f.value) : box(f, o.values[f.name] ?? f.value)}</label>`).join('');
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
      if (o.form.fields.some((f) => f.kind === 'who')) {
        const read = <T>(name: 'run.people' | 'run.groups' | 'run.roles' | 'run.seats'): Promise<T | null> => (h.ctx().data.get(name, {}) as Promise<T>).catch(() => null);
        const [people, groups, roles, agents] = await Promise.all([read<{ people?: WhoLists['people'] }>('run.people'), read<{ rows: WhoLists['groups'] }>('run.groups'), read<{ rows: WhoLists['roles'] }>('run.roles'), read<{ agents: SeatAgent[] }>('run.seats')]);
        o.who = { people: people?.people ?? [], groups: groups?.rows ?? [], roles: roles?.rows ?? [] };
        if (agents) o.agents = agents.agents;
      }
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
