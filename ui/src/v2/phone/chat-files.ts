// Files on a phone's message box: chosen with the plus, shown above the words, and kept there until the message they go with is on the server.
import { feedbackWords, openReportProblem } from '../../States/report-event.ts';
import { chipOf, fileChipsHtml, letGo } from '../file-chips.ts';
import { again, forget, keyFor, replace } from '../outbox.ts';
import { boxOf, sendFiles } from './send.ts';
import { pickedUp, takenAway } from '../upload-early.ts';
import type { SendHost } from './send.ts';

export const KEPT = 'Your words and files are still here.';

export interface PhoneFilesHost extends SendHost {
  /** The screen in front, so files chosen for one chat never go to another. */
  place(): string;
  words(): string;
  /** The words and files arrived: empty the box if it still holds them. */
  sent(words: string): void;
  say(why: string): void;
  render(): void;
}

export interface PhoneFiles {
  /** `camera`: take one picture now. Otherwise choose any files. */
  pick(camera?: boolean): Promise<void>;
  drop(i: number): void;
  any(): boolean;
  /** Puts the waiting files into the message box that was just drawn. */
  draw(box: Element): void;
  /** True when files are waiting: they go with the words, and nothing else sends them. */
  send(): boolean;
}

export function createPhoneFiles(h: PhoneFilesHost): PhoneFiles {
  const waiting = new Map<string, File[]>();
  const going = new Map<string, { of: number; stored: number }>();
  const list = (): File[] => waiting.get(h.place()) ?? [];

  async function deliver(at: string, files: File[]): Promise<void> {
    const text = h.words().trim();
    const feedback = feedbackWords(text);
    if (feedback !== null) return openReportProblem(feedback); // the files stay chosen; nothing is sent to the chat
    const me = h.me?.() ?? '';
    const box = boxOf(h.view(), h.ctx().id ?? '') ?? '';
    // files cannot be written down, so their names and sizes are: chosen again after a reload they are the same message
    const mark = files.map((f) => `${f.name}:${f.size}`).join('/');
    const before = again(me, box, text);
    const key = before?.mark === mark ? before.key : keyFor(me, `${box}:${mark}`, text);
    replace({ key, me, thread: box, text, at: h.ctx().now(), held: true, files: files.map((f) => f.name).join(', '), mark });
    const up = { of: files.length, stored: 0 };
    going.set(at, up);
    h.say('');
    try {
      await sendFiles(h, { text, key, files, onStored: (n) => ((up.stored = n), h.render()) });
      forget(key);
      letGo(files);
      waiting.set(at, (waiting.get(at) ?? []).filter((f) => !files.includes(f)));
      going.delete(at);
      if (h.place() === at) h.sent(text);
    } catch (e) {
      going.delete(at);
      if (h.place() === at) h.say(`${(e as { sentence?: string } | null)?.sentence ?? 'That did not send.'} ${KEPT}`);
    }
    h.render();
  }

  return {
    async pick(camera = false) {
      const at = h.place();
      const ask = h.ctx().pickFile;
      if (!ask) return (h.say('Files cannot be chosen here.'), h.render());
      const chosen = await ask(camera ? { accept: 'image/*', capture: 'environment' } : { multiple: true }).catch(() => null);
      if (!chosen?.length) return;
      waiting.set(at, [...(waiting.get(at) ?? []), ...chosen]);
      pickedUp(h.ctx(), chosen);
      h.say('');
      h.render();
    },
    drop(i) {
      const at = h.place();
      if (going.has(at)) return;
      takenAway(h.ctx(), list().slice(i, i + 1));
      letGo(list().slice(i, i + 1));
      waiting.set(at, list().filter((_, n) => n !== i));
      h.say('');
      h.render();
    },
    any: () => list().length > 0,
    draw(box) {
      const files = list();
      if (!files.length) return;
      const up = going.get(h.place());
      box.insertAdjacentHTML('afterbegin', fileChipsHtml(files.map(chipOf), 'data-a', 'dropfile')); // standard-ok: fileChipsHtml puts every value through esc()
      box.classList.add('has');
      if (!up) return;
      box.querySelectorAll('.v-chip button').forEach((x) => x.remove());
      const status = box.ownerDocument.createElement('span');
      status.className = 'cm-going';
      status.setAttribute('role', 'status');
      status.textContent = up.of > 1 && up.stored < up.of ? `Uploading ${up.stored + 1} of ${up.of}` : 'Sending\u2026';
      box.querySelector('.v-chips')?.append(status);
      box.querySelector('.snd')?.setAttribute('disabled', '');
    },
    send() {
      const at = h.place();
      const files = list();
      if (!files.length) return false;
      if (!going.has(at)) void deliver(at, files);
      return true;
    },
  };
}
