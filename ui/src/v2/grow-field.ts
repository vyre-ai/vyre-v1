/** The message field's height: its two lines at rest (from the style), more with more words, up to about a third of the window, then it scrolls. */
export function growField(f: HTMLTextAreaElement): void {
  if (!f.style) return;
  f.style.height = "auto";
  const most = Math.max(120, Math.round((f.ownerDocument.defaultView?.innerHeight ?? 600) / 3));
  f.style.height = Math.min(most, f.scrollHeight) + "px";
}
