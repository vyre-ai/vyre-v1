// The words of a chat from another tool, on the phone: a chat like the one under it, the older part behind one press. The computer's own is room/old-words.ts.
import { emojiHtml, mdHtml } from '../md.ts';
import { onlyEmoji } from '../room/emoji.ts';
import { esc as E } from '../esc.ts';
import { CUT, GOES_ON, SHOWN, used } from '../room/old-words.ts';
import type { OldTurn, OldWords } from '../room/old-words.ts';

const bubble = (t: OldTurn): string => {
  const mark = t.id ? ` data-old-mk="${E(t.id)}"` : '';
  const words = t.text ? `<div class="ms${t.mine ? ' me' : ''}"${mark}><div class="ms-t${t.mine ? '' : ' md'}${onlyEmoji(t.text) ? ' big' : ''}">${t.mine ? emojiHtml(t.text) : mdHtml(t.text, { emoji: true })}</div></div>` : '';
  return words + (t.did.length ? `<div class="nt"${t.text ? '' : mark}>${E(used(t.did))}</div>` : '');
};

export function oldChat(id: string, old: OldWords, open: boolean): string {
  const more = old.turns.length - SHOWN;
  const fold = more > 0 ? `<button class="hb-b" data-a="more" data-key="${E(id)}" aria-expanded="${open}">${open ? 'Show less' : `Show ${more} earlier`}</button>` : '';
  const cut = old.cut && (open || more <= 0) ? `<div class="nt">${CUT}</div>` : '';
  const said = (open ? old.turns : old.turns.slice(-SHOWN)).map(bubble).join('');
  return `<section class="ms-old" aria-label="The old chat">${fold}${cut}${said}<div class="sn-l"><span>${GOES_ON}</span></div>${old.next ? bubble({ mine: true, text: old.next, did: [] }) : ''}</section>`;
}
