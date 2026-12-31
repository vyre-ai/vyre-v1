// The panel behind a chat's title: the name ready to change, who is in the chat, the files in it, and what can be done to it.
import { esc as E } from '../esc.ts';
import { actsFor, type ChatFacts } from '../chatmenu/chatmenu.ts';
import { FILES_LIMIT, filesSentence } from '../files-open.ts';
import { whoName } from '../../../../lib/who.ts';
import { I } from './icons.ts';
import { who, type People } from './threads.ts';
import type { Msg } from './types.ts';

export interface PanelAbout {
  people: People;
  messages: Msg[];
}

const press = (a: string, d: string, lead: string, label: string, danger = false): string =>
  `<button class="rw${danger ? ' cm-bad' : ''}" data-a="${a}" ${d}>${lead}<span class="rw-t"><b>${E(label)}</b></span></button>`;

/** The files sent or made in the messages on the screen, each once, the newest first. */
const filesOf = (messages: Msg[]): { id: string; name: string }[] => {
  const seen = new Map<string, { id: string; name: string }>();
  for (const m of messages) if (m.k === 'm') for (const f of m.files ?? []) if (f.id) seen.set(f.id, { id: f.id, name: f.name });
  return [...seen.values()].reverse();
};

export function panelHtml(f: ChatFacts, agents: string[], text: string, about: PanelAbout): string {
  const acts = actsFor(f);
  const act = (k: string, lead = ''): string => acts.filter((a) => a.k === k).map((a) => press('cmact', `data-k="${a.k}"`, lead, a.label, a.danger === true)).join('');
  const names = about.people.names;
  const inIt = [...f.people.map((p) => p.id), ...agents].map(
    (id) => `<div class="rw"><span class="rw-l">${who(id, 28, 'awake', about.people)}</span><span class="rw-t"><b>${E(whoName(id, names[id]))}</b></span></div>`,
  );
  const files = filesOf(about.messages).map((x) => press('msgfile', `data-id="${E(x.id)}" title="${E(x.name)}"`, `<span class="rw-l">${I.file}</span>`, x.name));
  const head = (label: string, rows: string): string => (rows ? `<h4>${label}</h4>${rows}` : '');
  const open = f.project?.files;
  const openLine = open ? `<p class="hint">${E(filesSentence(open))}</p>${open.mayLimit ? press('cmfiles', '', '', FILES_LIMIT) : ''}` : '';
  const rest = acts.filter((a) => a.k !== 'rename' && a.k !== 'add').map((a) => act(a.k)).join('');
  const name = `<label class="pname"><input data-in="cmname" value="${E(text)}" data-old="${E(f.name)}" autocomplete="off" spellcheck="false" aria-label="Name of the chat">${I.pen}</label>`;
  return `${name}${head('In this chat', inIt.join('') + act('add', `<span class="rw-l">${I.plus}</span>`))}${head('Files here', files.join('') + openLine)}${rest ? `<div class="pn-acts">${rest}</div>` : ''}`;
}
