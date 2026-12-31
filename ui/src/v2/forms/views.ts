// The three screens of the Forms window, as strings. Every value from data goes through esc().
import { esc } from "../esc.ts";
import { shape } from "../shape.ts";
import { askable, matching } from "./model.ts";
import type { Asked, Form, Question, RecordType } from "./queries.ts";

export const STATE_WORD: Record<Form["state"], string> = { draft: "Draft", published: "Live", closed: "Closed" };
export const KIND_WORD: Record<Form["kind"], string> = { public: "Form", survey: "Survey", one_use: "One link for each record", booking: "Booking page" };

/** A note under the heading: what happened to the last thing asked, with the task it is waiting on. */
export interface Note {
  text: string;
  bad?: boolean;
  /** "" opens the list of what is waiting; a task's id opens that task. */
  task?: string;
}

export const notesHtml = (notes: readonly Note[]): string =>
  notes
    .map((n) => {
      const go = n.task === undefined ? "" : ` <button class="fm-w" data-a="task" data-id="${esc(n.task)}">${n.task ? "Open the task" : "See what is waiting"}</button>`;
      return `<p class="${n.bad ? "fm-err" : "fm-note"}" role="${n.bad ? "alert" : "status"}">${esc(n.text)}${go}</p>`;
    })
    .join("");

export const typeName = (types: readonly RecordType[], id: string): string => types.find((t) => t.id === id)?.name ?? "";

const state = (s: Form["state"]): string => `<em class="fm-state ${s}">${STATE_WORD[s]}</em>`;
const answers = (n: number): string => (n === 1 ? "1 answer" : `${n.toLocaleString("en-US")} answers`);
const failedHtml = (what: string): string => `<p class="fm-err" role="alert">${what} <button class="fm-w" data-a="retry">Try again</button></p>`;

export function rowsHtml(rows: readonly Form[], types: readonly RecordType[], find: string): string {
  const shown = matching(rows.map((form) => ({ form, name: form.name, type: typeName(types, form.recordType) })), find);
  if (!shown.length) return `<p class="fm-q" role="status">No form matches that.</p>`;
  return `<ul class="fm-list">${shown
    .map(({ form, type }) => `<li><button class="fm-row" data-a="open" data-id="${esc(form.formId)}"><span class="fm-t"><b>${esc(form.name)}</b><span>${esc([type, answers(form.submissions)].filter(Boolean).join(" · "))}</span></span>${state(form.state)}</button></li>`)
    .join("")}</ul>`;
}

export function listHtml(o: { list: { forms: Form[]; total?: number | undefined; next?: string | undefined } | null | undefined; failed: boolean; types: readonly RecordType[]; find: string; notes: readonly Note[] }): string {
  const head = `<div class="fm-bar"><h1>Forms</h1>${o.list === undefined ? "" : '<button class="fm-btn" data-a="new">New form</button>'}</div>${notesHtml(o.notes)}`;
  if (o.failed) return head + failedHtml("Forms could not be read.");
  if (o.list === undefined) return head + shape("rows", 5);
  const forms = o.list?.forms ?? [];
  if (!forms.length) return head + `<p class="fm-q">No forms yet. A form lets people outside send you answers that become records.</p>`;
  const more = o.list?.next ? `<p class="fm-q">Showing the newest ${forms.length.toLocaleString("en-US")} of ${(o.list.total ?? forms.length).toLocaleString("en-US")}. Search looks only at these.</p>` : "";
  return head + `<input class="fm-in" type="search" data-in="find" data-a="find" aria-label="Search forms" placeholder="Search forms" autocomplete="off" value="${esc(o.find)}">${more}<div data-list>${rowsHtml(forms, o.types, o.find)}</div>`;
}

/** The questions of a record type, each one asked or not. `before`: what the form holds now. */
export function questionsHtml(questions: readonly Question[] | null, before: readonly Asked[], asked: ReadonlySet<string>): string {
  if (!questions) return shape("rows", 4);
  const known = new Set(questions.map((q) => q.key));
  const had = new Map(before.map((f) => [f.field, f.mode]));
  const shown = questions.filter((q) => askable(q.type) || had.has(q.key));
  const gone = before.filter((f) => f.mode === "ask" && !known.has(f.field)).map((f) => ({ key: f.field, title: f.field, type: "", required: false }));
  const rows = [...shown, ...gone].map((q) => {
    const on = asked.has(q.key);
    const why = !known.has(q.key)
      ? "No longer on the record. Untick it."
      : !askable(q.type)
        ? "A public form cannot take this answer as it is set up."
        : !on && had.get(q.key) === "show"
          ? "Shown on the form, not asked."
          : !on && had.get(q.key) === "hide"
            ? "Filled in without being shown."
            : q.required
              ? "The record needs this."
              : "";
    return `<li><button class="fm-ask" role="checkbox" aria-checked="${on}" data-a="ask" data-id="${esc(q.key)}" data-title="${esc(q.title)}"><i aria-hidden="true"></i><span class="fm-t"><b>${esc(q.title)}</b>${why ? `<span>${why}</span>` : ""}</span></button></li>`;
  });
  return rows.length ? `<ul class="fm-asks">${rows.join("")}</ul>` : `<p class="fm-q">This record type has nothing a form can ask.</p>`;
}

const button = (a: string, label: string, off: boolean, quiet = false): string => `<button class="${quiet ? "fm-btn quiet" : "fm-btn"}" data-a="${a}" aria-disabled="${off}">${label}</button>`;

export function formHtml(o: {
  form: Form | null;
  failed: boolean;
  types: readonly RecordType[];
  name: string;
  questions: readonly Question[] | null;
  before: readonly Asked[];
  asked: ReadonlySet<string>;
  dirty: boolean;
  busy: boolean;
  notes: readonly Note[];
  link: { link: string; embed: string } | null;
}): string {
  const back = `<button class="fm-back" data-a="back">All forms</button>`;
  if (o.failed) return back + failedHtml("This form could not be opened.");
  const f = o.form;
  if (!f) return back + shape("rows", 5);
  const booking = f.kind === "booking";
  const head = `${back}<div class="fm-bar"><h1>${esc(f.name)}</h1>${state(f.state)}</div><p class="fm-q">${esc([KIND_WORD[f.kind], typeName(o.types, f.recordType), answers(f.submissions)].filter(Boolean).join(" · "))}</p>${notesHtml(o.notes)}`;
  if (booking) return head + `<p class="fm-q">Booking pages cannot be changed here yet.</p>` + (f.state === "published" ? `<div class="fm-acts">${button("unpublish", "Unpublish", o.busy, true)}</div>` : "");
  const edit = `<label class="fm-l" for="fm-name">Name</label><input class="fm-in" id="fm-name" data-in="name" data-a="name" maxlength="120" autocomplete="off" value="${esc(o.name)}"><h2>Questions asked</h2>${questionsHtml(o.questions, o.before, o.asked)}<div class="fm-acts">${button("save", "Save changes", o.busy || !o.dirty)}</div>`;
  const live = f.state === "published";
  const ownLinks = f.kind === "one_use";
  const share = live && !ownLinks
    ? `<div class="fm-acts">${button("copylink", "Copy link", o.busy, true)}${button("copyembed", "Copy embed code", o.busy, true)}</div>` +
      (o.link ? `<label class="fm-l" for="fm-link">Link</label><input class="fm-in" id="fm-link" data-a="linkbox" readonly value="${esc(o.link.link)}"><label class="fm-l" for="fm-embed">Embed code</label><textarea class="fm-in" id="fm-embed" data-a="embedbox" readonly rows="3">${esc(o.link.embed)}</textarea>` : "")
    : "";
  const about = ownLinks
    ? "This form needs a separate link for each record. Those links are not made here yet."
    : live
      ? "Anyone with the link can answer."
      : "Publishing lets anyone with the link answer.";
  const act = live ? button("unpublish", "Unpublish", o.busy, true) : ownLinks ? "" : button("publish", "Publish", o.busy || o.dirty);
  return head + edit + `<h2>Sharing</h2><p class="fm-q">${about}${o.dirty && !live && !ownLinks ? " Save your changes first." : ""}</p>${share}<div class="fm-acts">${act}</div>`;
}

export function newHtml(o: { types: readonly RecordType[]; typesFailed: boolean; name: string; type: string; kind: "public" | "survey"; questions: readonly Question[] | null; asked: ReadonlySet<string>; busy: boolean; notes: readonly Note[] }): string {
  const back = `<button class="fm-back" data-a="back">All forms</button><h1>New form</h1>`;
  if (o.typesFailed) return back + failedHtml("Record types could not be read.");
  if (!o.types.length) return back + `<p class="fm-q">A form writes into a record type, and there is none yet. Make one first.</p>`;
  const kind = (k: "public" | "survey", title: string, note: string): string =>
    `<button class="fm-ask radio" role="radio" aria-checked="${o.kind === k}" data-a="kind" data-id="${k}" data-title="${title}"><i aria-hidden="true"></i><span class="fm-t"><b>${title}</b><span>${note}</span></span></button>`;
  return (
    back +
    `<label class="fm-l" for="fm-name">Name</label><input class="fm-in" id="fm-name" data-in="name" data-a="name" maxlength="120" autocomplete="off" value="${esc(o.name)}">` +
    `<label class="fm-l" for="fm-type">Answers become</label><select class="fm-in" id="fm-type" data-in="type" data-a="type"><option value="">Choose a record type</option>${o.types.map((t) => `<option value="${esc(t.id)}"${t.id === o.type ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select>` +
    `<h2>Kind</h2><div role="radiogroup" aria-label="Kind">${kind("public", "Form", "Anyone with the link can answer.")}${kind("survey", "Survey", "For collecting opinions. Anyone with the link can answer.")}</div>` +
    (o.type ? `<h2>Questions to ask</h2>${questionsHtml(o.questions, [], o.asked)}` : "") +
    notesHtml(o.notes) +
    `<div class="fm-acts">${button("create", "Create form", o.busy)}</div>`
  );
}
