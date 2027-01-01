// More presses of the phone: a project's pages, Usage, the pages in front of the app, the browser, the huddle, Skills & Connectors.
import type { Door } from './types.ts';
import type { Host } from './click.ts';

export function makeClickMore(h: Host): (e: MouseEvent) => void {
  const { el, D, u, render, view, reloadAsks, send } = h;
  void [view, reloadAsks, send];
  const openDoor = (to: string): void => {
    u.door.id = to;
    u.door.note = '';
    void h.ctx().data.get('phone.door', { id: to }).then((x) => {
      if (u.door.id !== to) return; // another page was pressed since
      D.door = x as Door;
      render();
    });
  };
  return (e: MouseEvent): void => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!b || !el.contains(b)) return;
      const id = b.dataset['id'] ?? '';
      switch (b.dataset['a']) {
        case 'ktab':
          u.skills.tab = (b.dataset['k'] ?? 'all') as typeof u.skills.tab;
          render();
          break;
        case 'kitem':
          u.skills.item = id;
          render();
          break;
        case 'kadd':
          u.skills.adding = true;
          render();
          break;
        case 'kx':
          u.skills.item = '';
          render();
          break;
        case 'kreview':
          h.ctx().onAction({ type: 'review', id, choice: b.dataset['c'] ?? '' });
          void h.ctx().data.act('phone.knowReview', { id, c: b.dataset['c'] ?? '' });
          break;
        case 'ktool':
          void h.ctx().data.act('phone.knowTool', { id, i: Number(b.dataset['i']), on: b.dataset['on'] === '1' });
          break;
        case 'kshare':
          void h.ctx().data.act('phone.knowShare', { id, r: b.dataset['r'] ?? '' });
          break;
        case 'krestore':
          void h.ctx().data.act('phone.knowRestore', { id, i: Number(b.dataset['i']) });
          break;
        case 'voice':
        case 'huddle':
          h.ctx().onOpen({ kind: 'huddle', id, view: b.dataset['a'] === 'voice' ? 'voice' : 'huddle' });
          break;
        case 'agenda':
          u.huddle.agenda = true;
          render();
          break;
        case 'agendax':
          u.huddle.agenda = false;
          render();
          break;
        case 'hmute':
          void h.ctx().data.act('phone.huddleMute', { id: h.ctx().id ?? 'calls', muted: !D.huddle?.muted });
          h.ctx().onAction({ type: 'mute', value: !D.huddle?.muted });
          break;
        case 'hleave':
          h.ctx().onAction({ type: 'leave' });
          void h.ctx().data.act('phone.huddleLeave', { id: h.ctx().id ?? 'calls' });
          break;
        case 'hundo':
          void h.ctx().data.act('phone.huddleUndo', { id: h.ctx().id ?? 'calls', text: b.dataset['t'] ?? '' });
          break;
        case 'ringyes':
          h.ctx().onAction({ type: 'answer' });
          h.ctx().onOpen({ kind: 'huddle', id: h.ctx().id ?? 'calls', view: 'huddle' });
          break;
        case 'ringno':
          h.ctx().onAction({ type: 'decline' });
          h.ctx().onOpen({ kind: 'back' });
          break;
        case 'give':
          void h.ctx().data.act('phone.give', { id });
          break;
        case 'door': {
          const b2 = D.door?.buttons[Number(b.dataset['i'])];
          if (!b2 || !D.door) break;
          if (b2.to) {
            openDoor(b2.to);
          } else if (b2.act) {
            h.ctx().onAction({ type: 'door', act: b2.act, id: D.door.id });
            const says = b2.act === 'newlink' || b2.act === 'newinvite' || b2.act === 'tellme';
            u.door.note = '';
            render();
            // "Sent." only once the server has said yes
            void h.ctx().data.act('phone.doorAct', { id: D.door.id, act: b2.act }).then(() => {
              u.door.note = says ? 'Sent.' : '';
              render();
            }, () => undefined);
          }
          break;
        }
        case 'doorlink':
          openDoor(b.dataset['to'] ?? 'out');
          break;
        case 'ptab':
          u.project.tab = (b.dataset['k'] ?? 'overview') as typeof u.project.tab;
          render();
          break;
        case 'piece':
          u.project.piece = id;
          render();
          break;
        case 'piecex':
          u.project.piece = '';
          render();
          break;
        case 'assign':
          h.ctx().onAction({ type: 'assign', id, to: b.dataset['to'] ?? '' });
          void h.ctx().data.act('phone.assign', { id: h.ctx().id ?? 'calls', piece: id, to: b.dataset['to'] ?? '' });
          break;
        case 'bkind':
          u.project.kind = (b.dataset['k'] ?? 'decisions') as typeof u.project.kind;
          render();
          break;
        case 'bdadd': {
          const text = u.project.text.trim();
          if (!text) break;
          u.project.text = '';
          h.ctx().onAction({ type: 'board', kind: u.project.kind, text });
          void h.ctx().data.act('phone.boardAdd', { id: h.ctx().id ?? 'calls', kind: u.project.kind, text }).then(undefined, () => {
            // the words come back to the box, before anything typed since
            u.project.text = u.project.text ? `${text} ${u.project.text}` : text;
            render();
          });
          break;
        }
        case 'spent':
          h.ctx().onOpen({ kind: 'spent', id });
          break;
        default:
          break;
      }
    };
}

