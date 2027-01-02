// Every bottom sheet and drop menu of the phone is drawn here, so each is marked for the one closing rule (../layers.ts): Esc, a press outside, its close control and Back.

/** A sheet from the bottom. `close` is the press that shuts it; `label` and `inside` are already escaped. `route`: the sheet is a screen of its own, so Back belongs to the screen history. */
export function bottomSheet(o: { close: string; label: string; inside: string; tall?: boolean; route?: boolean }): string {
  const shuts = ` data-closes='.v2-phone .scrim2[data-a="${o.close}"]'`;
  return `<div class="bsl"${o.route ? shuts : ''}><div class="scrim2 on" data-a="${o.close}"></div><div class="bs open${o.tall ? ' tall' : ''}" role="dialog" aria-modal="true" aria-label="${o.label}"${o.route ? '' : shuts}>${o.inside}</div></div>`;
}

// Esc leaves a name as it was: the old one is put back before ../layers.ts presses Close, which saves what is typed. It is heard first because this is added as the phone loads, before the page starts that rule.
globalThis.addEventListener?.('keydown', (e) => {
  if ((e as KeyboardEvent).key !== 'Escape') return;
  globalThis.document?.querySelectorAll<HTMLInputElement>('.v2-phone input[data-old]').forEach((box) => {
    box.value = box.dataset['old'] ?? '';
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}, true);
