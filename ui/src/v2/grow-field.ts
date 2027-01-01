/** The message field's height: its height at rest from the style, more with more words, up to about a third of the window, then it scrolls. */
export function growField(f: HTMLTextAreaElement): void {
  if (!f.style) return;
  /* an empty box has the height the style gives it: one line in the shell and on a phone, two in a chat */
  if (!f.value) { f.style.height = ""; return; }
  f.style.height = "auto";
  const most = Math.max(120, Math.round((f.ownerDocument.defaultView?.innerHeight ?? 600) / 3));
  /* a box nobody can see measures nothing, and keeping that would leave no box at all when it is shown again */
  if (f.scrollHeight) f.style.height = Math.min(most, f.scrollHeight) + "px";
}
